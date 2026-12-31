from __future__ import annotations

from collections.abc import Mapping

import hashlib
import re
from dataclasses import dataclass, fields
from datetime import UTC, date, datetime
from functools import lru_cache
from pathlib import Path
from typing import Any
from urllib.parse import quote

from diskcache import Cache

from dbx_model_catalog.models import (
    MODEL_CATALOG_SCHEMA_VERSION,
    EffortEnum,
    ModelCatalog,
    SelectionMetadata,
)
from dbx_model_catalog.identity import normalize_model_identity
from .openrouter import OpenRouterData, OpenRouterSyncClient, enrich_openrouter
from dbx_model_catalog.tiers import add_existing_evidence, classify_tiers
from .probes import (
    FORCED_TOOL_CHOICE_PROBES_PATH,
    FORCED_TOOL_CHOICE_PROBES_URL,
    PROBE_API_TYPES,
    load_forced_tool_choice_probes,
)
from .clients import (
    DATABRICKS_RATE_LIMITS_URL,
    DATABRICKS_RESPONSES_URL,
    DATABRICKS_RETIRED_MODELS_URL,
    DATABRICKS_WEB_SEARCH_URL,
    DatabricksSyncClient,
    LMArenaSyncClient,
    LiveBenchSyncClient,
    ModelParamsSyncClient,
    ModelsDevSyncClient,
    SyncClient,
    SyncClientOptions,
    sync_client_cache_path,
)
from .models import (
    DatabricksCatalogData,
    DatabricksSupportedModel,
    LMArenaCatalogData,
    LMArenaRow,
    LiveBenchCatalogData,
    LiveBenchRow,
    ModelParamsData,
    ModelsDevData,
    ModelsDevModel,
    ModelsDevProvider,
    SyncResult,
)

LM_ARENA_LEADERBOARD_URL = "https://arena.ai/leaderboard"
MODEL_LATENCY_BENCHMARK_SOURCE_URL = "https://github.com/vicaroai/tokens-per-second"
REASONING_EFFORTS = {effort.value for effort in EffortEnum}

EVALUATION_SUFFIXES = {
    "auto",
    "default",
    "effort",
    "high",
    "low",
    "max",
    "medium",
    "minimal",
    "none",
    "preview",
    "thinking",
    "xhigh",
}

LIVE_BENCH_USE_CASES = {
    "Agentic Coding": ("coding", "agentic workflows"),
    "Coding": ("coding",),
    "Data Analysis": ("data analysis",),
    "IF": ("instruction following",),
    "Language": ("language understanding",),
    "Mathematics": ("mathematics",),
    "Reasoning": ("reasoning",),
}

LM_ARENA_USE_CASES = {
    "agent": ("agentic workflows", "tool use"),
    "document": ("document analysis",),
    "image_edit": ("image editing",),
    "image_to_video": ("image generation", "video generation"),
    "search": ("search",),
    "text": ("chat",),
    "text_to_image": ("image generation",),
    "text_to_video": ("video generation",),
    "video_edit": ("video editing",),
}

PUBLISHER_NAME_PREFIXES = (
    ("amazon ", "Amazon"),
    ("openai ", "OpenAI"),
    ("anthropic ", "Anthropic"),
    ("google ", "Google"),
    ("meta ", "Meta"),
    ("alibaba cloud ", "Alibaba Cloud"),
    ("xai ", "xAI"),
    ("zhipu ai ", "Zhipu AI"),
    ("moonshot ai ", "Moonshot AI"),
    ("deepseek ", "DeepSeek"),
    ("typesafe ai ", "TypeSafe AI"),
    ("openjev ", "OpenJev"),
    ("gte ", "Alibaba Cloud"),
    ("bge ", "BAAI"),
)

PUBLISHER_NAMESPACES = {
    "amazon": "Amazon",
    "alibaba": "Alibaba Cloud",
    "anthropic": "Anthropic",
    "deepseek": "DeepSeek",
    "deepseek-ai": "DeepSeek",
    "google": "Google",
    "meta": "Meta",
    "meta-llama": "Meta",
    "moonshotai": "Moonshot AI",
    "openai": "OpenAI",
    "qwen": "Alibaba Cloud",
    "xai": "xAI",
    "x-ai": "xAI",
    "z-ai": "Zhipu AI",
    "zhipuai": "Zhipu AI",
}


LIMIT_MEMBERS = ("context", "input", "output")


@dataclass(frozen=True)
class CatalogSyncSources:
    models_dev: SyncResult[ModelsDevData]
    model_params: SyncResult[ModelParamsData]
    lm_arena: SyncResult[LMArenaCatalogData]
    live_bench: SyncResult[LiveBenchCatalogData]
    databricks: SyncResult[DatabricksCatalogData]
    openrouter: OpenRouterData | None = None


@dataclass(frozen=True)
class ModelsDevMatchIndex:
    records: list[tuple[ModelsDevProvider, ModelsDevModel]]
    exact: dict[str, list[tuple[ModelsDevProvider, ModelsDevModel]]]


class CatalogSync:
    def __init__(
        self,
        *,
        models_dev: ModelsDevSyncClient | None = None,
        model_params: ModelParamsSyncClient | None = None,
        lm_arena: LMArenaSyncClient | None = None,
        live_bench: LiveBenchSyncClient | None = None,
        databricks: DatabricksSyncClient | None = None,
        openrouter: OpenRouterSyncClient | None = None,
        options: SyncClientOptions | None = None,
    ) -> None:
        self.options = options or SyncClientOptions()
        self.models_dev = models_dev or ModelsDevSyncClient()
        self.model_params = model_params or ModelParamsSyncClient()
        self.lm_arena = lm_arena or LMArenaSyncClient()
        self.live_bench = live_bench or LiveBenchSyncClient()
        self.databricks = databricks or DatabricksSyncClient()
        self.openrouter = openrouter or OpenRouterSyncClient(options=self.options)

    def read(self) -> ModelCatalog:
        return self.sync()

    def sync_sources(self, *, refresh: bool = False) -> CatalogSyncSources:
        if refresh:
            for client in (
                self.models_dev,
                self.model_params,
                self.lm_arena,
                self.live_bench,
                self.databricks,
                self.openrouter,
            ):
                _clear_source_cache(client)
        now = datetime.now(UTC)
        return CatalogSyncSources(
            models_dev=SyncResult(source="models.dev", fetchedAt=now, data=self.models_dev.read()),
            model_params=SyncResult(source="modelparams.dev", fetchedAt=now, data=self.model_params.read()),
            lm_arena=SyncResult(source="lm-arena", fetchedAt=now, data=self.lm_arena.read()),
            live_bench=SyncResult(source="livebench", fetchedAt=now, data=self.live_bench.read()),
            databricks=SyncResult(source="databricks", fetchedAt=now, data=self.databricks.read()),
            openrouter=self.openrouter.read(),
        )

    def sync(self, *, refresh: bool = False) -> ModelCatalog:
        if not self.options.cache_enabled:
            return build_model_catalog(self.sync_sources(refresh=refresh))

        with Cache(_catalog_cache_directory(self.options)) as cache:
            load_catalog = cache.memoize(
                # The committed probe file is an input too, so a refreshed file rebuilds the catalog.
                name=f"dbx-model-catalog.schema-{MODEL_CATALOG_SCHEMA_VERSION}.probes-{_probes_digest()}",
                expire=self.options.cache_ttl,
                tag="normalized-catalog",
            )(
                lambda: build_model_catalog(
                    self.sync_sources(refresh=refresh)
                ).model_dump(mode="json", by_alias=True)
            )
            if refresh:
                cache.evict("normalized-catalog", retry=True)
            return ModelCatalog.model_validate(load_catalog())


def serialize_sources(sources: CatalogSyncSources) -> dict[str, Any]:
    return {
        _camel_case(field.name): getattr(sources, field.name).model_dump(
            mode="json", by_alias=True
        )
        for field in fields(sources)
        if getattr(sources, field.name) is not None
    }


def _camel_case(value: str) -> str:
    first, *remaining = value.split("_")
    return first + "".join(part.title() for part in remaining)


def _probes_digest(path: Path = FORCED_TOOL_CHOICE_PROBES_PATH) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()[:16] if path.is_file() else "none"


def _catalog_cache_directory(options: SyncClientOptions) -> Path:
    return sync_client_cache_path(
        options.cache_name or "catalog",
        options.cache_directory,
    ).with_suffix("")


def _clear_source_cache(client: object) -> None:
    if not isinstance(client, SyncClient) or not client.options.cache_enabled:
        return
    sync_client_cache_path(
        client.options.cache_name or type(client).__name__,
        client.options.cache_directory,
    ).unlink(missing_ok=True)


def apply_forced_tool_choice_probes(models: dict[str, dict[str, Any]], probes: Mapping[str, Any]) -> None:
    """Publish committed probe results as ``capabilities.forced_tool_choice_by_api``.

    A record takes the probe entry for its id or any documented service name,
    limited to the probed Responses API types. A documented ``false`` is settled
    and keeps its sources; a documented ``true`` only says the parameter is
    accepted, so a probe result replaces it. The summary ``forced_tool_choice``
    becomes false when any probed API rejects or ignores a forced call, and true
    when every probed API supports it.
    """
    entries: Mapping[str, Any] = probes.get("models") or {}
    if not entries:
        return
    probed_at = str(probes.get("probed_at") or "")[:10]
    label = "Unity Gateway forced tool choice probe" + (
        f" ({probed_at}, {probes['cloud']})" if probed_at and probes.get("cloud") else ""
    )
    source = _source_link(label, FORCED_TOOL_CHOICE_PROBES_URL)
    for model_id, model in models.items():
        capabilities = model["capabilities"]
        if capabilities.get("forced_tool_choice") is False:
            continue
        names = [model_id, *(item.get("service_name") for item in model.get("availability", {}).values())]
        entry = next((entries[name] for name in names if name and name in entries), None)
        if not entry:
            continue
        by_api = {
            api_type: result["result"]
            for api_type, result in sorted(entry.items())
            if api_type in PROBE_API_TYPES
            and isinstance(result, Mapping)
            and result.get("result") in {"supported", "rejected", "ignored"}
        }
        if not by_api:
            continue
        summary = all(value == "supported" for value in by_api.values())
        capabilities["forced_tool_choice_by_api"] = by_api
        _add_field_sources(model["sources"], ("capabilities.forced_tool_choice_by_api",), [source])
        # The probe replaces a documented true, so its sources no longer apply.
        model["sources"].pop("capabilities.forced_tool_choice", None)
        capabilities["forced_tool_choice"] = summary
        _add_field_sources(model["sources"], ("capabilities.forced_tool_choice",), [source])


def build_model_catalog(
    sources: CatalogSyncSources,
    forced_tool_choice_probes: Mapping[str, Any] | None = None,
) -> ModelCatalog:
    models_dev = _models_dev_match_index(_models_dev_records(sources.models_dev.data))
    lm_arena_results = _lm_arena_results(sources.lm_arena.data)
    params_index = model_params_index(sources.model_params.data.models)
    live_bench_results = _live_bench_results(sources.live_bench.data)
    models: dict[str, dict[str, Any]] = {}
    # Resolve documented endpoint aliases before processing clouds, so a cloud
    # with endpoint-only documentation joins the same service regardless of order.
    services_by_endpoint: dict[str, set[str]] = {}
    for provider in sources.databricks.data.cloud_providers.values():
        for documented in provider.supported_models.models:
            if documented.endpoint_name and documented.service_name:
                services_by_endpoint.setdefault(documented.endpoint_name, set()).add(documented.service_name)
    for cloud, provider in sources.databricks.data.cloud_providers.items():
        page_url = provider.supported_models.metadata.source_url
        for documented in provider.supported_models.models:
            services = services_by_endpoint.get(documented.endpoint_name or "", set())
            service_id = next(iter(services)) if len(services) == 1 else None
            model_id = documented.service_name or service_id or documented.endpoint_name or documented.section_id
            documentation_url = _url_with_fragment(page_url, documented.section_id)
            if model_id in models:
                _add_availability(
                    models[model_id], model_id, cloud, documented, documentation_url
                )
                continue
            match = _best_models_dev_match(documented, models_dev)
            model = _catalog_model(
                model_id,
                documented,
                match,
                lm_arena_results,
                live_bench_results,
                documentation_url,
                sources.databricks.data,
                params_index,
            )
            _add_availability(model, model_id, cloud, documented, documentation_url)
            models[model_id] = model
    _add_pricing(models, sources.databricks.data.pricing)
    _add_retired_models(models, sources.databricks.data.retired_models)
    _link_retirement_replacements(models)
    _remove_ambiguous_aliases(models)
    apply_forced_tool_choice_probes(
        models,
        load_forced_tool_choice_probes() if forced_tool_choice_probes is None else forced_tool_choice_probes,
    )
    updated_at = max(
        sources.models_dev.fetched_at,
        sources.model_params.fetched_at,
        sources.lm_arena.fetched_at,
        sources.live_bench.fetched_at,
        sources.databricks.fetched_at,
    )
    if sources.openrouter:
        updated_at = max([updated_at, *(s.fetched_at for s in sources.openrouter.sources if s.fetched_at)])
    catalog = ModelCatalog.model_validate(
        {"schema_version": MODEL_CATALOG_SCHEMA_VERSION, "updated_at": updated_at, "models": models}
    )
    add_existing_evidence(catalog)
    if sources.openrouter:
        enrich_openrouter(catalog, sources.openrouter, PUBLISHER_NAMESPACES)
    classify_tiers(catalog, SelectionMetadata(sources=sources.openrouter.sources if sources.openrouter else []))
    return catalog


def _source_link(label: str, url: str) -> dict[str, str] | None:
    normalized_url = url.strip()
    if not normalized_url.startswith(("http://", "https://")):
        return None
    return {"label": label.strip() or "Source", "url": normalized_url}


def _dedupe_sources(
    sources: list[dict[str, str] | None],
) -> list[dict[str, str]]:
    unique: dict[str, dict[str, str]] = {}
    for source in sources:
        if source:
            unique.setdefault(source["url"], source)
    return list(unique.values())


def _add_field_sources(
    mapping: dict[str, list[dict[str, str]]],
    fields: tuple[str, ...],
    sources: list[dict[str, str] | None],
) -> None:
    additions = _dedupe_sources(sources)
    if not additions:
        return
    for field in fields:
        mapping[field] = _dedupe_sources([*mapping.get(field, []), *additions])


def _models_dev_source(
    provider: ModelsDevProvider,
    model: ModelsDevModel,
) -> dict[str, str] | None:
    identity = model.canonical_model_id or f"{provider.id}/{model.id}"
    path = "/".join(
        quote(segment, safe="")
        for segment in identity.strip("/").split("/")
        if segment
    )
    return _source_link("models.dev", f"https://models.dev/models/{path}")


def _url_with_fragment(url: str, fragment: str) -> str:
    return f"{url.split('#', 1)[0]}#{quote(fragment, safe='-._~')}"


def _add_pricing(
    models: dict[str, dict[str, Any]],
    pricing: Any,
) -> None:
    unit_priority = (
        "per_million_tokens",
        "per_hour_per_50_model_units",
        "per_hour",
    )
    for model_id, model in models.items():
        scores = [
            (_pricing_match_score(model_id, model, entry), entry)
            for entry in pricing.entries
        ]
        best_score = max((score for score, _ in scores), default=0)
        if not best_score:
            continue
        matches = [entry for score, entry in scores if score == best_score]
        selected_unit = next(
            (
                unit
                for unit in unit_priority
                if any(entry.get("unit") == unit for entry in matches)
            ),
            None,
        )
        if selected_unit is None:
            continue
        cloud_prices: dict[str, dict[str, Any]] = {}
        for cloud in model["availability"]:
            cloud_matches = [
                entry
                for entry in matches
                if entry.get("unit") == selected_unit
                and cloud in entry.get("clouds", ())
            ]
            if not cloud_matches:
                continue
            dbu_rates: dict[str, float] = {}
            for entry in cloud_matches:
                dbu_rates.update(entry.get("rates", {}))
            if not dbu_rates:
                continue
            currencies: dict[str, Any] = {
                "DBU": {"unit": selected_unit, "rates": dbu_rates}
            }
            override = next(
                (
                    entry.get("usd_per_dbu", {}).get(cloud)
                    for entry in cloud_matches
                    if entry.get("usd_per_dbu", {}).get(cloud) is not None
                ),
                None,
            )
            usd_per_dbu = override or pricing.usd_per_dbu.get(cloud)
            if usd_per_dbu is not None:
                currencies["USD"] = {
                    "unit": selected_unit,
                    "rates": {
                        name: round(value * usd_per_dbu, 4)
                        for name, value in dbu_rates.items()
                    },
                }
            cloud_prices[cloud] = currencies
        model["price"] = cloud_prices
        model["average_price"] = _average_prices(cloud_prices)
        _add_field_sources(
            model["sources"], ("price", "average_price"),
            [_source_link("Databricks pricing", url) for url in dict.fromkeys([
                *[entry["source_url"] for entry in matches if entry.get("source_url")],
                *pricing.source_urls,
            ])],
        )


def _pricing_match_score(
    model_id: str,
    model: dict[str, Any],
    entry: dict[str, Any],
) -> int:
    publisher = model.get("publisher")
    identities = {
        identity
        for value in [model_id, model.get("name"), *model.get("aliases", [])]
        if value
        for identity in _pricing_identities(str(value), publisher)
    }
    score = 0
    for name in entry.get("names", ()):
        for candidate in _pricing_identities(str(name), None):
            if candidate in identities:
                score = max(score, 3)
                continue
            for identity in identities:
                release_date = model.get("release_date")
                month_day = (
                    release_date.strftime("%m%d")
                    if hasattr(release_date, "strftime")
                    else str(release_date)[5:10].replace("-", "")
                    if release_date
                    else None
                )
                if month_day and candidate == f"{identity}-{month_day}":
                    score = max(score, 3)
                    continue
                if _pricing_token_signature(candidate) == _pricing_token_signature(
                    identity
                ):
                    score = max(score, 2)
                    continue
                if not identity.startswith(f"{candidate}-"):
                    continue
                suffix = identity.removeprefix(f"{candidate}-")
                if re.fullmatch(r"\d{4}|\d{8}", suffix):
                    score = max(score, 2)
                elif suffix == "0" and len(re.findall(r"\d+", candidate)) >= 2:
                    score = max(score, 2)
                elif not re.search(r"\d", candidate):
                    score = max(score, 1)
    return score


def _pricing_identities(value: str, publisher: str | None) -> set[str]:
    identity = normalize_model_identity(value)
    identities = {identity}
    if publisher:
        prefix = normalize_model_identity(publisher)
        if identity.startswith(f"{prefix}-"):
            identities.add(identity.removeprefix(f"{prefix}-"))
    simplified = set()
    for candidate in identities:
        candidate = re.sub(r"-(?:instruct|preview|legacy|next|en)(?=-|$)", "", candidate)
        candidate = re.sub(r"-a-\d+-b(?=-|$)", "", candidate)
        candidate = re.sub(r"(?<=-\d)-0(?=-[a-z])", "", candidate)
        candidate = re.sub(r"-{2,}", "-", candidate).strip("-")
        simplified.add(candidate)
    return identities | simplified


def _pricing_token_signature(value: str) -> tuple[str, ...]:
    return tuple(sorted(value.split("-")))


def _remove_ambiguous_aliases(models: dict[str, dict[str, Any]]) -> None:
    owners: dict[str, list[str]] = {}
    for model_id, model in models.items():
        for alias in model.get("aliases", []):
            owners.setdefault(alias.casefold(), []).append(model_id)
    ambiguous = {alias for alias, model_ids in owners.items() if len(model_ids) > 1}
    if not ambiguous:
        return
    for model in models.values():
        model["aliases"] = [
            alias for alias in model.get("aliases", []) if alias.casefold() not in ambiguous
        ]


def _average_prices(
    cloud_prices: dict[str, dict[str, Any]],
) -> dict[str, dict[str, Any]]:
    averages: dict[str, dict[str, Any]] = {}
    for currency in ("DBU", "USD"):
        prices = [
            currencies[currency]
            for currencies in cloud_prices.values()
            if currency in currencies
        ]
        if not prices:
            continue
        unit = prices[0]["unit"]
        rates = {
            name: round(
                sum(price["rates"][name] for price in prices if name in price["rates"])
                / sum(name in price["rates"] for price in prices),
                6,
            )
            for name in dict.fromkeys(
                name for price in prices for name in price["rates"]
            )
        }
        averages[currency] = {"unit": unit, "rates": rates}
    return averages


def _models_dev_records(data: ModelsDevData) -> list[tuple[ModelsDevProvider, ModelsDevModel]]:
    return [(provider, model) for provider in data.values() for model in provider.models.values()]


def _models_dev_match_index(
    records: list[tuple[ModelsDevProvider, ModelsDevModel]],
) -> ModelsDevMatchIndex:
    exact: dict[str, list[tuple[ModelsDevProvider, ModelsDevModel]]] = {}
    for provider, model in records:
        values = [model.id, model.name]
        if model.canonical_model_id:
            values.append(model.canonical_model_id.split("/")[-1])
        for value in values:
            for identity in _publisher_stripped(value):
                exact.setdefault(identity, []).append((provider, model))
    return ModelsDevMatchIndex(records=records, exact=exact)


def _best_models_dev_match(
    documented: DatabricksSupportedModel,
    records: list[tuple[ModelsDevProvider, ModelsDevModel]] | ModelsDevMatchIndex,
) -> tuple[ModelsDevProvider, ModelsDevModel] | None:
    identities = {
        identity
        for value in (documented.name, documented.endpoint_name, documented.service_name)
        if value
        for identity in _publisher_stripped(value)
    }
    serving_identities = {normalize_model_identity(value) for value in (
        documented.endpoint_name, documented.service_name,
    ) if value}
    index = records if isinstance(records, ModelsDevMatchIndex) else _models_dev_match_index(records)
    exact_records = {
        (provider.id, model.id): (provider, model)
        for identity in identities
        for provider, model in index.exact.get(identity, ())
    }
    candidates = list(exact_records.values())
    matches: list[tuple[int, int, ModelsDevProvider, ModelsDevModel]] = []
    for provider, model in candidates:
        expected_publisher = _model_publisher(documented, None)
        namespace = (model.canonical_model_id or model.id).split("/", 1)[0]
        candidate_publisher = PUBLISHER_NAMESPACES.get(namespace) or PUBLISHER_NAMESPACES.get(provider.id)
        if expected_publisher and candidate_publisher and expected_publisher != candidate_publisher:
            continue
        direct_candidates = {
            normalize_model_identity(model.id),
            normalize_model_identity(model.name),
        }
        canonical_candidates = (
            {normalize_model_identity(model.canonical_model_id.split("/")[-1])}
            if model.canonical_model_id
            else set()
        )
        score = max(
            _identity_match_score(serving_identities, {normalize_model_identity(model.id)}, exact=8),
            _identity_match_score(serving_identities, canonical_candidates, exact=7),
            _identity_match_score(identities, direct_candidates, exact=4),
            _identity_match_score(identities, canonical_candidates, exact=3),
        )
        if any(re.search(r"(?:^|-)\d{8}(?:$|-)", identity) for identity in serving_identities) and score < 7:
            continue
        if score:
            matches.append(
                (score, _provider_priority(documented, provider), provider, model)
            )
    if not matches:
        return None
    _, _, provider, model = min(
        matches,
        key=lambda item: (
            -item[0],
            -item[1],
            item[2].id.casefold(),
            item[3].id.casefold(),
        ),
    )
    return provider, model


def _identity_match_score(
    identities: set[str],
    candidates: set[str],
    *,
    exact: int,
) -> int:
    left = {identity for value in identities for identity in _publisher_stripped(value)}
    right = {identity for value in candidates for identity in _publisher_stripped(value)}
    return exact if left & right else 0


def _provider_priority(
    documented: DatabricksSupportedModel,
    provider: ModelsDevProvider,
) -> int:
    provider_id = provider.id.casefold()
    if provider_id == "databricks":
        return 2
    publisher = _model_publisher(documented, None)
    if publisher is None:
        return 0
    if PUBLISHER_NAMESPACES.get(provider_id) == publisher:
        return 1
    return int(
        normalize_model_identity(provider.name) == normalize_model_identity(publisher)
    )


def _catalog_model(
    model_id: str,
    documented: DatabricksSupportedModel,
    match: tuple[ModelsDevProvider, ModelsDevModel] | None,
    lm_arena_results: dict[str, list[tuple[str, dict[str, Any]]]],
    live_bench_results: dict[str, list[dict[str, Any]]],
    documentation_url: str,
    public_data: DatabricksCatalogData,
    model_params: Mapping[str, list[Any]] | None = None,
) -> dict[str, Any]:
    provider, source = match if match else (None, None)
    aliases = [value for value in (documented.endpoint_name, documented.service_name, source.canonical_model_id if source else None, source.id if source else None) if value and value != model_id]
    model_type = _model_type(documented, source)
    status = "deprecated" if documented.deprecated else _status(documented.status)
    # Databricks documentation first; models.dev adds inputs the documentation omits.
    modalities = {
        "input": list(dict.fromkeys(
            _modality(value)
            for value in (
                *documented.supported_inputs,
                *(source.modalities.input if source else ()),
            )
        )) or ["text"],
        "output": [
            _modality(value) for value in (source.modalities.output if source else ["text"])
        ],
    }
    if model_type == "embedding":
        modalities["output"] = ["embedding"]
    identities = _catalog_identities(model_id, documented, source)
    responses = _matches_public_set(identities, public_data.capabilities.get("responses", ()))
    apply_patch = _matches_public_set(identities, public_data.capabilities.get("apply_patch", ()))
    image_input = _matches_public_set(identities, public_data.capabilities.get("image_input", ()))
    if image_input and "image" not in modalities["input"]:
        modalities["input"].append("image")
    web_search = documented.web_search or _matches_public_set(
        identities,
        public_data.capabilities.get("web_search", ()),
        inherit=True,
    )
    capabilities: dict[str, Any] = {
        "responses": responses,
        "apply_patch": apply_patch,
        "web_search": web_search,
    }
    if source:
        capabilities.update(
            attachments=source.attachment or image_input,
            tools=source.tool_call,
            structured_output=source.structured_output,
            temperature=source.temperature,
        )
    elif image_input:
        capabilities["attachments"] = True
    reasoning = _reasoning_capability(documented, source)
    publisher = _model_publisher(documented, source)
    request = documented_request_capabilities(
        identities,
        publisher=publisher,
        texts=[documented.description, *documented.paragraphs, *(notice.text for notice in documented.notices)],
        documentation_url=documentation_url,
        reasoning_rows=public_data.reasoning_models,
        model_params=_publisher_model_params(identities, publisher, model_params or {}),
        thinking_rejects_forced_tool_choice=public_data.thinking_rejects_forced_tool_choice,
    )
    if "forced_tool_choice" in request:
        capabilities["forced_tool_choice"] = request["forced_tool_choice"]
    if "reasoning_mode" in request and (reasoning is None or reasoning.get("supported")):
        reasoning = {**(reasoning or {"supported": True}), "mode": request["reasoning_mode"]}
    if reasoning:
        capabilities["reasoning"] = reasoning
    ranking_matches = _matched_rankings(identities, lm_arena_results)
    benchmark_matches = _matched_benchmarks(identities, live_bench_results)
    documentation_source = _source_link(
        "Databricks documentation", documentation_url
    )
    models_dev_source = (
        _models_dev_source(provider, source) if provider and source else None
    )
    field_sources: dict[str, list[dict[str, str]]] = {}
    if "forced_tool_choice" in request:
        _add_field_sources(field_sources, ("capabilities.forced_tool_choice",), request["forced_tool_choice_sources"])
    if "reasoning_mode" in request and capabilities.get("reasoning", {}).get("mode"):
        _add_field_sources(field_sources, ("capabilities.reasoning.mode",), request["reasoning_mode_sources"])
    _add_field_sources(field_sources, ("name",), [documentation_source])
    _add_field_sources(
        field_sources,
        ("description",),
        [documentation_source if documented.description else models_dev_source],
    )
    _add_field_sources(
        field_sources,
        ("aliases",),
        [
            documentation_source if documented.endpoint_name or documented.service_name else None,
            models_dev_source
            if source
            and any(
                value and value != model_id
                for value in (source.canonical_model_id, source.id)
            )
            else None,
        ],
    )
    _add_field_sources(
        field_sources,
        ("type",),
        [models_dev_source if source and source.type else None],
    )
    _add_field_sources(
        field_sources,
        ("family",),
        [
            documentation_source
            if _model_family(documented)
            else models_dev_source
            if source and source.family
            else None
        ],
    )
    _add_field_sources(
        field_sources,
        ("publisher",),
        [
            documentation_source
            if documented.publisher or _model_publisher(documented, None)
            else models_dev_source
        ],
    )
    _add_field_sources(
        field_sources,
        ("status",),
            [documentation_source],
    )
    _add_field_sources(
        field_sources,
        ("modalities",),
        [
            documentation_source if documented.supported_inputs else None,
            models_dev_source if source else None,
        ],
    )
    _add_field_sources(
        field_sources,
        ("capabilities",),
        [
            documentation_source
            if documented.web_search or documented.reasoning
            else None,
            _source_link("Databricks Responses documentation", DATABRICKS_RESPONSES_URL)
            if responses or apply_patch or image_input
            else None,
            _source_link("Databricks web-search documentation", DATABRICKS_WEB_SEARCH_URL)
            if web_search
            else None,
            models_dev_source if source else None,
        ],
    )
    _add_field_sources(
        field_sources,
        ("tasks",),
        [documentation_source if documented.task_types else None],
    )
    _add_field_sources(
        field_sources,
        ("open_weights", "release_date", "last_updated"),
        [models_dev_source if source else None],
    )
    limits, limit_sources = _catalog_limits(
        documented,
        source,
        identities,
        public_data,
        documentation_url,
        models_dev_source,
    )
    for member, member_sources in limit_sources.items():
        _add_field_sources(field_sources, (f"limits.{member}", "limits"), member_sources)
    _add_field_sources(
        field_sources,
        ("knowledge_cutoff",),
        [models_dev_source if source and source.knowledge else None],
    )
    rate_limits = _matched_public_value(identities, public_data.rate_limits)
    latency = _matched_public_value(identities, public_data.latency)
    if source:
        release = source.release_date.date()
        ranking_matches = [(domain, row) for domain, row in ranking_matches
                           if not row.get("published_at") or row["published_at"] >= release]
        benchmark_matches = [row for row in benchmark_matches
                             if not row.get("published_at") or row["published_at"] >= release]
        if latency and date.fromisoformat(str(latency["measurements"]["measured_at"])[:10]) < release:
            latency = None
    if model_type == "decision":
        modalities["output"] = ["decision"]
        capabilities = {"responses": False, "apply_patch": False, "web_search": False}
    _add_field_sources(
        field_sources,
        ("rate_limits",),
        [_source_link("Databricks rate-limit documentation", DATABRICKS_RATE_LIMITS_URL) if rate_limits else None],
    )
    _add_field_sources(
        field_sources,
        ("latency",),
        [_source_link("vicaroai/tokens-per-second", MODEL_LATENCY_BENCHMARK_SOURCE_URL) if latency else None],
    )
    model: dict[str, Any] = {
        "name": documented.name,
        "description": documented.description or (source.description if source else documented.name),
        "aliases": list(dict.fromkeys(aliases)),
        "type": model_type if model_type in {"chat", "image", "video", "embedding", "reranking", "decision", "transcription", "speech", "realtime", "extraction", "audio"} else "chat",
        "family": _model_family(documented) or (source.family if source and source.family else None),
        "publisher": _model_publisher(documented, source),
        "open_weights": source.open_weights if source else None,
        "status": status,
        "release_date": source.release_date.date() if source else None,
        "last_updated": source.last_updated.date() if source else None,
        "knowledge_cutoff": source.knowledge.date() if source and source.knowledge else None,
        "modalities": modalities,
        "capabilities": capabilities,
        "limits": limits or None,
        "rate_limits": rate_limits,
        "latency": latency,
        "tasks": documented.task_types,
        "use_cases": _use_cases(
            documented,
            model_type,
            modalities,
            capabilities,
            ranking_matches,
            benchmark_matches,
        ),
        "availability": {},
        "price": {},
        "average_price": {},
        "sources": field_sources,
        "notices": [
            {
                "kind": notice.kind,
                "text": notice.text,
                "sources": _dedupe_sources(
                    [
                        documentation_source,
                        *(
                            _source_link(
                                link.get("label") or "Linked documentation",
                                link.get("url") or "",
                            )
                            for link in notice.links
                        ),
                    ]
                ),
            }
            for notice in documented.notices
        ],
        "rankings": [ranking for _, ranking in ranking_matches],
        "benchmarks": benchmark_matches,
    }
    return {key: value for key, value in model.items() if value is not None}


def _catalog_identities(
    model_id: str,
    documented: DatabricksSupportedModel,
    source: ModelsDevModel | None,
) -> set[str]:
    values = [model_id, documented.name, documented.endpoint_name, documented.service_name]
    if source:
        values.extend((source.id, source.name, source.canonical_model_id))
    identities = {
        identity
        for value in values
        if value
        for identity in _evaluation_identities(value.split("/")[-1])
    }
    for publisher in PUBLISHER_NAMESPACES.values():
        prefix = normalize_model_identity(publisher)
        identities.update(
            identity.removeprefix(f"{prefix}-")
            for identity in tuple(identities)
            if identity.startswith(f"{prefix}-")
        )
    snapshots = {match.group() for value in (documented.endpoint_name, documented.service_name)
                 if value for match in re.finditer(r"\b\d{8}\b", value)}
    if snapshots:
        identities = {identity for identity in identities if any(snapshot in identity.split("-") for snapshot in snapshots)}
    return identities


def delegates_provider_limits(
    documented: DatabricksSupportedModel,
    source: ModelsDevModel | None,
) -> bool:
    """Whether Databricks delegates this model's token limits to its provider.

    Delegated families come from the live supported-models statement (currently
    "For OpenAI, Google Gemini, and Anthropic models, the context window and maximum
    output tokens match the values published by the respective model provider").
    A family names a publisher ("OpenAI") or a publisher plus model family
    ("Google Gemini"). Open-weight models those publishers release (for example
    Gemma or GPT OSS) are Databricks-hosted and only use Databricks-documented limits.
    """
    if source and source.open_weights:
        return False
    publisher = _model_publisher(documented, source)
    if not publisher:
        return False
    tokens = normalize_model_identity(
        documented.endpoint_name or documented.service_name or documented.name
    ).split("-")
    for family in documented.limit_delegations:
        if family.casefold() == publisher.casefold():
            return True
        prefix = f"{publisher} ".casefold()
        if family.casefold().startswith(prefix):
            remainder = normalize_model_identity(family[len(prefix):]).split("-")
            if remainder and all(token in tokens for token in remainder):
                return True
    return False


def _catalog_limits(
    documented: DatabricksSupportedModel,
    source: ModelsDevModel | None,
    identities: set[str],
    public_data: DatabricksCatalogData,
    documentation_url: str,
    models_dev_source: dict[str, str] | None,
) -> tuple[dict[str, int], dict[str, list[dict[str, str] | None]]]:
    """Build token limits member by member; explicit Databricks values override delegated provider values."""
    limits: dict[str, int] = {}
    sources: dict[str, list[dict[str, str] | None]] = {}
    if source and delegates_provider_limits(documented, source):
        delegation = _source_link(
            "Databricks supported-models documentation",
            documentation_url.split("#", 1)[0],
        )
        for member in LIMIT_MEMBERS:
            value = getattr(source.limit, member)
            if isinstance(value, int) and value > 0:
                limits[member] = value
                sources[member] = [models_dev_source, delegation]
    if documented.context_window:
        limits["context"] = documented.context_window
        sources["context"] = [_source_link("Databricks documentation", documentation_url)]
    output = next(
        (
            value
            for key, value in public_data.output_token_limits.items()
            if _publisher_stripped(key) & identities
        ),
        None,
    )
    if output:
        limits["output"] = output.output
        sources["output"] = [
            _source_link("Databricks output-token limit documentation", output.source_url)
        ]
    if "input" in limits and limits["input"] > limits.get("context", limits["input"]):
        # A Databricks context below the provider input limit invalidates that input.
        del limits["input"], sources["input"]
    return limits, sources


@lru_cache(maxsize=16384)
def _publisher_stripped(value: str) -> frozenset[str]:
    identity = normalize_model_identity(value)
    values = {identity}
    for publisher in PUBLISHER_NAMESPACES.values():
        prefix = f"{normalize_model_identity(publisher)}-"
        if identity.startswith(prefix):
            values.add(identity.removeprefix(prefix))
    return frozenset(values)


def _model_type(
    documented: DatabricksSupportedModel,
    source: ModelsDevModel | None,
) -> str:
    if "system one" in documented.description.casefold() and "probabilities" in documented.description.casefold():
        return "decision"
    identity = normalize_model_identity(
        documented.endpoint_name or documented.service_name or documented.name
    )
    if any(token in identity.split("-") for token in ("bge", "gte", "embedding")):
        return "embedding"
    return (source.type if source else None) or "chat"


def _matches_public_set(
    identities: set[str],
    values: Any,
    *,
    inherit: bool = False,
) -> bool:
    documented = {normalize_model_identity(str(value)) for value in values}
    if identities & documented:
        return True
    if not inherit:
        return False
    for identity in identities:
        family, version, _ = _model_version(identity)
        if not family or not version or "gpt-oss" in identity:
            continue
        floors = [
            candidate_version
            for candidate in documented
            if (candidate_family := _model_version(candidate)[0]) == family
            and (candidate_version := _model_version(candidate)[1])
            and "gpt-oss" not in candidate
        ]
        if floors and version >= min(floors):
            return True
    return False


def _matched_public_value(
    identities: set[str],
    values: dict[str, dict[str, Any]],
    *,
    inherit: bool = False,
) -> dict[str, Any] | None:
    normalized = {normalize_model_identity(key): value for key, value in values.items()}
    for identity in identities:
        if identity in normalized:
            return normalized[identity]
    if not inherit:
        return None
    matches: list[tuple[tuple[int, ...], dict[str, Any]]] = []
    for identity in identities:
        family, version, variant = _model_version(identity)
        if not family or not version:
            continue
        for candidate, value in normalized.items():
            candidate_family, candidate_version, candidate_variant = _model_version(candidate)
            if candidate_family != family or candidate_variant != variant:
                continue
            if candidate_version <= version:
                matches.append((candidate_version, value))
    return max(matches, key=lambda item: item[0])[1] if matches else None


def _model_version(value: str) -> tuple[str | None, tuple[int, ...], tuple[str, ...]]:
    tokens = normalize_model_identity(value).split("-")
    family = next(
        (
            token
            for token in tokens
            if token
            in {
                "gpt",
                "claude",
                "gemini",
                "gemma",
                "grok",
                "llama",
                "deepseek",
                "qwen",
                "glm",
                "kimi",
                "bge",
                "gte",
            }
        ),
        None,
    )
    if family is None:
        return None, (), ()
    start = tokens.index(family)
    tail = tokens[start + 1 :]
    version = tuple(int(token) for token in tail if token.isdigit())
    variant = tuple(token for token in tail if not token.isdigit() and token not in {"preview", "legacy"})
    return family, version, variant


def _add_retired_models(
    models: dict[str, dict[str, Any]],
    retired_models: list[dict[str, Any]],
) -> None:
    for retired in retired_models:
        name = str(retired.get("name") or "").strip()
        if not name:
            continue
        schedules = list(retired.get("schedules") or [])
        replacement_name = str(retired.get("replacement_name") or "").strip() or None
        existing_id = _find_model_id(models, name)
        model_id = existing_id or f"databricks-{normalize_model_identity(name)}"
        retirement = {
            "schedules": schedules,
            **({"replacement_name": replacement_name} if replacement_name else {}),
        }
        status = _retirement_status(schedules)
        source = _source_link("Databricks retirement documentation", DATABRICKS_RETIRED_MODELS_URL)
        if existing_id:
            model = models[existing_id]
            model["retirement"] = retirement
            if status == "retired" or model.get("status") == "active":
                model["status"] = status
            _add_field_sources(model["sources"], ("retirement", "status"), [source])
            continue
        model_type = "embedding" if any(token in normalize_model_identity(name).split("-") for token in ("bge", "gte", "embedding")) else "chat"
        models[model_id] = {
            "name": name,
            "description": f"Retired Databricks model listed in the public model retirement policy.",
            "aliases": [],
            "type": model_type,
            "family": _model_family_from_name(name),
            "status": status,
            "retirement": retirement,
            "modalities": {
                "input": ["text"],
                "output": ["embedding" if model_type == "embedding" else "text"],
            },
            "capabilities": {
                "responses": False,
                "apply_patch": False,
                "web_search": False,
            },
            "tasks": [],
            "use_cases": ["embeddings", "retrieval"] if model_type == "embedding" else ["chat"],
            "availability": {},
            "price": {},
            "average_price": {},
            "sources": {
                "name": [source] if source else [],
                "description": [source] if source else [],
                "status": [source] if source else [],
                "retirement": [source] if source else [],
            },
            "notices": [],
            "rankings": [],
            "benchmarks": [],
        }


def _find_model_id(models: dict[str, dict[str, Any]], value: str) -> str | None:
    target = normalize_model_identity(value)
    matches = [
        model_id
        for model_id, model in models.items()
        if target
        in {
            normalize_model_identity(str(identity))
            for identity in (model_id, model.get("name"), *model.get("aliases", []))
            if identity
        }
    ]
    return sorted(matches)[0] if matches else None


def _retirement_status(schedules: list[dict[str, Any]]) -> str:
    dates = [
        date.fromisoformat(str(value))
        for schedule in schedules
        for value in schedule.get("dates", [])
    ]
    return "retired" if dates and max(dates) <= date.today() else "deprecated"


def _link_retirement_replacements(models: dict[str, dict[str, Any]]) -> None:
    for model in models.values():
        retirement = model.get("retirement")
        if not retirement or not retirement.get("replacement_name"):
            continue
        replacement = _find_model_id(models, retirement["replacement_name"])
        if replacement:
            retirement["replacement"] = replacement


def _model_family_from_name(value: str) -> str | None:
    family, _, _ = _model_version(value)
    return family


def _evaluation_identities(value: str) -> set[str]:
    identity = normalize_model_identity(value)
    identities = {identity}
    parts = identity.split("-")
    while parts:
        if re.fullmatch(r"\d+k", parts[-1]):
            parts.pop()
        elif parts[-1] in EVALUATION_SUFFIXES:
            parts.pop()
        else:
            break
        if parts:
            identities.add("-".join(parts))
    return identities


def _evaluation_variant(value: str) -> dict[str, Any] | None:
    identity = normalize_model_identity(value)
    parts = set(identity.split("-"))
    variant: dict[str, Any] = {}
    effort = next(
        (value for value in ("xhigh", "max", "high", "medium", "low", "minimal", "none", "default") if value in parts),
        None,
    )
    if effort:
        variant["reasoning_effort"] = effort
    if "thinking" in parts:
        variant.update(reasoning=True, reasoning_mode="thinking")
    elif "auto" in parts:
        variant.update(reasoning=True, reasoning_mode="auto")
    context = next(
        (int(match.group(1)) * 1000 for part in parts if (match := re.fullmatch(r"(\d+)k", part))),
        None,
    )
    if context:
        variant["context"] = context
    return variant or None


def _lm_arena_results(
    data: LMArenaCatalogData,
) -> dict[str, list[tuple[str, dict[str, Any]]]]:
    latest: dict[str, dict[tuple[str, str, str], tuple[str, dict[str, Any]]]] = {}
    for domain, configuration in data.configurations.items():
        for row in configuration.rows:
            ranking = _lm_arena_ranking(domain, row)
            if ranking:
                for identity in _evaluation_identities(row.model_name):
                    key = (domain, ranking["category"], row.model_name)
                    current = latest.setdefault(identity, {}).get(key)
                    if current is None or _ranking_sort_key(ranking) > _ranking_sort_key(current[1]):
                        latest[identity][key] = (domain, ranking)
    results: dict[str, list[tuple[str, dict[str, Any]]]] = {}
    for identity, rankings in latest.items():
        by_domain: dict[str, list[tuple[str, dict[str, Any]]]] = {}
        for domain, ranking in rankings.values():
            by_domain.setdefault(domain, []).append((domain, ranking))
        results[identity] = [item for domain_rankings in by_domain.values()
            for item in (
                [item for item in domain_rankings if item[1]["category"] == "overall"]
                or domain_rankings
            )]
    return results


def _ranking_sort_key(ranking: dict[str, Any]) -> tuple[date, int]:
    return ranking.get("published_at", date.min), -ranking["rank"]


def _matched_rankings(
    identities: set[str],
    results: dict[str, list[tuple[str, dict[str, Any]]]],
) -> list[tuple[str, dict[str, Any]]]:
    matches: list[tuple[str, dict[str, Any]]] = []
    seen: set[tuple[str, str, int, str, str | None]] = set()
    for identity in identities:
        for domain, ranking in results.get(identity, []):
            key = (domain, ranking["category"], ranking["rank"], ranking["metric"], ranking.get("source_model"))
            if key not in seen:
                matches.append((domain, ranking))
                seen.add(key)
    return sorted(matches, key=lambda item: item[1]["rank"])


def _lm_arena_ranking(
    domain: str,
    row: LMArenaRow,
) -> dict[str, Any] | None:
    if row.rank is None:
        return None
    common: dict[str, Any] = {
        "source_model": row.model_name,
        "domain": domain,
        "category": row.category or "overall",
        "rank": row.rank,
        "sources": _dedupe_sources(
            [
                _source_link("LM Arena", LM_ARENA_LEADERBOARD_URL),
                _source_link("LM Arena dataset", row.source_url or ""),
            ]
        ),
    }
    if row.leaderboard_publish_date:
        common["published_at"] = row.leaderboard_publish_date.date()
    if variant := _evaluation_variant(row.model_name):
        common["variant"] = variant
    if None not in (row.rating, row.rating_lower, row.rating_upper, row.variance, row.vote_count):
        return {
            **common,
            "metric": "rating",
            "rating": row.rating,
            "lower": row.rating_lower,
            "upper": row.rating_upper,
            "variance": row.variance,
            "votes": row.vote_count,
        }
    if None not in (row.score, row.score_ci_lower, row.score_ci_upper, row.observation_count):
        return {
            **common,
            "metric": "score",
            "score": row.score,
            "lower": row.score_ci_lower,
            "upper": row.score_ci_upper,
            "observations": row.observation_count,
            "sessions": row.session_count,
        }
    return None


def _live_bench_results(data: LiveBenchCatalogData) -> dict[str, list[dict[str, Any]]]:
    category_scores: dict[str, list[tuple[LiveBenchRow, float]]] = {}
    for category, tasks in data.categories.items():
        category_scores[category] = [
            (row, sum(scores) / len(scores))
            for row in data.rows
            if (scores := [row.scores[task] for task in tasks if row.scores.get(task) is not None])
        ]

    results: dict[str, list[dict[str, Any]]] = {}
    for category, rows in category_scores.items():
        ranked = sorted(rows, key=lambda item: item[1], reverse=True)
        tasks = data.categories[category]
        for rank, (row, score) in enumerate(ranked, start=1):
            benchmark: dict[str, Any] = {
                "source_model": row.model,
                "name": category,
                "rank": rank,
                "score": round(score, 3),
                "task_count": len(tasks),
                "published_at": date.fromisoformat(data.release),
                "sources": _dedupe_sources(
                    [_source_link("LiveBench", row.source_url or "")]
                ),
            }
            if variant := _evaluation_variant(row.model):
                benchmark["variant"] = variant
            for identity in _evaluation_identities(row.model):
                results.setdefault(identity, []).append(benchmark)
    return results


def _matched_benchmarks(
    identities: set[str],
    results: dict[str, list[dict[str, Any]]],
) -> list[dict[str, Any]]:
    matches: list[dict[str, Any]] = []
    seen: set[tuple[str, int, float, str | None]] = set()
    for identity in identities:
        for benchmark in results.get(identity, []):
            key = (benchmark["name"], benchmark["rank"], benchmark["score"], benchmark.get("source_model"))
            if key not in seen:
                matches.append(benchmark)
                seen.add(key)
    return sorted(matches, key=lambda benchmark: benchmark["rank"])


def _use_cases(
    documented: DatabricksSupportedModel,
    model_type: str,
    modalities: dict[str, list[str]],
    capabilities: dict[str, Any],
    rankings: list[tuple[str, dict[str, Any]]],
    benchmarks: list[dict[str, Any]],
) -> list[str]:
    values = list(documented.use_cases)
    if model_type == "chat":
        values.append("chat")
    elif model_type == "embedding":
        values.extend(("embeddings", "retrieval"))
    elif model_type == "reranking":
        values.extend(("reranking", "retrieval"))
    elif model_type == "transcription":
        values.append("transcription")
    elif model_type == "speech":
        values.append("speech generation")
    if capabilities.get("reasoning"):
        values.append("reasoning")
    if capabilities.get("tools"):
        values.extend(("tool use", "agentic workflows"))
    if capabilities.get("web_search"):
        values.append("search")
    if capabilities.get("attachments") or "application/pdf" in modalities["input"]:
        values.append("document analysis")
    if "image" in modalities["input"] and "text" in modalities["output"]:
        values.append("image understanding")
    if "image" in modalities["output"]:
        values.append("image generation")
    for domain, _ in rankings:
        base_domain = next((prefix for prefix in LM_ARENA_USE_CASES if domain.startswith(prefix)), None)
        if base_domain:
            values.extend(LM_ARENA_USE_CASES[base_domain])
    for benchmark in benchmarks:
        values.extend(LIVE_BENCH_USE_CASES.get(benchmark["name"], ()))
    return list(dict.fromkeys(value.strip().lower() for value in values if value.strip()))


def _model_publisher(
    documented: DatabricksSupportedModel,
    source: ModelsDevModel | None,
) -> str | None:
    if documented.publisher:
        return documented.publisher

    name = documented.name.replace("\u200b", "").strip().casefold()
    for prefix, publisher in PUBLISHER_NAME_PREFIXES:
        if name.startswith(prefix):
            return publisher

    identities = (
        source.canonical_model_id if source else None,
        source.id if source else None,
        documented.service_name,
        documented.endpoint_name,
    )
    for identity in identities:
        if not identity or "/" not in identity:
            continue
        namespace = identity.split("/", 1)[0].casefold()
        if publisher := PUBLISHER_NAMESPACES.get(namespace):
            return publisher
    return None


def _model_family(documented: DatabricksSupportedModel) -> str | None:
    identity = normalize_model_identity(
        documented.service_name or documented.endpoint_name or documented.name
    )
    for family in ("bge", "gte", "jev"):
        if family in identity:
            return family
    return None


def _add_availability(
    model: dict[str, Any],
    model_id: str,
    cloud: str,
    documented: DatabricksSupportedModel,
    documentation_url: str,
) -> None:
    for identity in (documented.endpoint_name, documented.service_name):
        if identity and identity != model_id and identity not in model["aliases"]:
            model["aliases"].append(identity)
            _add_field_sources(model["sources"], ("aliases",), [
                _source_link("Databricks documentation", documentation_url)
            ])
    status = _status(documented.status) if documented.status else model["status"]
    modes = ["pay_per_token"]
    for sentence in re.split(r"(?<=[.!?])\s+", documented.description):
        if re.search(r"\bnot supported\b|\bdoes not support\b", sentence, re.I):
            continue
        if re.search(r"supports?|available|including", sentence, re.I):
            for label, mode in (("priority", "priority_pay_per_token"), ("provisioned throughput", "provisioned_throughput"), ("batch inference", "batch")):
                if label in sentence.casefold() and mode not in modes:
                    modes.append(mode)
    requirements = list(dict.fromkeys([
        *[notice.text for notice in documented.notices],
        *[paragraph for paragraph in documented.paragraphs if re.search(
            r"Unity Gateway|Responses API|System One|ADI Service|provider.hosted|cannot be disabled|requires? ",
            paragraph, re.I,
        )],
    ]))
    # A gateway-only deployment rejects direct serving endpoint queries, so its documented
    # endpoint name stays an alias for resolution but is not published as invocable.
    endpoint_name = (
        None
        if unity_gateway_only(requirements, endpoint_name=documented.endpoint_name)
        else documented.endpoint_name
    )
    model["availability"][cloud] = {
        "status": status,
        "serving_modes": modes,
        **({"service_name": documented.service_name} if documented.service_name else {}),
        **({"endpoint_name": endpoint_name} if endpoint_name else {}),
        "requirements": requirements,
    }
    _add_field_sources(
        model["sources"],
        ("availability",),
        [_source_link("Databricks documentation", documentation_url)],
    )


_UNITY_GATEWAY_ONLY = re.compile(
    r"\bonly through Unity Gateway\b"
    r"|\bQuery this model through Unity Gateway\b"
    r"|\bserving endpoint (?:is|are) not supported\b",
    re.I,
)


def unity_gateway_only(requirements: list[str], *, endpoint_name: str | None = None) -> bool:
    """True when the documentation makes the deployment queryable only through Unity Gateway.

    Databricks says so explicitly, or documents the deployment through Unity
    Gateway without a serving endpoint name.
    """
    if any(_UNITY_GATEWAY_ONLY.search(text) for text in requirements):
        return True
    return not endpoint_name and any(re.search(r"\bthrough Unity Gateway\b", text, re.I) for text in requirements)


_ADAPTIVE_RECOMMENDED = re.compile(
    r"budget_tokens is deprecated for (?P<models>(?:[^.]|\.(?!\s))+)\.\s*For these models, Databricks recommends"
    r" adaptive thinking(?:[^.]|\.(?!\s))*\.?",
    re.I,
)
_THINKING_ALWAYS_ON = re.compile(
    r"\b(?:reasoning|thinking) cannot be disabled\b"
    r"|\badaptive thinking (?:for every request|is always enabled)\b"
    r"|\balways uses adaptive thinking\b"
    r"|\bdisabled thinking\b[^.]*\brejected\b",
    re.I,
)
_FORCED_TOOL_CHOICE_REJECTED = re.compile(
    r"tool_choice[^.]*\b(?:any|tool|required|forced)\b[^.]*\b(?:not supported|rejected|returns? an? (?:HTTP )?400|error)\b"
    r"|\bforced tool (?:calls?|use)\b[^.]*\b(?:not supported|rejected|error)\b",
    re.I,
)
_FORCING_TOOL_CHOICES = {"required", "any", "tool", "function"}
DATABRICKS_REASONING_DOCS_URL = "https://docs.databricks.com/aws/en/machine-learning/model-serving/query-reason-models"
ANTHROPIC_EXTENDED_THINKING_DOCS_URL = "https://platform.claude.com/docs/en/build-with-claude/extended-thinking"
MODEL_PARAMS_SOURCE_URL = "https://modelparams.dev/api/v1/models.json"


def _reasoning_mode_from_text(text: str) -> str | None:
    if re.search(r"\badaptive thinking\b|\btype to adaptive\b|\bthinking\.type to adaptive\b", text, re.I):
        return "adaptive"
    if re.search(r"\bbudget_tokens\b", text, re.I) and not re.search(r"budget_tokens[^.]*\brejected\b", text, re.I):
        return "budget"
    if re.search(r"\breasoning[_.]effort\b|\boutput_config\.effort\b|\bthinkingLevel\b", text, re.I):
        return "effort"
    return None


def documented_request_capabilities(
    identities: set[str],
    *,
    publisher: str | None,
    texts: list[str],
    documentation_url: str | None,
    reasoning_rows: list[dict[str, Any]],
    model_params: list[Any],
    thinking_rejects_forced_tool_choice: Mapping[str, bool],
) -> dict[str, Any]:
    """Documented request limits: ``reasoning_mode`` and ``forced_tool_choice``, each with sources.

    Values come only from documentation that states them; anything unstated
    stays absent. ``identities`` are normalized model identities.

    Reasoning mode, first match wins: the Databricks reasoning table row for the
    model (its per-model "budget_tokens is deprecated ... recommends adaptive
    thinking" sentence applies only to the models it names), then the Databricks
    supported-models text, then modelparams.dev ``thinking.type`` values when
    they leave one mode.

    Forced tool choice, first match wins: an explicit Databricks statement
    (false); the provider's rule that forcing a tool call fails while thinking
    is on, applied only where Databricks documents that the model's thinking
    cannot be disabled (false); modelparams.dev ``tool_choice`` values (true
    when they include a forcing choice, else false).
    """
    result: dict[str, Any] = {}
    databricks_source = _source_link("Databricks documentation", documentation_url) if documentation_url else None
    reasoning_source = _source_link("Databricks reasoning documentation", DATABRICKS_REASONING_DOCS_URL)
    row_text = ""
    for row in reasoning_rows:
        if any(_evaluation_identities(name.split("/")[-1]) & identities for name in row.get("models", [])):
            row_text = " ".join(str(row.get(key) or "") for key in ("details", "parameters"))
            break
    model_text = " ".join(texts)

    mode = None
    mode_sources: list[dict[str, str] | None] = []
    if row_text:
        recommended = _ADAPTIVE_RECOMMENDED.search(row_text)
        if recommended and any(
            _evaluation_identities(name.split("/")[-1]) & identities
            for name in re.findall(r"[A-Za-z0-9_.\-]+", recommended.group("models"))
        ):
            mode = "adaptive"
        else:
            mode = _reasoning_mode_from_text(_ADAPTIVE_RECOMMENDED.sub("", row_text))
        mode_sources = [reasoning_source]
    if mode is None and (mode := _reasoning_mode_from_text(model_text)):
        mode_sources = [databricks_source]
    params_thinking = [
        set(parameter.values or [])
        for record in model_params
        for parameter in record.params
        if parameter.path == "thinking.type" and parameter.values
    ]
    if mode is None and params_thinking:
        values = set().union(*params_thinking)
        mode = (
            "adaptive" if "adaptive" in values and "enabled" not in values
            else "budget" if "enabled" in values and "adaptive" not in values
            else None
        )
        mode_sources = [_source_link("modelparams.dev", MODEL_PARAMS_SOURCE_URL)] if mode else []
    if mode:
        result["reasoning_mode"] = mode
        result["reasoning_mode_sources"] = [item for item in mode_sources if item]

    always_thinking_text = row_text if _THINKING_ALWAYS_ON.search(row_text) else model_text
    always_thinking_source = reasoning_source if _THINKING_ALWAYS_ON.search(row_text) else databricks_source
    if _FORCED_TOOL_CHOICE_REJECTED.search(f"{row_text} {model_text}"):
        result["forced_tool_choice"] = False
        result["forced_tool_choice_sources"] = [
            item for item in (reasoning_source if _FORCED_TOOL_CHOICE_REJECTED.search(row_text) else databricks_source,) if item
        ]
    elif (
        publisher
        and thinking_rejects_forced_tool_choice.get(publisher)
        and _THINKING_ALWAYS_ON.search(always_thinking_text)
    ):
        result["forced_tool_choice"] = False
        result["forced_tool_choice_sources"] = [
            item
            for item in (
                always_thinking_source,
                _source_link(f"{publisher} extended thinking documentation", ANTHROPIC_EXTENDED_THINKING_DOCS_URL),
            )
            if item
        ]
    else:
        choices = [
            {str(value).casefold() for value in parameter.values or []}
            for record in model_params
            for parameter in record.params
            if parameter.path == "tool_choice" and parameter.values
        ]
        if choices:
            result["forced_tool_choice"] = any(values & _FORCING_TOOL_CHOICES for values in choices)
            result["forced_tool_choice_sources"] = [_source_link("modelparams.dev", MODEL_PARAMS_SOURCE_URL)]
    return result


def _publisher_model_params(
    identities: set[str], publisher: str | None, index: Mapping[str, list[Any]]
) -> list[Any]:
    """modelparams.dev records for ``identities`` from the model's own publisher."""
    records = {id(record): record for identity in identities for record in index.get(identity, [])}
    return [
        record for record in records.values()
        if publisher and PUBLISHER_NAMESPACES.get(record.provider.casefold()) == publisher
    ]


def model_params_index(records: list[Any]) -> dict[str, list[Any]]:
    """modelparams.dev records keyed by normalized model identity."""
    index: dict[str, list[Any]] = {}
    for record in records:
        for identity in _evaluation_identities(record.model.split("/")[-1]):
            index.setdefault(identity, []).append(record)
    return index


def _status(value: str | None) -> str:
    normalized = (value or "active").strip().lower()
    aliases = {"experimental": "preview", "public preview": "preview", "ga": "active", "generally available": "active"}
    normalized = aliases.get(normalized, normalized)
    return normalized if normalized in {"active", "preview", "alpha", "beta", "legacy", "deprecated", "retired"} else "active"


def _modality(value: str) -> str:
    normalized = value.strip().lower().rstrip("s")
    return "application/pdf" if normalized == "pdf" else normalized


def _effort(value: str) -> str:
    normalized = re.sub(r"[^a-z0-9]+", "", value.lower())
    return "xhigh" if normalized in {"xhigh", "extrahigh"} else normalized


def _reasoning_capability(
    documented: DatabricksSupportedModel,
    source: ModelsDevModel | None,
) -> dict[str, Any] | None:
    if not documented.reasoning and not (source and source.reasoning):
        return None

    levels = [
        normalized
        for value in (documented.reasoning.levels if documented.reasoning else [])
        if (normalized := _effort(value)) in REASONING_EFFORTS
    ]
    toggle = False
    budget: dict[str, int] = {}
    options = (source.reasoning_options or []) if source else []
    for option in options:
        option_type = option.get("type")
        if option_type == "effort":
            levels.extend(
                normalized
                for value in option.get("values", [])
                if isinstance(value, str)
                and (normalized := _effort(value)) in REASONING_EFFORTS
            )
        elif option_type == "toggle":
            toggle = True
        elif option_type == "budget_tokens":
            for bound in ("min", "max"):
                value = option.get(bound)
                if isinstance(value, int) and not isinstance(value, bool):
                    budget[bound] = value

    description = (
        " ".join(
            filter(
                None,
                [documented.reasoning.details, documented.reasoning.parameters],
            )
        )
        if documented.reasoning
        else ""
    )
    return {
        "supported": True,
        **({"effort": list(dict.fromkeys(levels))} if levels else {}),
        **({"toggle": True} if toggle else {}),
        **({"budget": budget} if budget else {}),
        **({"description": description} if description else {}),
    }
