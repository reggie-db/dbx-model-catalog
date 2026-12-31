from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path
from urllib.error import HTTPError

import pytest

from dbx_model_catalog.models import ModelCatalog, SelectionMetadata
from dbx_model_catalog_sync.clients import SyncClientOptions
from dbx_model_catalog_sync.openrouter import (
    OPENROUTER_MODELS_URL,
    OpenRouterData,
    OpenRouterSyncClient,
    enrich_openrouter,
)
from dbx_model_catalog.tiers import classify_tiers


FIXTURE = Path(__file__).resolve().parents[4] / "fixtures" / "workspace-overlay" / "public-catalog.json"
NOW = datetime(2026, 12, 14, 12, tzinfo=UTC)
PROVIDERS = {"openai": "OpenAI", "anthropic": "Anthropic", "google": "Google"}


def catalog(identity: str = "databricks-gpt-6-2-sol", *, publisher: str = "OpenAI", aliases=()) -> ModelCatalog:
    payload = json.loads(FIXTURE.read_text())
    source = next(iter(payload["models"].values()))
    source.update({
        "name": identity, "publisher": publisher, "aliases": list(aliases), "status": "active",
        "rankings": [], "benchmarks": [], "price": {}, "average_price": {},
        "availability": {"aws": {"status": "active", "serving_modes": ["pay_per_token"], "endpoint_name": "databricks-test"}},
        "sources": {"availability": [{"label": "Databricks", "url": "https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models"}]},
    })
    return ModelCatalog.model_validate({"schema_version": 18, "updated_at": NOW, "models": {identity: source}})


def row(identity: str, intelligence=50, **changes):
    return {"id": identity, "benchmarks": {"artificial_analysis": {"intelligence_index": intelligence}}, **changes}


def test_openrouter_only_models_cannot_enter_or_change_databricks_tiers() -> None:
    baseline = catalog()
    enrich_openrouter(baseline, OpenRouterData(models=[row("openai/gpt-6.2-sol")]), PROVIDERS)
    classify_tiers(baseline, SelectionMetadata())
    augmented = catalog()
    enrich_openrouter(augmented, OpenRouterData(models=[
        row("openai/gpt-6.2-sol"), row("openai/gpt-99-astra", 9999),
        row("anthropic/gpt-6.2-sol", 9999),
    ]), PROVIDERS)
    classify_tiers(augmented, SelectionMetadata())

    assert set(augmented.models) == set(baseline.models)
    assert augmented.selection.thresholds == baseline.selection.thresholds
    assert augmented.models["databricks-gpt-6-2-sol"].tiers == baseline.models["databricks-gpt-6-2-sol"].tiers


@pytest.mark.parametrize("identity", [
    "openai/gpt-6.1-sol", "openai/gpt-6.2-astra", "openai/gpt-6.2-sol-20261201",
    "openai/gpt-6.2-sol:free", "~openai/gpt-6.2-sol", "anthropic/gpt-6.2-sol",
])
def test_joins_do_not_cross_publishers_versions_snapshots_or_variants(identity) -> None:
    value = catalog()
    enrich_openrouter(value, OpenRouterData(models=[row(identity)]), PROVIDERS)
    assert not next(iter(value.models.values())).evidence


def test_documented_snapshot_alias_can_match_its_exact_public_snapshot() -> None:
    identity = "databricks-gpt-6-2-sol-20261201"
    value = catalog(identity, aliases=["openai/gpt-6.2-sol-20261201"])
    enrich_openrouter(value, OpenRouterData(models=[
        row("openai/gpt-6.2-sol", 10), row("openai/gpt-6.2-sol-20261201", 60),
    ]), PROVIDERS)
    observations = value.models[identity].evidence
    assert len(observations) == 1
    assert observations[0].score == 60
    assert observations[0].source_model == "openai/gpt-6.2-sol-20261201"


def test_ambiguous_normalized_public_identities_are_not_joined() -> None:
    value = catalog()
    enrich_openrouter(value, OpenRouterData(models=[
        row("openai/gpt-6.2-sol", 50), row("openai/gpt-6-2-sol", 60),
    ]), PROVIDERS)
    assert not next(iter(value.models.values())).evidence


def test_exact_provider_alias_resolves_an_ambiguous_normalized_identity() -> None:
    value = catalog(aliases=["openai/gpt-6.2-sol"])
    enrich_openrouter(value, OpenRouterData(models=[
        row("openai/gpt-6.2-sol", 50), row("openai/gpt-6-2-sol", 60),
    ]), PROVIDERS)
    assert next(iter(value.models.values())).evidence[0].score == 50


def test_enrichment_preserves_databricks_prices_capabilities_and_availability() -> None:
    value = catalog()
    before = value.models["databricks-gpt-6-2-sol"].model_dump(exclude={"evidence"})
    enrich_openrouter(value, OpenRouterData(models=[row(
        "openai/gpt-6.2-sol", pricing={"prompt": "0.0000001", "completion": "0.0000001"},
        context_length=9999999, supported_parameters=["reasoning"],
    )]), PROVIDERS)
    assert value.models["databricks-gpt-6-2-sol"].model_dump(exclude={"evidence"}) == before


def test_missing_key_only_fetches_public_metadata_and_records_disabled_source(monkeypatch, tmp_path) -> None:
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    calls = []

    def fetch(url, headers):
        calls.append((url, headers))
        return json.dumps({"data": [row("openai/gpt-6.2-sol")]}).encode()

    client = OpenRouterSyncClient(fetch, SyncClientOptions(cache_directory=tmp_path))
    first = client.read()
    second = client.read()
    assert [url for url, _ in calls] == [OPENROUTER_MODELS_URL]
    assert all("Authorization" not in headers for _, headers in calls)
    assert first.models == second.models
    assert first.sources[0].fetched_at == second.sources[0].fetched_at
    assert {entry.source: entry.status for entry in first.sources} == {
        "openrouter-models": "current", "openrouter-data": "disabled",
    }


def test_authenticated_source_failures_keep_public_evidence_and_never_publish_key(monkeypatch, tmp_path) -> None:
    secret = "test-key-that-must-not-be-published"
    monkeypatch.setenv("OPENROUTER_API_KEY", secret)
    calls = []

    def fetch(url, headers):
        calls.append((url, headers))
        if url == OPENROUTER_MODELS_URL:
            return json.dumps({"data": [row("openai/gpt-6.2-sol")]}).encode()
        assert headers["Authorization"] == f"Bearer {secret}"
        raise HTTPError(url, 401, f"Unauthorized: {secret}", {}, None)

    data = OpenRouterSyncClient(fetch, SyncClientOptions(cache_directory=tmp_path)).read()
    assert data.models
    assert data.benchmarks == [] and data.usage == []
    assert {entry.source: entry.status for entry in data.sources} == {
        "openrouter-models": "current", "openrouter-benchmarks": "unavailable", "openrouter-usage": "unavailable",
    }
    assert len(calls) == 3
    assert secret not in data.model_dump_json()
    assert secret not in "".join(path.read_text() for path in tmp_path.glob("*.json"))


@pytest.mark.parametrize("response", [
    {"data": "not-an-array"}, {"data": [None]}, {"data": [], "links": {"next": "next-page"}},
])
def test_invalid_or_incomplete_sources_are_explicitly_unavailable(response, monkeypatch) -> None:
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    data = OpenRouterSyncClient(
        lambda *_: json.dumps(response).encode(), SyncClientOptions(cache_enabled=False),
    ).read()
    assert not data.models
    assert data.sources[0].status == "unavailable"


def test_authenticated_benchmark_and_usage_rows_keep_dates_and_source_identity() -> None:
    value = catalog(aliases=["openai/gpt-6.2-sol"])
    data = OpenRouterData(
        models=[row("openai/gpt-6.2-sol")],
        benchmarks=[{
            "source": "openrouter", "model_permaslug": "openai/gpt-6.2-sol", "benchmark_type": "gpqa_diamond",
            "accuracy": 0.9, "last_run_timestamp": "2026-12-12T10:00:00Z", "total_tasks": 198,
        }],
        usage=[
            {"model_permaslug": "openai/gpt-6.2-sol", "date": "2026-12-13", "total_tokens": "12345"},
            {"model_permaslug": "other", "date": "2026-12-13", "total_tokens": "999999"},
        ],
    )
    enrich_openrouter(value, data, PROVIDERS)
    observations = value.models["databricks-gpt-6-2-sol"].evidence
    benchmark = next(item for item in observations if item.dataset == "openrouter-benchmarks")
    usage = next(item for item in observations if item.dataset == "openrouter-usage-daily")
    assert benchmark.published_at.isoformat() == "2026-12-12"
    assert benchmark.score == 0.9
    assert usage.score == 12345
    assert usage.period_start == usage.period_end == usage.published_at
    assert usage.source_model == "openai/gpt-6.2-sol"
    assert all(source.url.startswith("https://") for source in benchmark.sources)


@pytest.mark.parametrize("malformed", [
    row("openai/invalid", canonical_slug=None),
    row("openai/invalid", canonical_slug={"unexpected": "object"}),
    {"id": "openai/invalid", "benchmarks": "unexpected"},
    {"id": "openai/invalid", "benchmarks": {"artificial_analysis": [1]}},
    {"id": "openai/invalid", "benchmarks": {"design_arena": [None]}},
])
def test_malformed_public_rows_do_not_abort_valid_enrichment(malformed) -> None:
    value = catalog()
    enrich_openrouter(value, OpenRouterData(models=[malformed, row("openai/gpt-6.2-sol", 50)]), PROVIDERS)
    assert next(iter(value.models.values())).evidence[0].score == 50


@pytest.mark.parametrize("benchmarks", [
    "unexpected", {"artificial_analysis": [1]}, {"design_arena": [None]},
    {"design_arena": {"unexpected": "object"}},
])
def test_malformed_benchmark_metadata_on_a_matched_model_is_ignored(benchmarks) -> None:
    value = catalog()
    enrich_openrouter(value, OpenRouterData(models=[{
        "id": "openai/gpt-6.2-sol", "benchmarks": benchmarks,
    }]), PROVIDERS)
    assert not next(iter(value.models.values())).evidence


def test_authenticated_source_metadata_and_attribution_are_preserved(monkeypatch) -> None:
    monkeypatch.setenv("OPENROUTER_API_KEY", "test-key")
    meta = {
        "as_of": "2026-12-13T23:00:00Z", "citation": "Dataset citation",
        "source": "artificial-analysis", "source_url": "https://artificialanalysis.ai/",
        "task_type": "reasoning", "version": "2026-12-13",
    }
    data = OpenRouterSyncClient(
        lambda *_: json.dumps({"data": [], "meta": meta}).encode(),
        SyncClientOptions(cache_enabled=False),
    ).read()
    for source in data.sources:
        assert source.metadata == meta
        assert source.citation == meta["citation"]
    assert all(source.license == "CC BY 4.0" for source in data.sources if source.source != "openrouter-models")


def test_different_evaluation_snapshots_do_not_share_a_base_identity() -> None:
    from dbx_model_catalog_sync.matching import _evaluation_identities

    older = _evaluation_identities("gpt-6.2-sol-20261001-high")
    newer = _evaluation_identities("gpt-6.2-sol-20261201-high")
    assert older.isdisjoint(newer)
    assert "gpt-6-2-sol-20261001" in older
    assert "gpt-6-2-sol-20261201" in newer


def test_models_dev_match_rejects_a_conflicting_publisher_even_with_exact_model_name() -> None:
    from dbx_model_catalog_sync.models_dev import _best_models_dev_match
    from dbx_model_catalog_sync.models import DatabricksSupportedModel, ModelsDevProvider

    documented = DatabricksSupportedModel(
        section_id="gpt-test", name="OpenAI GPT Test", publisher="OpenAI", endpoint_name="databricks-gpt-test",
    )
    provider = ModelsDevProvider.model_validate({
        "id": "anthropic", "env": [], "npm": "@ai-sdk/anthropic", "name": "Anthropic",
        "doc": "https://example.com/anthropic", "models": {"gpt-test": {
            "id": "gpt-test", "name": "GPT Test", "description": "Different publisher",
            "attachment": False, "reasoning": False, "tool_call": False,
            "release_date": "2026-01-01", "last_updated": "2026-01-01",
            "modalities": {"input": ["text"], "output": ["text"]},
            "open_weights": False, "limit": {"context": 100000, "output": 1000},
        }},
    })
    assert _best_models_dev_match(documented, [(provider, provider.models["gpt-test"])]) is None


def test_models_dev_shared_display_name_cannot_override_documented_snapshot() -> None:
    from dbx_model_catalog_sync.models_dev import _best_models_dev_match
    from dbx_model_catalog_sync.models import DatabricksSupportedModel, ModelsDevProvider

    documented = DatabricksSupportedModel(
        section_id="gpt-test", name="OpenAI GPT Test", publisher="OpenAI", endpoint_name="databricks-gpt-test-20261201",
    )
    common = {
        "name": "OpenAI GPT Test", "description": "Same model family, distinct snapshot",
        "attachment": False, "reasoning": False, "tool_call": False,
        "release_date": "2026-01-01", "last_updated": "2026-01-01",
        "modalities": {"input": ["text"], "output": ["text"]},
        "open_weights": False, "limit": {"context": 100000, "output": 1000},
    }
    provider = ModelsDevProvider.model_validate({
        "id": "openai", "env": [], "npm": "@ai-sdk/openai", "name": "OpenAI", "doc": "https://example.com/openai",
        "models": {identity: {**common, "id": identity} for identity in ("gpt-test-20261001", "gpt-test-20261201")},
    })
    matched = _best_models_dev_match(documented, [(provider, item) for item in provider.models.values()])
    assert matched is not None
    assert matched[1].id == "gpt-test-20261201"
