from __future__ import annotations

import re
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import UTC, datetime
from pathlib import Path

from diskcache import Cache
from dbx_model_catalog_sync.openrouter import OpenRouterData

from dbx_model_catalog_sync import (
    CatalogSync,
    LMArenaCatalogData,
    LiveBenchCatalogData,
    ModelParamsData,
    ModelsDevSyncClient,
    SyncClient,
    SyncClientOptions,
    SyncResult,
    build_model_catalog,
    extract_databricks_context_window,
    github_request_headers,
    normalize_model_identity,
    parse_databricks_capabilities,
    parse_databricks_limit_delegations,
    parse_databricks_output_token_limits,
    parse_databricks_pricing_catalog,
    parse_databricks_rate_limits,
    parse_databricks_retired_models,
    parse_databricks_supported_models_page,
    parse_flexible_date,
    parse_model_latency_benchmark,
    stringify_json,
    sync_client_cache_path,
    serialize_sources,
)
from dbx_model_catalog_sync.capabilities import documented_request_capabilities
from dbx_model_catalog_sync.catalog import CatalogSyncSources, _remove_ambiguous_aliases
from dbx_model_catalog_sync.models_dev import _best_models_dev_match, _models_dev_records
from dbx_model_catalog_sync.pricing import _pricing_match_score
from dbx_model_catalog_sync.records import delegates_provider_limits, unity_gateway_only
from dbx_model_catalog_sync.databricks_docs import (
    parse_databricks_reasoning_models,
    parse_thinking_rejects_forced_tool_choice,
)
from dbx_model_catalog_sync.clients import _hf_token
from dbx_model_catalog_sync.models import DatabricksCatalogData, DatabricksPricingCatalog, ModelParamsModel


class StaticClient:
    def __init__(self, value: object) -> None:
        self.value = value
        self.calls = 0

    def read(self) -> object:
        self.calls += 1
        return self.value


class CachedClient(SyncClient[str]):
    calls = 0

    def read(self) -> str:
        def load() -> str:
            self.calls += 1
            return f"value-{self.calls}"

        return self.cache_get_or_set("value", load)


def test_hf_token_reads_nearest_dotenv_without_overriding_environment(
    tmp_path, monkeypatch
) -> None:
    project = tmp_path / "project"
    nested = project / "packages" / "python"
    nested.mkdir(parents=True)
    (project / ".env").write_text('HF_TOKEN="dotenv-token"\n', encoding="utf-8")
    monkeypatch.delenv("HF_TOKEN", raising=False)

    assert _hf_token(nested) == "dotenv-token"

    monkeypatch.setenv("HF_TOKEN", "environment-token")
    assert _hf_token(nested) == "environment-token"


def test_cache_coalesces_and_uses_stable_names(tmp_path) -> None:
    client = CachedClient(SyncClientOptions(cache_directory=tmp_path, cache_ttl=60))
    with ThreadPoolExecutor(max_workers=3) as pool:
        values = list(pool.map(lambda _: client.read(), range(3)))

    assert values == ["value-1"] * 3
    assert client.calls == 1
    assert sync_client_cache_path("ModelsDevSyncClient", tmp_path).name == "models-dev"

    client.clear_cache()
    assert client.read() == "value-2"


def test_supported_models_parser_normalizes_notices() -> None:
    page = parse_databricks_supported_models_page(
        """
        <h1>Supported models</h1>
        <h2 id="gpt-test">OpenAI GPT Test<a href="#gpt-test">​</a></h2>
        <p>Endpoint name: <code>databricks-gpt-test</code></p>
        <p>Supported inputs: Text, Images</p>
        <div class="IMPORTANT"><div><p>Important</p><p>Follow the <a href="/usage-policy">usage policy</a>.<p>Cache details.</p></p></div></div>
        <p>Availability: Pay-per-token</p>
        <p>General <a>model details</a>.</p>
        """,
        "https://example.com/models",
    )

    assert page.models[0].name == "OpenAI GPT Test"
    assert page.models[0].endpoint_name == "databricks-gpt-test"
    assert page.models[0].supported_inputs == ["Text", "Images"]
    assert page.models[0].description == "Availability: Pay-per-token. General model details."
    assert page.models[0].notices[0].model_dump() == {
        "kind": "important",
        "text": "Follow the usage policy. Cache details.",
        "links": [
            {
                "label": "usage policy",
                "url": "https://example.com/usage-policy",
            }
        ],
    }


def test_public_metadata_parsers_cover_dbx_tools_fields() -> None:
    capabilities = parse_databricks_capabilities(
        """
        <h2 id="databricks-hosted-foundation-models">Models</h2>
        <p><code>databricks-gpt-5-4</code></p>
        <h2 id="supported-input-types">Inputs</h2><p>Text and image</p>
        <h2 id="limitations">Limitations</h2><p><code>apply_patch</code></p>
        """,
        """
        <h2 id="supported-models">Models</h2>
        <h3>OpenAI</h3><p><code>system.ai.gpt-5-4</code></p>
        """,
    )
    assert capabilities == {
        "responses": ["databricks-gpt-5-4"],
        "image_input": ["databricks-gpt-5-4"],
        "apply_patch": ["databricks-gpt-5-4"],
        "web_search": ["system.ai.gpt-5-4"],
    }

    limits = parse_databricks_rate_limits(
        """
        <table><thead><tr><th>Large language models<th>ITPM limit<th>OTPM limit<th>RPH limit
        <tbody><tr><td>GPT-5.4<td>1,000,000<td>100,000<td>360,000</table>
        """
    )
    assert limits["gpt-5-4"] == {
        "input_tokens_per_minute": 1_000_000,
        "output_tokens_per_minute": 100_000,
        "queries_per_hour": 360_000,
    }

    retired = parse_databricks_retired_models(
        """
        <table><thead><tr><th>Partner model<th>Retirement date<th>Recommended replacement model
        <tbody><tr><td>GPT-5.1<td>Pay-per-token: July 16, 2026<td>GPT-5.4</table>
        """
    )
    assert retired == [
        {
            "name": "GPT-5.1",
            "schedules": [{"offering": "pay_per_token", "dates": ["2026-07-16"]}],
            "replacement_name": "GPT-5.4",
        }
    ]

    latency = parse_model_latency_benchmark(
        {
            "generated_at": "2026-08-03T07:12:50Z",
            "max_tokens": 512,
            "results": [
                {
                    "model": "openai/gpt-5.4",
                    "ok": True,
                    "tokens_per_second": 100,
                    "ttft_millis": 250,
                    "successful_runs": 5,
                }
            ],
        }
    )
    assert latency["gpt-5-4"]["score"] == 5_370


def test_models_dev_matching_prefers_databricks_then_owning_publisher() -> None:
    documented = parse_databricks_supported_models_page(
        """
        <h1>Supported models</h1>
        <h2 id="gpt-test">OpenAI GPT Test</h2>
        <p>Endpoint name: databricks-gpt-test</p>
        """,
        "https://example.com/models",
    ).models[0]

    def model(model_id: str, canonical_model_id: str | None = None) -> dict[str, object]:
        return {
            "id": model_id,
            "name": model_id,
            "description": "Model description",
            "attachment": True,
            "reasoning": True,
            "tool_call": True,
            "release_date": "2026-10-01",
            "last_updated": "2026-10-30",
            "modalities": {"input": ["text"], "output": ["text"]},
            "open_weights": False,
            "limit": {"context": 200000, "output": 32000},
            "canonical_model_id": canonical_model_id,
        }

    data = ModelsDevSyncClient.model.validate_python(
        {
            "gateway": {
                "id": "gateway",
                "env": [],
                "npm": "@ai-sdk/openai-compatible",
                "name": "Gateway",
                "doc": "https://example.com/gateway",
                "models": {
                    "variant": model("openai/gpt-test-pro", "openai/gpt-test"),
                },
            },
            "openai": {
                "id": "openai",
                "env": [],
                "npm": "@ai-sdk/openai",
                "name": "OpenAI",
                "doc": "https://example.com/openai",
                "models": {"base": model("gpt-test")},
            },
            "databricks": {
                "id": "databricks",
                "env": [],
                "npm": "@ai-sdk/openai-compatible",
                "name": "Databricks",
                "doc": "https://example.com/databricks",
                "models": {"base": model("databricks-gpt-test")},
            },
        }
    )

    provider, matched = _best_models_dev_match(
        documented, _models_dev_records(data)
    ) or (None, None)
    assert provider is not None and provider.id == "databricks"
    assert matched is not None and matched.id == "databricks-gpt-test"

    provider, matched = _best_models_dev_match(
        documented,
        [
            record
            for record in _models_dev_records(data)
            if record[0].id != "databricks"
        ],
    ) or (None, None)
    assert provider is not None and provider.id == "openai"
    assert matched is not None and matched.id == "gpt-test"


def test_supported_models_parser_ignores_wrappers_and_non_model_sections() -> None:
    page = parse_databricks_supported_models_page(
        """
        <h1>Supported models</h1>
        <h2 id="in-this-article">In this article</h2>
        <div><h2 id="gpt-test">OpenAI GPT Test</h2>
        <p>Endpoint name: <code>databricks-gpt-test</code></p>
        <p>Supported inputs: Text</p></div>
        """,
        "https://example.com/models",
    )

    assert [model.name for model in page.models] == ["OpenAI GPT Test"]
    assert page.models[0].endpoint_name == "databricks-gpt-test"


def test_pricing_parser_combines_page_rates_with_cloud_sku_prices() -> None:
    foundation_url = "https://www.databricks.com/product/pricing/foundation-model-serving"
    proprietary_url = "https://www.databricks.com/product/pricing/proprietary-foundation-model-serving"
    pages = {
        foundation_url: {
            "section": {
                "__typename": "Drupal_ParagraphPricingRichtext",
                "fieldDescription": {
                    "processed": """
                    <h3>Pay Per Token</h3>
                    <table>
                      <thead><tr><th rowspan="2">Model</th><th colspan="2">Pay Per Token (DBU Per 1M Tokens)</th></tr>
                      <tr><th>Input</th><th>Output</th></tr></thead>
                      <tbody><tr><td>GLM-5.2, 5.3</td><td>20</td><td>62.857</td></tr></tbody>
                    </table>
                    """
                },
                "fieldItem": {
                    "entity": {
                        "fieldPricingClouds": ["aws", "google"],
                        "fieldPricingVendors": [],
                    }
                },
            }
        },
        proprietary_url: {
            "section": {
                "__typename": "Drupal_ParagraphPricingRichtext",
                "fieldDescription": {
                    "processed": """
                    <h3>Pay Per Token</h3>
                    <table>
                      <thead><tr><th rowspan="2">Model</th><th rowspan="2"></th><th colspan="2">Standard Pay Per Token (DBU Per 1M Tokens)</th></tr>
                      <tr><th>Input</th><th>Output</th></tr></thead>
                      <tbody>
                        <tr><td rowspan="2">GPT-6.1 Sol</td><td>Short context</td><td>28.571</td><td>142.857</td></tr>
                        <tr><td>Long context</td><td>57.143</td><td>214.286</td></tr>
                      </tbody>
                    </table>
                    """
                },
                "fieldItem": {
                    "entity": {
                        "fieldPricingClouds": [],
                        "fieldPricingVendors": ["openai"],
                    }
                },
            }
        },
    }
    cards = {
        "fmServingSku": {
            "AWS": {"GLM-5.2": {"US East": "0.07"}},
            "Azure": {"GLM-5.2": {"East US": "0.08"}},
            "GCP": {"GLM-5.2": {"US (Iowa)": "0.09"}},
        },
        "premium": {
            "AWS": {"prop_model_serving": {"OpenAI": "0.07"}},
            "Azure": {"prop_model_serving": {"OpenAI": "0.08"}},
            "GCP": {"prop_model_serving": {"OpenAI": "0.09"}},
        },
    }

    pricing = parse_databricks_pricing_catalog(pages, cards)

    assert pricing.default_regions == {
        "aws": "US East",
        "azure": "East US",
        "gcp": "US (Iowa)",
    }
    assert pricing.usd_per_dbu == {"aws": 0.07, "azure": 0.08, "gcp": 0.09}
    glm = next(entry for entry in pricing.entries if "GLM-5.3" in entry["names"])
    assert glm["clouds"] == ["aws", "gcp"]
    assert glm["rates"] == {"input": 20.0, "output": 62.857}
    gpt = next(entry for entry in pricing.entries if entry["names"] == ["GPT-6.1 Sol"])
    assert gpt["rates"] == {
        "short_context_input": 28.571,
        "short_context_output": 142.857,
        "long_context_input": 57.143,
        "long_context_output": 214.286,
    }
    assert gpt["usd_per_dbu"] == {"aws": 0.07, "azure": 0.08, "gcp": 0.09}


def test_pricing_matching_handles_equivalent_names_without_crossing_versions() -> None:
    base = {
        "aliases": [],
        "publisher": "Google",
        "release_date": None,
    }
    assert _pricing_match_score(
        "databricks-gemini-3-flash",
        {**base, "name": "Google Gemini 3 Flash"},
        {"names": ["Gemini 3.0 Flash"]},
    ) == 3
    assert _pricing_match_score(
        "databricks-qwen3-embedding-0-6b",
        {
            **base,
            "name": "Alibaba Cloud Qwen3-Embedding-0.6B",
            "publisher": "Alibaba Cloud",
        },
        {"names": ["Qwen 3 0.6B Embedding"]},
    ) == 2
    assert _pricing_match_score(
        "databricks-deepseek-v4-1-flash",
        {
            **base,
            "name": "DeepSeek V4.1 Flash",
            "publisher": "DeepSeek",
            "release_date": datetime(2026, 9, 10, tzinfo=UTC).date(),
        },
        {"names": ["DeepSeek V4.1 Flash (0910)"]},
    ) == 3
    assert _pricing_match_score(
        "databricks-kimi-k3-1-pro",
        {
            **base,
            "name": "Moonshot AI Kimi K3.1 Pro",
            "publisher": "Moonshot AI",
        },
        {"names": ["Kimi K3"]},
    ) == 0


def test_ambiguous_aliases_are_removed_from_all_models() -> None:
    models = {
        "one": {"aliases": ["shared", "one-only"]},
        "two": {"aliases": ["shared", "two-only"]},
    }

    _remove_ambiguous_aliases(models)

    assert models == {
        "one": {"aliases": ["one-only"]},
        "two": {"aliases": ["two-only"]},
    }


def test_builds_catalog_from_python_sources() -> None:
    fetched = datetime(2026, 11, 3, tzinfo=UTC)
    models_dev = ModelsDevSyncClient.model.validate_python(
        {
            "openai": {
                "id": "openai",
                "env": [],
                "npm": "@ai-sdk/openai",
                "name": "Eden AI",
                "doc": "https://example.com",
                "models": {
                    "gpt-test": {
                        "id": "gpt-test",
                        "name": "GPT Test",
                        "description": "Model description",
                        "attachment": True,
                        "reasoning": True,
                        "reasoning_options": [
                            {
                                "type": "effort",
                                "values": ["low", "medium", "high", "extra-high"],
                            },
                            {"type": "toggle"},
                            {"type": "budget_tokens", "min": 1024, "max": 32768},
                        ],
                        "tool_call": True,
                        "structured_output": True,
                        "release_date": "2026-10-01",
                        "last_updated": "2026-10-30",
                        "family": "gpt",
                        "status": "beta",
                        "modalities": {"input": ["text", "pdf"], "output": ["text"]},
                        "open_weights": False,
                        "limit": {"context": 200000, "output": 32000},
                        "canonical_model_id": "openai/gpt-test",
                    }
                },
            }
        }
    )
    page = parse_databricks_supported_models_page(
        '<h1>Models</h1>' + DELEGATION_HTML + '<h2 id="gpt-test">OpenAI GPT Test</h2><p>Endpoint name: databricks-gpt-test</p>',
        "https://example.com",
    )
    databricks = DatabricksCatalogData(
        pricing=DatabricksPricingCatalog(
            defaultRegions={"aws": "US East", "azure": "East US", "gcp": "US Iowa"},
            usdPerDbu={"aws": 0.07, "azure": 0.08, "gcp": 0.09},
            entries=[
                {
                    "names": ["GPT Test"],
                    "clouds": ["aws", "azure", "gcp"],
                    "vendor": "openai",
                    "mode": "pay_per_token",
                    "unit": "per_million_tokens",
                    "rates": {"input": 2.0, "output": 6.0},
                    "usd_per_dbu": {"aws": 0.07, "azure": 0.08, "gcp": 0.09},
                    "source_url": "https://example.com/pricing",
                }
            ],
        ),
        cloudProviders={
            cloud: {
                "cloudProvider": cloud,
                "supportedModels": page,
                "scoreFoundationModels": {},
                "webSearch": {},
                "retiredModelsPolicy": {},
            }
            for cloud in ("aws", "azure", "gcp")
        },
    )
    sources = CatalogSyncSources(
        models_dev=SyncResult(source="models.dev", fetchedAt=fetched, data=models_dev),
        model_params=SyncResult(
            source="modelparams.dev",
            fetchedAt=fetched,
            data=ModelParamsData.model_validate(
                {"$schema": "https://example.com", "generatedAt": fetched, "count": 0, "models": []}
            ),
        ),
        lm_arena=SyncResult(
            source="lm-arena",
            fetchedAt=fetched,
            data=LMArenaCatalogData.model_validate(
                {
                    "dataset": "x",
                    "split": "latest",
                    "metadata": [],
                    "configurations": {
                        "agent": {
                            "rows": [
                                {
                                    "model_name": "GPT Test (High)",
                                    "source_url": "https://huggingface.co/datasets/x/blob/main/agent/latest-00000-of-00001.parquet?sql_row=0",
                                    "rank": 2,
                                    "leaderboard_publish_date": "2026-10-31",
                                    "score": 0.42,
                                    "score_ci_lower": 0.4,
                                    "score_ci_upper": 0.44,
                                    "observation_count": 120,
                                    "session_count": 40,
                                    "category": "overall",
                                },
                                {
                                    "model_name": "Unrelated Model",
                                    "source_url": "https://huggingface.co/datasets/x/blob/main/agent/latest-00000-of-00001.parquet?sql_row=1",
                                    "rank": 1,
                                    "score": 0.7,
                                    "score_ci_lower": 0.6,
                                    "score_ci_upper": 0.8,
                                    "observation_count": 50,
                                },
                            ]
                        }
                    },
                }
            ),
        ),
        live_bench=SyncResult(
            source="livebench",
            fetchedAt=fetched,
            data=LiveBenchCatalogData.model_validate(
                {
                    "dataset": "LiveBench/livebench.github.io",
                    "release": "2026-10-30",
                    "metadata": [],
                    "categories": {"Coding": ["code_generation", "code_completion"]},
                    "rows": [
                        {
                            "model": "unrelated-model",
                            "source_url": "https://github.com/LiveBench/livebench.github.io/blob/main/public/table_2026_10_30.csv#L2",
                            "scores": {"code_generation": 99, "code_completion": 99},
                        },
                        {
                            "model": "gpt-test-high-effort",
                            "source_url": "https://github.com/LiveBench/livebench.github.io/blob/main/public/table_2026_10_30.csv#L3",
                            "scores": {"code_generation": 80, "code_completion": 90},
                        },
                    ],
                }
            ),
        ),
        databricks=SyncResult(source="databricks", fetchedAt=fetched, data=databricks),
    )

    sync = CatalogSync(
        models_dev=StaticClient(sources.models_dev.data),  # type: ignore[arg-type]
        model_params=StaticClient(sources.model_params.data),  # type: ignore[arg-type]
        lm_arena=StaticClient(sources.lm_arena.data),  # type: ignore[arg-type]
        live_bench=StaticClient(sources.live_bench.data),  # type: ignore[arg-type]
        databricks=StaticClient(sources.databricks.data),  # type: ignore[arg-type]
        openrouter=StaticClient(OpenRouterData()),  # type: ignore[arg-type]
    )
    raw = serialize_sources(sync.sync_sources())

    catalog = build_model_catalog(sources)
    model = catalog.models["databricks-gpt-test"]
    assert set(raw) == {
        "modelsDev",
        "modelParams",
        "lmArena",
        "liveBench",
        "databricks",
        "openrouter",
    }
    assert raw["modelsDev"]["fetchedAt"]
    assert model.aliases == ["openai/gpt-test", "gpt-test"]
    assert model.family == "gpt"
    assert model.publisher == "OpenAI"
    assert model.status == "active"
    assert model.modalities.input == ["text", "application/pdf"]
    assert model.capabilities.reasoning is not None
    assert model.capabilities.reasoning.model_dump(mode="json", exclude_none=True) == {
        "supported": True,
        "effort": ["low", "medium", "high", "xhigh"],
        "toggle": True,
        "budget": {"min": 1024, "max": 32768},
    }
    assert model.limits.context == 200000
    assert set(model.availability) == {"aws", "azure", "gcp"}
    assert {value.status for value in model.availability.values()} == {"active"}
    assert model.price["aws"]["DBU"].rates == {"input": 2.0, "output": 6.0}
    assert model.price["azure"]["USD"].rates == {"input": 0.16, "output": 0.48}
    assert model.average_price["USD"].rates == {"input": 0.16, "output": 0.48}
    assert model.rankings[0].model_dump(mode="json", exclude_none=True) == {
        "source_model": "GPT Test (High)",
        "domain": "agent",
        "category": "overall",
        "rank": 2,
        "published_at": "2026-10-31",
        "variant": {"reasoning_effort": "high"},
        "sources": [
            {
                "label": "LM Arena",
                "url": "https://arena.ai/leaderboard",
            },
            {
                "label": "LM Arena dataset",
                "url": "https://huggingface.co/datasets/x/blob/main/agent/latest-00000-of-00001.parquet?sql_row=0",
            },
        ],
        "metric": "score",
        "score": 0.42,
        "lower": 0.4,
        "upper": 0.44,
        "observations": 120,
        "sessions": 40,
    }
    assert model.benchmarks[0].model_dump(mode="json", exclude_none=True) == {
        "source_model": "gpt-test-high-effort",
        "name": "Coding",
        "rank": 2,
        "score": 85.0,
        "task_count": 2,
        "published_at": "2026-10-30",
        "variant": {"reasoning_effort": "high"},
        "sources": [
            {
                "label": "LiveBench",
                "url": "https://github.com/LiveBench/livebench.github.io/blob/main/public/table_2026_10_30.csv#L3",
            }
        ],
    }
    assert [source.url for source in model.sources["description"]] == [
        "https://models.dev/models/openai/gpt-test"
    ]
    assert "use_cases" not in model.sources
    assert "rankings" not in model.sources
    assert "benchmarks" not in model.sources
    assert [source.url for source in model.sources["price"]] == ["https://example.com/pricing"]
    assert model.sources["average_price"] == model.sources["price"]
    assert model.use_cases == [
        "chat",
        "reasoning",
        "tool use",
        "agentic workflows",
        "document analysis",
        "coding",
    ]


def test_catalog_sync_caches_normalized_catalog_and_refreshes(tmp_path) -> None:
    fetched = datetime(2026, 11, 3, tzinfo=UTC)
    models_dev = StaticClient(ModelsDevSyncClient.model.validate_python({}))
    model_params = StaticClient(
        ModelParamsData.model_validate(
            {
                "$schema": "https://example.com",
                "generatedAt": fetched,
                "count": 0,
                "models": [],
            }
        )
    )
    lm_arena = StaticClient(
        LMArenaCatalogData(
            dataset="x", split="latest", metadata=[], configurations={}
        )
    )
    live_bench = StaticClient(
        LiveBenchCatalogData(
            dataset="x", release="2026-11-03", metadata=[], categories={}, rows=[]
        )
    )
    databricks = StaticClient(
        DatabricksCatalogData(
            pricing=DatabricksPricingCatalog(), cloudProviders={}
        )
    )
    sync = CatalogSync(
        models_dev=models_dev,  # type: ignore[arg-type]
        model_params=model_params,  # type: ignore[arg-type]
        lm_arena=lm_arena,  # type: ignore[arg-type]
        live_bench=live_bench,  # type: ignore[arg-type]
        databricks=databricks,  # type: ignore[arg-type]
        openrouter=StaticClient(OpenRouterData()),  # type: ignore[arg-type]
        options=SyncClientOptions(
            cache_directory=tmp_path, cache_name="catalog", cache_ttl=60
        ),
    )

    first = sync.sync()
    second = sync.sync()
    refreshed = sync.sync(refresh=True)

    assert first == second
    assert refreshed.schema_version == first.schema_version
    assert refreshed.models == first.models
    assert refreshed.updated_at >= first.updated_at
    assert models_dev.calls == 2
    assert model_params.calls == 2
    assert lm_arena.calls == 2
    assert live_bench.calls == 2
    assert databricks.calls == 2
    with Cache(tmp_path / "catalog") as cache:
        assert len(cache) == 1


def test_catalog_sync_gives_each_source_client_its_cache_options(tmp_path) -> None:
    options = SyncClientOptions(
        cache_directory=tmp_path, cache_enabled=False, cache_name="catalog", cache_ttl=60
    )
    sync = CatalogSync(options=options)

    for client in (
        sync.models_dev,
        sync.model_params,
        sync.lm_arena,
        sync.live_bench,
        sync.databricks,
        sync.openrouter,
    ):
        assert client.options == replace(options, cache_name=None)


RATE_LIMITS_HTML = """
<h3 id="maximum-output-tokens-for-open-models">Maximum output tokens for open models</h3>
<table><thead><tr><th>Model<th>Maximum output tokens
<tbody><tr><td>Meta Llama 4 Maverick<td>8,192
<tr><td>OpenAI GPT OSS 120B<td>25,000</table>
<h3 id="rate-limits-by-model">Rate limits by model</h3>
<table><thead><tr><th>Large language models<th>ITPM limit<th>OTPM limit<th>RPH limit
<tbody><tr><td>Meta Llama 4 Maverick<td>200,000<td>20,000<td>360,000
<tr><td>GPT-5.5<td>1,000,000<td>100,000<td>360,000</table>
<h3 id="output-token-limits">Output token limits</h3>
<table><thead><tr><th>Model<th>Output token limit
<tbody><tr><td>Llama 4 Maverick<td>4,096
<tr><td>Gemma 3 12B<td>8,192</table>
"""


def _models_dev_model(model_id: str, **overrides: object) -> dict[str, object]:
    return {
        "id": model_id,
        "name": model_id,
        "description": "Provider description",
        "attachment": False,
        "reasoning": False,
        "tool_call": True,
        "release_date": "2026-10-01",
        "last_updated": "2026-10-30",
        "modalities": {"input": ["text"], "output": ["text"]},
        "open_weights": False,
        "limit": {"context": 1_050_000, "input": 922_000, "output": 128_000},
        **overrides,
    }


DELEGATION_HTML = (
    "<p>For OpenAI, Google Gemini, and Anthropic models, the context window and maximum "
    "output tokens match the values published by the respective model provider.</p>"
)


def _documented(html: str, intro: str = DELEGATION_HTML):
    return parse_databricks_supported_models_page(
        f"<h1>Supported models</h1>{intro}{html}",
        "https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models",
    ).models


def _limits_catalog(models_dev: dict[str, object], page_html: str):
    fetched = datetime(2026, 12, 2, tzinfo=UTC)
    page = parse_databricks_supported_models_page(
        f"<h1>Supported models</h1>{DELEGATION_HTML}{page_html}",
        "https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models",
    )
    databricks = DatabricksCatalogData(
        pricing=DatabricksPricingCatalog(),
        cloudProviders={
            "aws": {"cloudProvider": "aws", "supportedModels": page}
        },
        rateLimits=parse_databricks_rate_limits(RATE_LIMITS_HTML),
        outputTokenLimits=parse_databricks_output_token_limits(RATE_LIMITS_HTML),
    )
    return build_model_catalog(
        CatalogSyncSources(
            models_dev=SyncResult(
                source="models.dev",
                fetchedAt=fetched,
                data=ModelsDevSyncClient.model.validate_python(models_dev),
            ),
            model_params=SyncResult(
                source="modelparams.dev",
                fetchedAt=fetched,
                data=ModelParamsData.model_validate(
                    {"$schema": "https://example.com", "generatedAt": fetched, "count": 0, "models": []}
                ),
            ),
            lm_arena=SyncResult(
                source="lm-arena",
                fetchedAt=fetched,
                data=LMArenaCatalogData(dataset="x", split="latest", metadata=[], configurations={}),
            ),
            live_bench=SyncResult(
                source="livebench",
                fetchedAt=fetched,
                data=LiveBenchCatalogData(
                    dataset="x", release="2026-12-01", metadata=[], categories={}, rows=[]
                ),
            ),
            databricks=SyncResult(source="databricks", fetchedAt=fetched, data=databricks),
        )
    )


def _provider(provider_id: str, models: dict[str, dict[str, object]]) -> dict[str, object]:
    return {
        "id": provider_id,
        "env": [],
        "npm": "@ai-sdk/openai-compatible",
        "name": provider_id,
        "doc": "https://example.com",
        "models": models,
    }


def test_service_identity_merges_endpoint_only_clouds_in_either_order() -> None:
    fetched = datetime(2026, 12, 2, tzinfo=UTC)
    endpoint = "databricks-gpt-test"
    service = "system.ai.gpt-test"
    endpoint_page = parse_databricks_supported_models_page(
        f'<h1>Models</h1><h2 id="gpt-test">GPT Test</h2><p>Endpoint name: {endpoint}</p>',
        "https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models",
    )
    service_page = endpoint_page.model_copy(deep=True)
    service_page.models[0].service_name = service
    # Endpoint-only identities remain endpoint-only when no service is documented.
    standalone = endpoint_page.models[0].model_copy(update={
        "section_id": "standalone", "name": "Standalone", "endpoint_name": "databricks-standalone",
    })
    endpoint_page.models.append(standalone)
    for order in (("aws", "azure"), ("azure", "aws")):
        data = DatabricksCatalogData(
            pricing=DatabricksPricingCatalog(),
            cloudProviders={cloud: {
                "cloudProvider": cloud,
                "supportedModels": endpoint_page if cloud == "aws" else service_page,
            } for cloud in order},
        )
        result = build_model_catalog(CatalogSyncSources(
            models_dev=SyncResult(source="models.dev", fetchedAt=fetched, data={}),
            model_params=SyncResult(source="modelparams.dev", fetchedAt=fetched, data=ModelParamsData.model_validate({
                "$schema": "https://example.com", "generatedAt": fetched, "count": 0, "models": [],
            })),
            lm_arena=SyncResult(source="lm-arena", fetchedAt=fetched, data=LMArenaCatalogData(
                dataset="x", split="latest", metadata=[], configurations={},
            )),
            live_bench=SyncResult(source="livebench", fetchedAt=fetched, data=LiveBenchCatalogData(
                dataset="x", release="2026-12-01", metadata=[], categories={}, rows=[],
            )),
            databricks=SyncResult(source="databricks", fetchedAt=fetched, data=data),
        ))
        assert set(result.models) == {service, "databricks-standalone"}
        model = result.models[service]
        assert model.aliases == [endpoint]
        assert set(model.availability) == {"aws", "azure"}
        assert model.availability["aws"].service_name is None
        assert model.availability["azure"].service_name == service
        assert any("supported-models" in source.url for source in model.sources["aliases"])


def test_gateway_only_deployments_publish_no_endpoint_name() -> None:
    fetched = datetime(2026, 12, 2, tzinfo=UTC)
    service = "system.ai.gemini-test"
    endpoint = "databricks-gemini-test"
    page = parse_databricks_supported_models_page(
        '<h1>Models</h1><h2 id="gemini-test">Gemini Test</h2>'
        f"<p>Model service name: {service}</p><p>Endpoint name: {endpoint}</p>"
        "<p>This model is available only through Unity Gateway. Use the model service name "
        f"{service} in your requests. Queries to the {endpoint} serving endpoint are not supported. "
        "You can query it with the Chat Completions API, the Anthropic Messages API, and the Responses API.</p>"
        '<h2 id="plain">Plain</h2><p>Model service name: system.ai.plain</p><p>Endpoint name: databricks-plain</p>',
        "https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models",
    )
    result = build_model_catalog(CatalogSyncSources(
        models_dev=SyncResult(source="models.dev", fetchedAt=fetched, data={}),
        model_params=SyncResult(source="modelparams.dev", fetchedAt=fetched, data=ModelParamsData.model_validate({
            "$schema": "https://example.com", "generatedAt": fetched, "count": 0, "models": [],
        })),
        lm_arena=SyncResult(source="lm-arena", fetchedAt=fetched, data=LMArenaCatalogData(
            dataset="x", split="latest", metadata=[], configurations={},
        )),
        live_bench=SyncResult(source="livebench", fetchedAt=fetched, data=LiveBenchCatalogData(
            dataset="x", release="2026-12-01", metadata=[], categories={}, rows=[],
        )),
        databricks=SyncResult(source="databricks", fetchedAt=fetched, data=DatabricksCatalogData(
            pricing=DatabricksPricingCatalog(),
            cloudProviders={"aws": {"cloudProvider": "aws", "supportedModels": page}},
        )),
    ))
    availability = result.models[service].availability["aws"]
    # The documented endpoint stays an alias but is not published as invocable.
    assert availability.endpoint_name is None
    assert availability.service_name == service
    assert endpoint in result.models[service].aliases
    assert result.models["system.ai.plain"].availability["aws"].endpoint_name == "databricks-plain"


def test_reasoning_table_rows_list_every_documented_model() -> None:
    rows = parse_databricks_reasoning_models(REASONING_HTML)
    assert [row["models"] for row in rows] == [
        ["system.ai.claude-opus-5-6"],
        ["databricks-claude-sonnet-4-6", "databricks-claude-sonnet-4-5"],
        ["databricks-claude-haiku-5-5"],
        ["databricks-gpt-6-sol", "databricks-gpt-6-luna"],
    ]
    assert rows[0]["type"] == "Reasoning only"
    assert "reasoning cannot be disabled" in rows[0]["details"]


def test_forced_tool_choice_thinking_rule_phrasings() -> None:
    assert parse_thinking_rejects_forced_tool_choice(EXTENDED_THINKING_MARKDOWN)
    assert parse_thinking_rejects_forced_tool_choice(
        'With thinking enabled, tool_choice: {"type": "any"} and {"type": "tool"} are not supported.'
    )
    assert not parse_thinking_rejects_forced_tool_choice("Forced tool calls are supported.")
    assert not parse_thinking_rejects_forced_tool_choice("Thinking between tool calls needs a beta.")


def _params(provider: str, model: str, **values: list[str]) -> ModelParamsModel:
    return ModelParamsModel.model_validate({
        "provider": provider, "authType": "api_key", "apiSurface": "chat", "model": model,
        "params": [
            {"path": path.replace("__", "."), "label": path, "description": "", "group": "g", "type": "enum", "values": options}
            for path, options in values.items()
        ],
    })


def test_documented_request_capabilities_follow_documented_sources() -> None:
    rows = parse_databricks_reasoning_models(REASONING_HTML)
    rule = {"Anthropic": True}

    def request(identity: str, *, publisher: str = "Anthropic", texts=(), params=(), rules=rule):
        return documented_request_capabilities(
            {identity}, publisher=publisher, texts=list(texts), documentation_url="https://docs.databricks.com/x",
            reasoning_rows=rows, model_params=list(params), thinking_rejects_forced_tool_choice=rules,
        )

    always = request("claude-opus-5-6")
    assert always["reasoning_mode"] == "adaptive"
    assert always["forced_tool_choice"] is False
    assert [source["label"] for source in always["forced_tool_choice_sources"]] == [
        "Databricks reasoning documentation", "Anthropic extended thinking documentation",
    ]
    # The deprecation sentence applies only to the models it names.
    assert request("claude-sonnet-4-6")["reasoning_mode"] == "adaptive"
    assert request("claude-sonnet-4-5")["reasoning_mode"] == "budget"
    # Thinking can be disabled, so forcing a tool call is not documented as rejected.
    haiku = request("claude-haiku-5-5")
    assert haiku["reasoning_mode"] == "adaptive" and "forced_tool_choice" not in haiku
    # Without the provider rule, nothing is stated.
    assert "forced_tool_choice" not in request("claude-opus-5-6", rules={})
    gpt = request("gpt-6-luna", publisher="OpenAI", params=[_params("openai", "gpt-6-luna", tool_choice=["auto", "none", "required"])])
    assert (gpt["reasoning_mode"], gpt["forced_tool_choice"]) == ("effort", True)
    assert request("kimi-k3-1-pro", publisher="Moonshot AI", params=[_params("moonshot", "kimi-k3.1-pro", tool_choice=["auto", "none"])])["forced_tool_choice"] is False
    # No reasoning row: the supported-models text, then modelparams.dev thinking types.
    sonnet = request("claude-sonnet-5-6", texts=["Adaptive thinking is always enabled, and reasoning cannot be disabled."])
    assert (sonnet["reasoning_mode"], sonnet["forced_tool_choice"]) == ("adaptive", False)
    assert sonnet["reasoning_mode_sources"] == [{"label": "Databricks documentation", "url": "https://docs.databricks.com/x"}]
    assert request("claude-opus-5-5", params=[_params("anthropic", "claude-opus-5-5", thinking__type=["adaptive"])])["reasoning_mode"] == "adaptive"
    assert "reasoning_mode" not in request(
        "claude-sonnet-4-1", params=[_params("anthropic", "claude-sonnet-4-1", thinking__type=["disabled", "adaptive", "enabled"])]
    )
    assert request("unknown-model", publisher="Example") == {}


def test_unity_gateway_only_phrasings() -> None:
    assert not unity_gateway_only(["Reasoning cannot be disabled."], endpoint_name="databricks-example")
    assert unity_gateway_only([
        "This model is available only through Unity Gateway. Use the model service name system.ai.example "
        "in your requests. For tool calling, use the Responses API."
    ])
    # No serving endpoint, documented only through the gateway.
    assert unity_gateway_only(["Query this model through Unity Gateway using the model service name system.ai.example."])
    assert unity_gateway_only(
        ["Query this model only through Unity Gateway with the System One API. Set model to system.ai.example."],
        endpoint_name="databricks-example",
    )
    assert unity_gateway_only(
        ["Queries to the databricks-example serving endpoint are not supported."],
        endpoint_name="databricks-example",
    )
    # Provider-hosted behind the gateway, with a serving endpoint and no "only".
    assert not unity_gateway_only(
        ["Hosting: Provider-hosted by Example, Inc. and served through Unity Gateway"],
        endpoint_name="databricks-example",
    )


def test_output_token_limit_parser_reads_request_limits_not_throughput() -> None:
    limits = parse_databricks_output_token_limits(RATE_LIMITS_HTML)

    assert limits["meta-llama-4-maverick"].output == 8192
    assert limits["meta-llama-4-maverick"].source_url.endswith(
        "/limits#maximum-output-tokens-for-open-models"
    )
    assert limits["openai-gpt-oss-120-b"].output == 25_000
    # Alternate "Output token limit" header is supported.
    assert limits["gemma-3-12-b"].output == 8192
    assert limits["llama-4-maverick"].output == 4096
    assert limits["llama-4-maverick"].source_url.endswith("/limits#output-token-limits")
    # ITPM/OTPM tables are per-minute throughput and never become request limits.
    assert "gpt-5-5" not in limits
    assert 20_000 not in {value.output for value in limits.values()}


def test_output_token_limit_parser_fails_without_documented_table() -> None:
    import pytest

    with pytest.raises(ValueError, match="maximum output-token"):
        parse_databricks_output_token_limits(
            "<table><tr><th>Model<th>ITPM limit<th>OTPM limit<tr><td>X<td>1<td>2</table>"
        )


def test_context_window_extraction_is_conservative() -> None:
    cases = {
        "The model supports a 256K context window and up to 25K output tokens.": 256_000,
        "It supports a 500,000-token context window and function calling.": 500_000,
        "It supports a context window of up to 1,048,576 tokens.": 1_048_576,
        "The model supports a context length of 1 million tokens.": 1_000_000,
        "It features a 128K token context window.": 128_000,
        "A model with a context of 128,000 tokens that was built by Meta.": 128_000,
        "Gemma 3 has up to a 128K token context and multilingual support.": 128_000,
        "Handles long contexts up to ~32K tokens.": None,
        "Designed to handle ultra-long contexts and multi-step workflows.": None,
        "Reasoning across the full context window for long-context workloads.": None,
        "An embedding window of 8192 tokens and up to 25K output tokens.": None,
        "A 128K context window, later expanded to a 256K context window.": None,
    }
    for description, expected in cases.items():
        assert extract_databricks_context_window(description) == expected, description

    [model] = _documented(
        '<h2 id="glm">Zhipu AI GLM 5.3</h2><p>Endpoint name: databricks-glm-5-3</p>'
        "<p>It supports a context window of up to 1,048,576 tokens, and up to 65,536 output tokens.</p>"
    )
    assert model.context_window == 1_048_576


def test_delegated_limit_families() -> None:
    models = {
        model.endpoint_name: model
        for model in _documented(
            """
            <h2 id="gpt">OpenAI GPT-5.5</h2><p>Endpoint name: databricks-gpt-5-5</p>
            <h2 id="claude">Anthropic Claude Opus 5</h2><p>Endpoint name: databricks-claude-opus-5</p>
            <h2 id="gemini">Google Gemini 3.5 Flash</h2><p>Endpoint name: databricks-gemini-3-5-flash</p>
            <h2 id="gemma">Google Gemma 3 12B</h2><p>Endpoint name: databricks-gemma-3-12b</p>
            <h2 id="oss">OpenAI GPT OSS 120B</h2><p>Endpoint name: databricks-gpt-oss-120b</p>
            <h2 id="llama">Meta Llama 4 Maverick</h2><p>Endpoint name: databricks-llama-4-maverick</p>
            <h2 id="kimi">Moonshot AI Kimi K3</h2><p>Endpoint name: databricks-kimi-k3</p>
            """
        )
    }
    proprietary = ModelsDevSyncClient.model.validate_python(
        {"p": _provider("p", {"m": _models_dev_model("m")})}
    )["p"].models["m"]
    open_weights = proprietary.model_copy(update={"open_weights": True})

    assert delegates_provider_limits(models["databricks-gpt-5-5"], proprietary)
    assert delegates_provider_limits(models["databricks-claude-opus-5"], proprietary)
    assert delegates_provider_limits(models["databricks-gemini-3-5-flash"], proprietary)
    assert not delegates_provider_limits(models["databricks-gemma-3-12b"], proprietary)
    assert not delegates_provider_limits(models["databricks-gpt-oss-120b"], open_weights)
    assert not delegates_provider_limits(models["databricks-llama-4-maverick"], proprietary)
    assert not delegates_provider_limits(models["databricks-kimi-k3"], proprietary)


def test_limit_delegations_come_from_the_databricks_statement() -> None:
    assert parse_databricks_limit_delegations(DELEGATION_HTML) == [
        "OpenAI",
        "Google Gemini",
        "Anthropic",
    ]
    assert parse_databricks_limit_delegations("<p>No delegation statement.</p>") == []
    gpt = _documented(
        '<h2 id="gpt">OpenAI GPT-5.5</h2><p>Endpoint name: databricks-gpt-5-5</p>',
        intro="",
    )[0]
    proprietary = ModelsDevSyncClient.model.validate_python(
        {"p": _provider("p", {"m": _models_dev_model("m")})}
    )["p"].models["m"]
    assert gpt.limit_delegations == []
    assert not delegates_provider_limits(gpt, proprietary)


def test_public_limits_follow_databricks_first_precedence_with_member_sources() -> None:
    catalog = _limits_catalog(
        {
            "openai": _provider(
                "openai",
                {
                    "gpt-5.5": _models_dev_model("gpt-5.5", name="GPT-5.5"),
                    "gpt-5.1": _models_dev_model(
                        "gpt-5.1",
                        name="GPT-5.1",
                        limit={"context": 400_000, "output": 128_000},
                    ),
                },
            ),
            "meta": _provider(
                "meta",
                {
                    "llama-4-maverick": _models_dev_model(
                        "llama-4-maverick",
                        name="Llama 4 Maverick",
                        open_weights=True,
                        limit={"context": 1_000_000, "output": 16_384},
                    )
                },
            ),
            "zhipuai": _provider(
                "zhipuai",
                {
                    "glm-5.3": _models_dev_model(
                        "glm-5.3",
                        name="GLM-5.3",
                        open_weights=True,
                        limit={"context": 200_000, "output": 65_536},
                    )
                },
            ),
        },
        """
        <h2 id="openai-gpt-5-5">OpenAI GPT-5.5</h2><p>Endpoint name: databricks-gpt-5-5</p>
        <p>GPT-5.5 is OpenAI's frontier model.</p>
        <h2 id="openai-gpt-5-1">OpenAI GPT-5.1</h2><p>Endpoint name: databricks-gpt-5-1</p>
        <p>GPT-5.1 supports a 272K context window.</p>
        <h2 id="meta-llama-4-maverick">Meta Llama 4 Maverick</h2>
        <p>Endpoint name: databricks-llama-4-maverick</p><p>A mixture-of-experts model.</p>
        <h2 id="zhipu-ai-glm-5-3">Zhipu AI GLM 5.3</h2><p>Endpoint name: databricks-glm-5-3</p>
        <p>It supports a context window of up to 1,048,576 tokens.</p>
        """,
    )
    page = "https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models"
    output_page = (
        "https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/limits"
        "#maximum-output-tokens-for-open-models"
    )

    def urls(model_id: str) -> dict[str, list[str]]:
        model = catalog.models[model_id]
        return {
            key: [source.url for source in value]
            for key, value in model.sources.items()
            if key == "limits" or key.startswith("limits.")
        }

    gpt = catalog.models["databricks-gpt-5-5"]
    assert gpt.limits.model_dump(exclude_none=True) == {
        "context": 1_050_000,
        "input": 922_000,
        "output": 128_000,
    }
    delegated = ["https://models.dev/models/openai/gpt-5.5", page]
    assert urls("databricks-gpt-5-5") == {
        "limits.context": delegated,
        "limits.input": delegated,
        "limits.output": delegated,
        "limits": delegated,
    }

    # Explicit Databricks context overrides the provider; input is never inferred.
    gpt_5_1 = catalog.models["databricks-gpt-5-1"]
    assert gpt_5_1.limits.model_dump(exclude_none=True) == {"context": 272_000, "output": 128_000}
    assert urls("databricks-gpt-5-1") == {
        "limits.context": [f"{page}#openai-gpt-5-1"],
        "limits.output": ["https://models.dev/models/openai/gpt-5.1", page],
        "limits": [f"{page}#openai-gpt-5-1", "https://models.dev/models/openai/gpt-5.1", page],
    }

    # Hosted open models publish only Databricks-documented members.
    maverick = catalog.models["databricks-llama-4-maverick"]
    assert maverick.limits.model_dump(exclude_none=True) == {"output": 8192}
    assert urls("databricks-llama-4-maverick") == {
        "limits.output": [output_page],
        "limits": [output_page],
    }

    glm = catalog.models["databricks-glm-5-3"]
    assert glm.limits.model_dump(exclude_none=True) == {"context": 1_048_576}
    assert urls("databricks-glm-5-3") == {
        "limits.context": [f"{page}#zhipu-ai-glm-5-3"],
        "limits": [f"{page}#zhipu-ai-glm-5-3"],
    }
    assert catalog.models["databricks-gpt-5-5"].description == "GPT-5.5 is OpenAI's frontier model."


def test_github_api_requests_use_optional_token(monkeypatch) -> None:
    api = "https://api.github.com/repos/LiveBench/livebench.github.io/contents/public"
    raw = "https://raw.githubusercontent.com/LiveBench/livebench.github.io/main/public/table.csv"
    for name in ("GITHUB_TOKEN", "GH_TOKEN"):
        monkeypatch.delenv(name, raising=False)
    assert github_request_headers(api, {"accept": "json"}) == {"accept": "json"}

    monkeypatch.setenv("GH_TOKEN", "fallback-token")
    assert github_request_headers(api, {})["authorization"] == "Bearer fallback-token"
    monkeypatch.setenv("GITHUB_TOKEN", "workflow-token")
    assert github_request_headers(api, {})["authorization"] == "Bearer workflow-token"
    assert "authorization" not in github_request_headers(raw, {})


# Mirrors the current "Query reasoning models" markup, which omits optional closing tags.
REASONING_HTML = """<table><thead><tr><th><p>Models<th><p>Reasoning model type<th><p>Details<th><p>Parameters
<tbody><tr><td><p><code>system.ai.claude-opus-5-6</code><td><p>Reasoning only<td><p>This model uses adaptive
thinking for every request, and reasoning cannot be disabled. Query it through Unity Gateway.<td><p>Use
<code>reasoning_effort</code> with the Chat Completions API, or <code>output_config.effort</code> with the
Anthropic Messages API, to control reasoning depth. Setting <code>thinking.type</code> to
<code>between_tools</code> returns an HTTP 400 error.
<tbody><tr><td><p><code>databricks-claude-sonnet-4-6</code>, <code>databricks-claude-sonnet-4-5</code><td><p>Hybrid
reasoning<td><p>These models support both fast, instant replies and deeper reasoning when needed.<td><p>Include
the following parameters to use hybrid reasoning: <code>thinking</code> <code>budget_tokens</code>: controls how
many tokens the model can use for internal thought. <code>budget_tokens</code> is deprecated for
<code>databricks-claude-sonnet-4-6</code>. For these models, Databricks recommends adaptive thinking: set
<code>thinking.type</code> to <code>adaptive</code> and use <code>output_config.effort</code> to control reasoning depth.
<tbody><tr><td><p><code>databricks-claude-haiku-5-5</code><td><p>Hybrid reasoning<td><p>This model supports
adaptive thinking for deeper reasoning, and thinking can be disabled for faster responses.<td><p>Use the
following parameters with the Anthropic Messages API:<ul><li><code>thinking</code>: Set <code>type</code> to
<code>adaptive</code> to use reasoning or <code>disabled</code> to disable it.</ul>
<tbody><tr><td><p><code>databricks-gpt-6-sol</code> and <code>databricks-gpt-6-luna</code><td><p>Reasoning
only<td><p>These models use internal reasoning in their responses by default.<td><p>Use the
<code>reasoning_effort</code> parameter to control reasoning depth.
</table>"""
EXTENDED_THINKING_MARKDOWN = """# Extended thinking

* **Tool use:** With extended thinking, forced tool calls return an error, and thinking between tool calls needs a beta.
"""


def _public_fetcher(requests: list[tuple[str, dict[str, str]]]):
    import json

    responses = {
        "supported-models": """<h1>Supported models</h1>
            <h2 id="meta-llama-4-maverick">Meta Llama 4 Maverick</h2>
            <p>Endpoint name: databricks-llama-4-maverick</p>""",
        "query-openai-responses": """
            <h2 id="databricks-hosted-foundation-models">Models</h2><p><code>databricks-gpt-5-5</code></p>
            <h2 id="supported-input-types">Inputs</h2><p>Text</p><h2 id="limitations">Limits</h2>""",
        "web-search": '<h2 id="supported-models">Models</h2><p><code>system.ai.gpt-5-5</code></p>',
        "foundation-model-apis/limits": RATE_LIMITS_HTML,
        "retired-models-policy": """<table><tr><th>Partner model<th>Retirement date<th>Replacement
            <tr><td>GPT-5<td>Pay-per-token: July 16, 2026<td>GPT-5.5</table>""",
        "tokens-per-second": json.dumps(
            {
                "generated_at": "2026-12-01T00:00:00Z",
                "max_tokens": 512,
                "results": [
                    {"model": "openai/gpt-5.5", "ok": True, "tokens_per_second": 100, "ttft_millis": 250, "successful_runs": 1}
                ],
            }
        ),
        "api.github.com": json.dumps(
            [{"name": "table_2026_12_01.csv"}, {"name": "categories_2026_12_01.json"}]
        ),
        "categories_2026_12_01.json": '{"Coding": ["code"]}',
        "table_2026_12_01.csv": "model,code\ngpt-5.5,80\n",
        "page-data.json": "{}",
        "cards.json": "{}",
        "query-reason-models": REASONING_HTML,
        "extended-thinking": EXTENDED_THINKING_MARKDOWN,
    }

    def fetch(url: str, headers) -> bytes:
        requests.append((url, dict(headers)))
        return next(value for key, value in responses.items() if key in url).encode()

    return fetch


def test_public_generation_needs_no_databricks_workspace(monkeypatch) -> None:
    from urllib.parse import urlsplit

    from dbx_model_catalog_sync import DatabricksSyncClient, LiveBenchSyncClient

    for name in list(__import__("os").environ):
        if name.startswith("DATABRICKS_"):
            monkeypatch.delenv(name)
    monkeypatch.delenv("GITHUB_TOKEN", raising=False)
    monkeypatch.delenv("GH_TOKEN", raising=False)
    requests: list[tuple[str, dict[str, str]]] = []
    options = SyncClientOptions(cache_enabled=False)
    fetcher = _public_fetcher(requests)

    databricks = DatabricksSyncClient(fetcher, options).read()
    live_bench = LiveBenchSyncClient(fetcher, options).read()

    assert databricks.output_token_limits["meta-llama-4-maverick"].output == 8192
    assert live_bench.rows[0].model == "gpt-5.5"
    hosts = {urlsplit(url).hostname for url, _ in requests}
    assert hosts <= {
        "api.github.com",
        "docs.databricks.com",
        "learn.microsoft.com",
        "raw.githubusercontent.com",
        "www.databricks.com",
        "platform.claude.com",
    }
    assert not any("serving-endpoints" in url for url, _ in requests)
    assert not any("authorization" in headers for _, headers in requests)


def test_refresh_workflow_authenticates_github_without_databricks_credentials() -> None:
    from pathlib import Path

    workflow = (
        Path(__file__).resolve().parents[4] / ".github" / "workflows" / "refresh-catalog.yml"
    ).read_text(encoding="utf-8")

    assert "contents: write" in workflow
    assert "GITHUB_TOKEN: ${{ github.token }}" in workflow
    assert re.search(r"DATABRICKS_\w+|serving-endpoints", workflow, re.I) is None


def test_readme_limit_example_matches_schema_v16_shape() -> None:
    import json
    from pathlib import Path

    from dbx_model_catalog.models import Limits, SourceLink

    readme = (Path(__file__).resolve().parents[4] / "README.md").read_text(encoding="utf-8")
    section = re.split(r"^#+ Source precedence and token limits$", readme, maxsplit=1, flags=re.M)[1]
    example = json.loads(re.search(r"```json\n(.*?)```", section, re.S).group(1))

    for record in example.values():
        limits = Limits.model_validate(record["limits"])
        for key, links in record["sources"].items():
            assert key == "limits" or getattr(limits, key.removeprefix("limits.")) is not None
            [SourceLink.model_validate(link) for link in links]


def test_python_utilities() -> None:
    assert normalize_model_identity("system.ai.GPT5Mini") == "gpt-5-mini"
    assert parse_flexible_date("2023-05").isoformat() == "2023-05-01T00:00:00+00:00"
    assert stringify_json({"count": 30801, "nested": [9007199254740993]}) == '{"count":30801,"nested":[9007199254740993]}'


def test_forced_tool_choice_probe_requests_force_one_tool() -> None:
    from dbx_model_catalog_sync.probes import PROBE_API_TYPES, PROBE_MAX_OUTPUT_TOKENS, PROBE_PROMPT, probe_request

    assert PROBE_API_TYPES == ("mlflow/v1/responses", "codex/v1/responses", "openai/v1/responses")
    forced = probe_request("system.ai.m", "forced")
    assert forced["tool_choice"] == "required" and forced["max_output_tokens"] == PROBE_MAX_OUTPUT_TOKENS
    assert forced["input"] == PROBE_PROMPT
    assert probe_request("system.ai.m", "named")["tool_choice"] == {"type": "function", "name": "get_weather"}


def test_forced_tool_choice_probe_classification() -> None:
    from dbx_model_catalog_sync.probes import classify_probe, combine_probes

    rejected = '{"error_code":"BAD_REQUEST","message":"tool_choice: type \\"tool\\" and \\"any\\" are not supported for this model."}'
    assert classify_probe(400, rejected) == "rejected"
    assert classify_probe(400, '{"message": "max_tokens is too large"}') is None
    assert classify_probe(429, "rate limited") is None
    assert classify_probe(500, "tool_choice failed") is None
    assert classify_probe(200, {"output": [{"type": "function_call", "name": "get_weather"}]}) == "supported"
    assert classify_probe(200, {"output": [{"type": "function_call", "name": "other"}]}) == "ignored"
    assert classify_probe(200, {"output": [{"type": "message"}], "status": "incomplete"}) == "ignored"
    assert classify_probe(200, "not json") is None
    assert combine_probes(["supported", "supported"]) == "supported"
    assert combine_probes(["supported", "ignored"]) == "ignored"
    assert combine_probes(["ignored", "rejected"]) == "rejected"
    assert combine_probes(["supported", None]) is None


def test_forced_tool_choice_probe_service_probes_only_listed_responses_apis() -> None:
    from dbx_model_catalog_sync.probes import probe_service

    calls: list[str] = []

    def post(path: str, payload) -> tuple[int, object]:
        calls.append(path)
        if path.endswith("codex/v1/responses"):
            return 400, "tool_choice is not supported for this model"
        return 200, {"output": [{"type": "function_call", "name": "get_weather"}]}

    apis = ["anthropic/v1/messages", "mlflow/v1/chat/completions", "mlflow/v1/responses", "codex/v1/responses"]
    assert probe_service("system.ai.m", apis, post) == {
        "mlflow/v1/responses": {"result": "supported", "forced": "supported", "named": "supported"},
        "codex/v1/responses": {"result": "rejected", "forced": "rejected", "named": "rejected"},
    }
    assert sorted(set(calls)) == ["/ai-gateway/codex/v1/responses", "/ai-gateway/mlflow/v1/responses"]


def test_forced_tool_choice_probes_fill_only_undocumented_responses_values() -> None:
    from dbx_model_catalog_sync.capabilities import apply_forced_tool_choice_probes

    def record(service: str, forced: bool | None = None) -> dict:
        capabilities = {"responses": False, "apply_patch": False, "web_search": False}
        if forced is not None:
            capabilities["forced_tool_choice"] = forced
        return {
            "capabilities": capabilities,
            "availability": {"aws": {"status": "active", "serving_modes": ["pay_per_token"], "service_name": service}},
            "sources": {"capabilities.forced_tool_choice": [{"label": "Docs", "url": "https://docs.example.com"}]} if forced is not None else {},
        }

    models = {
        "system.ai.mixed": record("system.ai.mixed"),
        "databricks-legacy": record("system.ai.all-supported"),
        "system.ai.documented": record("system.ai.documented", forced=False),
        "system.ai.accepts": record("system.ai.accepts", forced=True),
        "system.ai.chat-only": record("system.ai.chat-only"),
    }
    probes = {
        "probed_at": "2026-12-30T00:00:00Z",
        "cloud": "aws",
        "models": {
            "system.ai.mixed": {
                "mlflow/v1/responses": {"result": "supported", "forced": "supported", "named": "supported"},
                "codex/v1/responses": {"result": "ignored", "forced": "ignored", "named": "supported"},
                "mlflow/v1/chat/completions": {"result": "rejected"},
            },
            "system.ai.all-supported": {"openai/v1/responses": {"result": "supported"}},
            "system.ai.documented": {"mlflow/v1/responses": {"result": "supported"}},
            "system.ai.accepts": {"mlflow/v1/responses": {"result": "ignored"}},
            "system.ai.chat-only": {"anthropic/v1/messages": {"result": "rejected"}},
        },
    }
    apply_forced_tool_choice_probes(models, probes)
    mixed = models["system.ai.mixed"]
    # Only Responses API types are published; other committed APIs are ignored.
    assert mixed["capabilities"]["forced_tool_choice_by_api"] == {
        "codex/v1/responses": "ignored", "mlflow/v1/responses": "supported",
    }
    assert mixed["capabilities"]["forced_tool_choice"] is False
    assert [source["label"] for source in mixed["sources"]["capabilities.forced_tool_choice"]] == [
        "Unity Gateway forced tool choice probe (2026-12-30, aws)",
    ]
    assert models["databricks-legacy"]["capabilities"]["forced_tool_choice"] is True
    # A documented true only means the parameter is accepted; the probe replaces it and its sources.
    accepts = models["system.ai.accepts"]
    assert accepts["capabilities"]["forced_tool_choice"] is False
    assert [source["label"] for source in accepts["sources"]["capabilities.forced_tool_choice"]] == [
        "Unity Gateway forced tool choice probe (2026-12-30, aws)",
    ]
    # A documented false is settled and wins over the probe.
    documented = models["system.ai.documented"]
    assert "forced_tool_choice_by_api" not in documented["capabilities"]
    assert documented["capabilities"]["forced_tool_choice"] is False
    assert [source["label"] for source in documented["sources"]["capabilities.forced_tool_choice"]] == ["Docs"]
    # Without a Responses result, the fields stay absent.
    chat_only = models["system.ai.chat-only"]["capabilities"]
    assert "forced_tool_choice" not in chat_only and "forced_tool_choice_by_api" not in chat_only


def test_forced_tool_choice_probe_api_types_include_responses_for_chat_services() -> None:
    from dbx_model_catalog_sync.probes import service_probe_api_types

    # Some chat services serve mlflow/v1/responses without listing it.
    assert service_probe_api_types(["mlflow/v1/chat/completions"]) == ["mlflow/v1/responses"]
    assert service_probe_api_types(["mlflow/v1/chat/completions", "openai/v1/responses"]) == [
        "mlflow/v1/responses", "openai/v1/responses",
    ]
    assert service_probe_api_types(["codex/v1/responses", "mlflow/v1/responses", "anthropic/v1/messages"]) == [
        "mlflow/v1/responses", "codex/v1/responses",
    ]
    assert service_probe_api_types(["mlflow/v1/embeddings"]) == []
    assert service_probe_api_types(["typesafe/v1/systemone"]) == []


def test_catalog_cache_key_follows_probe_file(tmp_path: Path) -> None:
    from dbx_model_catalog_sync.catalog import _probes_digest

    path = tmp_path / "probes.json"
    assert _probes_digest(path) == "none"
    path.write_text('{"models": {}}', encoding="utf-8")
    first = _probes_digest(path)
    path.write_text('{"models": {"system.ai.m": {}}}', encoding="utf-8")
    assert _probes_digest(path) != first


def test_responses_model_services_follows_pages_with_the_overlay_rules() -> None:
    from dbx_model_catalog_sync.probes import responses_model_services

    pages = iter([
        {
            "model_services": [{
                "name": "model-services/system.ai.b",
                "supported_api_types": ["openai/v1/responses"],
            }],
            "next_page_token": "a b",
        },
        {"model_services": [{
            "name": "model-services/system.ai.a",
            "supported_api_types": ["mlflow/v1/chat/completions"],
        }]},
    ])
    paths: list[str] = []

    def get(path: str) -> object:
        paths.append(path)
        return next(pages)

    assert responses_model_services(get) == [
        ("system.ai.a", ["mlflow/v1/responses"]),
        ("system.ai.b", ["mlflow/v1/responses", "openai/v1/responses"]),
    ]
    listing = "/api/2.1/unity-catalog/model-services?parent=schemas/system.ai&view=FULL"
    assert paths == [listing, f"{listing}&page_token=a+b"]


def test_forced_tool_choice_probe_cache_is_fresh_for_seven_days() -> None:
    from datetime import UTC, datetime, timedelta

    from dbx_model_catalog_sync.probes import PROBE_CACHE_TTL, probes_are_fresh

    now = datetime(2027, 1, 8, tzinfo=UTC)
    assert timedelta(days=7) == PROBE_CACHE_TTL
    assert probes_are_fresh({"probed_at": "2027-01-02T00:00:00Z"}, now)
    assert not probes_are_fresh({"probed_at": "2027-01-01T00:00:00Z"}, now)
    assert not probes_are_fresh({}, now)
    assert not probes_are_fresh({"probed_at": "not a date"}, now)


def test_forced_tool_choice_probe_merge_keeps_previous_result_on_failure() -> None:
    from dbx_model_catalog_sync.probes import merge_probes

    ok = {"mlflow/v1/responses": {"result": "supported"}}
    old = {"mlflow/v1/responses": {"result": "ignored"}}
    previous = {"system.ai.failed": old, "system.ai.refreshed": old, "system.ai.documented-now": old}
    results = {"system.ai.failed": {}, "system.ai.refreshed": ok, "system.ai.new": ok, "system.ai.never": {}}
    assert merge_probes(previous, results) == {
        "system.ai.failed": old, "system.ai.new": ok, "system.ai.refreshed": ok,
    }
    # --only keeps the services it did not probe.
    assert merge_probes(previous, {"system.ai.refreshed": ok}, keep=["system.ai.failed", "system.ai.documented-now"]) == {
        "system.ai.documented-now": old, "system.ai.failed": old, "system.ai.refreshed": ok,
    }


def test_forced_tool_choice_probe_retries_wait_for_retry_after() -> None:
    from dbx_model_catalog_sync.probes import with_retries

    waits: list[float] = []
    replies = iter([(429, "slow down", 90.0), (503, "unavailable", None), (0, None, None), (200, {"output": []}, None)])
    assert with_retries(lambda: next(replies), delays=(15.0, 30.0, 60.0), sleep=waits.append) == (200, {"output": []})
    assert waits == [90.0, 30.0, 60.0]
    waits.clear()
    assert with_retries(lambda: (429, "slow down", None), delays=(15.0, 30.0), sleep=waits.append) == (429, "slow down")
    assert waits == [15.0, 30.0]
    assert with_retries(lambda: (400, "tool_choice rejected", None), delays=(15.0,), sleep=waits.append) == (400, "tool_choice rejected")
    assert waits == [15.0, 30.0]


def test_forced_tool_choice_probe_samples_require_every_call() -> None:
    from dbx_model_catalog_sync.probes import sample_probe

    call = {"output": [{"type": "function_call", "name": "get_weather"}]}
    text = {"output": [{"type": "message"}], "status": "incomplete"}
    replies = iter([(200, call), (200, text), (200, call)])
    assert sample_probe("mlflow/v1/responses", "m", "forced", lambda path, body: next(replies), 3) == "ignored"
    assert next(replies) == (200, call)  # stopped after the first ignored sample
    assert sample_probe("mlflow/v1/responses", "m", "forced", lambda path, body: (200, call), 3) == "supported"
    rejected = iter([(400, "tool_choice not supported")])
    assert sample_probe("codex/v1/responses", "m", "forced", lambda path, body: next(rejected), 3) == "rejected"

