from __future__ import annotations

import hashlib
from collections.abc import Mapping
from dataclasses import dataclass, fields, replace
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from diskcache import Cache

from dbx_model_catalog.models import MODEL_CATALOG_SCHEMA_VERSION, ModelCatalog, SelectionMetadata
from dbx_model_catalog.tiers import add_existing_evidence, classify_tiers

from .capabilities import apply_forced_tool_choice_probes, model_params_index
from .clients import (
    DatabricksSyncClient,
    LMArenaSyncClient,
    LiveBenchSyncClient,
    ModelParamsSyncClient,
    ModelsDevSyncClient,
    SyncClient,
    SyncClientOptions,
    sync_client_cache_path,
)
from .evaluations import _live_bench_results, _lm_arena_results
from .matching import PUBLISHER_NAMESPACES
from .models import (
    DatabricksCatalogData,
    LMArenaCatalogData,
    LiveBenchCatalogData,
    ModelParamsData,
    ModelsDevData,
    SyncResult,
)
from .models_dev import _best_models_dev_match, _models_dev_match_index, _models_dev_records
from .openrouter import OpenRouterData, OpenRouterSyncClient, enrich_openrouter
from .pricing import _add_pricing
from .probes import FORCED_TOOL_CHOICE_PROBES_PATH, load_forced_tool_choice_probes
from .records import _add_availability, _catalog_model
from .retirement import _add_retired_models, _link_retirement_replacements
from .source_links import _url_with_fragment


@dataclass(frozen=True)
class CatalogSyncSources:
    models_dev: SyncResult[ModelsDevData]
    model_params: SyncResult[ModelParamsData]
    lm_arena: SyncResult[LMArenaCatalogData]
    live_bench: SyncResult[LiveBenchCatalogData]
    databricks: SyncResult[DatabricksCatalogData]
    openrouter: OpenRouterData | None = None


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
        # ``cache_name`` names the normalized catalog; each source keeps its own name.
        source_options = replace(self.options, cache_name=None)
        self.models_dev = models_dev or ModelsDevSyncClient(options=source_options)
        self.model_params = model_params or ModelParamsSyncClient(options=source_options)
        self.lm_arena = lm_arena or LMArenaSyncClient(options=source_options)
        self.live_bench = live_bench or LiveBenchSyncClient(options=source_options)
        self.databricks = databricks or DatabricksSyncClient(options=source_options)
        self.openrouter = openrouter or OpenRouterSyncClient(options=source_options)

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
    return sync_client_cache_path(options.cache_name or "catalog", options.cache_directory)


def _clear_source_cache(client: object) -> None:
    if isinstance(client, SyncClient):
        client.clear_cache()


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
