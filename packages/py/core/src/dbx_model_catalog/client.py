from __future__ import annotations

import os
import threading
from collections.abc import Callable, Iterator, Mapping
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from types import TracebackType
from typing import Literal, Self, TypeAlias, TypedDict, Unpack
from urllib.request import urlopen

import brotli
from diskcache import Cache
from platformdirs import user_cache_path

from .effective import (
    EffectiveModelCatalog,
    WorkspaceRefresh,
    WorkspaceRefreshStatus,
    build_effective_catalog,
    effective_search_index,
)
from .filters import CatalogFilters
from .identity import CatalogIdentityIndex, CatalogIdentityMatch
from .models import MODEL_CATALOG_SCHEMA_VERSION, CatalogModelRecord, ModelCatalog, SelectionFeed
from .routes import InvocationRoute, endpoint_route, record_route
from .selection import build_selection_feed
from .query import CatalogQuery, CatalogQueryOptions, query_catalog_records
from .search import (
    CatalogSearchIndex,
    CatalogSearchIndexPayload,
    CatalogSearchResult,
)
from .workspace_rules import WORKSPACE_OVERLAY_RULES
from .workspace import (
    ModelServingClientOption,
    ModelServingConnector,
    WorkspaceCacheOptions,
    WorkspaceOverlaySession,
)

CatalogPayloadEncoding: TypeAlias = Literal["brotli", "json"]
CatalogFetch: TypeAlias = Callable[[str], bytes]
CatalogPayloadDecoder: TypeAlias = Callable[[bytes, CatalogPayloadEncoding], str]
CatalogCacheDirectory: TypeAlias = str | Path
ModelCatalogSourceKind: TypeAlias = Literal["published", "url", "websocket", "file", "memory"]
ModelCatalogSourceInput: TypeAlias = (
    str | os.PathLike[str] | bytes | bytearray | ModelCatalog | Mapping[str, object]
)

PUBLISHED_CATALOG_BASE_URL = (
    "https://raw.githubusercontent.com/reggie-db/dbx-model-catalog/"
    "main/packages/js/web"
)
PUBLISHED_CATALOG_INDEX_URL = f"{PUBLISHED_CATALOG_BASE_URL}/catalog/index.json"
PUBLISHED_CATALOG_SCHEMA_VERSION = MODEL_CATALOG_SCHEMA_VERSION
PUBLISHED_CATALOG_SCHEMA_URL = (
    f"{PUBLISHED_CATALOG_BASE_URL}/catalog/v{PUBLISHED_CATALOG_SCHEMA_VERSION}"
)
PUBLISHED_CATALOG_URL = f"{PUBLISHED_CATALOG_SCHEMA_URL}/catalog.json"
PUBLISHED_CATALOG_CACHE_TTL = 3600.0


class WorkspaceOptions(TypedDict, total=False):
    """Optional workspace enrichment through one ``model_serving_client``."""

    model_serving_client: ModelServingClientOption | None
    workspace_cache: WorkspaceCacheOptions | None


@dataclass(frozen=True)
class ModelCatalogSource:
    """Where a client's public catalog came from."""

    kind: ModelCatalogSourceKind
    location: str | None = None
    """Catalog URL or resolved file path; ``None`` for an in-memory catalog."""


@dataclass(frozen=True)
class _CatalogView:
    effective: EffectiveModelCatalog
    records: list[CatalogModelRecord]
    search_index: CatalogSearchIndex
    identities: CatalogIdentityIndex


class ModelCatalogClient:
    """Read, filter, query, and search the public or workspace-effective catalog.

    Without workspace options the client serves the public catalog and makes no
    workspace request. With ``model_serving_client`` (a ``databricks.sdk``
    ``WorkspaceClient``, a :class:`ModelServingConnection` or mapping, or a
    zero-argument callable returning one) it lazily lists the workspace's
    Serving Endpoints on first read, merges them over the public catalog, and
    refreshes the overlay on the configured schedule.
    """

    def __init__(
        self,
        catalog: ModelCatalog,
        *,
        model_serving_client: ModelServingClientOption | None = None,
        workspace_cache: WorkspaceCacheOptions | None = None,
    ) -> None:
        connector = (
            None
            if model_serving_client is None
            else ModelServingConnector.from_option(model_serving_client)
        )
        self.public_catalog = catalog
        self._source = ModelCatalogSource("memory")
        self._public_index = CatalogSearchIndex(
            _catalog_records(catalog),
            reference_date=catalog.updated_at.date(),
        )
        self._workspace = (
            WorkspaceOverlaySession(connector, workspace_cache) if connector is not None else None
        )
        self._view_lock = threading.Lock()
        self._view = self._build_view(build_effective_catalog(catalog))
        self._view_refresh: WorkspaceRefresh | None = None

    def _build_view(self, effective: EffectiveModelCatalog) -> _CatalogView:
        records = _catalog_records(effective.catalog)
        search_index = (
            self._public_index
            if not effective.endpoints
            else effective_search_index(effective, self._public_index.quality_scores)
        )
        return _CatalogView(effective, records, search_index, CatalogIdentityIndex(records))

    def _current(self, *, force: bool = False) -> _CatalogView:
        if self._workspace is None:
            return self._view
        endpoints, refresh = self._workspace.load(force=force)
        with self._view_lock:
            if self._view_refresh is not refresh:
                self._view = self._build_view(
                    build_effective_catalog(
                        self.public_catalog, endpoints or (), workspace=refresh
                    )
                )
                self._view_refresh = refresh
            return self._view

    @classmethod
    def from_catalog(
        cls,
        value: ModelCatalog | Mapping[str, object],
        **options: Unpack[WorkspaceOptions],
    ) -> ModelCatalogClient:
        return cls(ModelCatalog.model_validate(value), **options)

    @classmethod
    def from_json(
        cls,
        value: str | bytes,
        **options: Unpack[WorkspaceOptions],
    ) -> ModelCatalogClient:
        return cls(ModelCatalog.model_validate_json(value), **options)

    @classmethod
    def from_brotli(
        cls,
        value: bytes,
        *,
        decode: CatalogPayloadDecoder | None = None,
        **options: Unpack[WorkspaceOptions],
    ) -> ModelCatalogClient:
        decoder = decode or decode_catalog_payload
        return cls.from_json(decoder(value, "brotli"), **options)

    @classmethod
    def from_url(
        cls,
        url: str,
        *,
        fetch: CatalogFetch | None = None,
        decode: CatalogPayloadDecoder | None = None,
        **options: Unpack[WorkspaceOptions],
    ) -> ModelCatalogClient:
        _validate_model_serving_client(options)
        payload = (fetch or fetch_catalog)(url)
        client = cls._from_payload(payload, decode, **options)
        client._source = ModelCatalogSource("url", url)
        return client

    @classmethod
    def from_file(
        cls,
        path: str | os.PathLike[str],
        *,
        decode: CatalogPayloadDecoder | None = None,
        **options: Unpack[WorkspaceOptions],
    ) -> ModelCatalogClient:
        """Read a JSON or Brotli catalog file."""
        _validate_model_serving_client(options)
        resolved = Path(path).expanduser().resolve()
        client = cls._from_payload(resolved.read_bytes(), decode, **options)
        client._source = ModelCatalogSource("file", str(resolved))
        return client

    @classmethod
    def _from_payload(
        cls,
        payload: bytes,
        decode: CatalogPayloadDecoder | None = None,
        **options: Unpack[WorkspaceOptions],
    ) -> ModelCatalogClient:
        encoding: CatalogPayloadEncoding = (
            "json" if _looks_like_json(payload) else "brotli"
        )
        return cls.from_json(
            (decode or decode_catalog_payload)(payload, encoding), **options
        )

    @classmethod
    def from_published(
        cls,
        *,
        refresh: bool = False,
        url: str = PUBLISHED_CATALOG_URL,
        cache_directory: CatalogCacheDirectory | None = None,
        cache_ttl: float = PUBLISHED_CATALOG_CACHE_TTL,
        fetch: CatalogFetch | None = None,
        decode: CatalogPayloadDecoder | None = None,
        **options: Unpack[WorkspaceOptions],
    ) -> ModelCatalogClient:
        _validate_model_serving_client(options)
        payload = fetch_published_catalog(
            url,
            refresh=refresh,
            cache_directory=cache_directory,
            cache_ttl=cache_ttl,
            fetch=fetch,
        )
        client = cls._from_payload(payload, decode, **options)
        client._source = ModelCatalogSource("published", url)
        return client

    @property
    def source(self) -> ModelCatalogSource:
        """Where the public catalog was loaded from."""
        return self._source

    def catalog(self) -> ModelCatalog:
        """The effective catalog: public records plus accessible workspace endpoints."""
        return self._current().effective.catalog

    def effective_catalog(self) -> EffectiveModelCatalog:
        """Merged records with workspace refresh state, access, and field provenance."""
        return self._current().effective

    def workspace_status(self) -> WorkspaceRefresh:
        """Workspace refresh state of the served effective catalog."""
        return self._current().effective.workspace

    def is_accessible(self, model_id: str) -> bool:
        """True when the connected workspace listed ``model_id`` as an endpoint."""
        return self._current().effective.is_accessible(model_id)

    def invocation_route(
        self,
        identity: str,
        *,
        api_type: str | None = None,
        cloud: str | None = None,
    ) -> InvocationRoute | None:
        """Where to send a request for the model ``identity`` resolves to.

        With a workspace inventory (``current`` or ``stale``), the route comes from
        the workspace's endpoints for that model: Unity Gateway model services
        first, then serving endpoints, each by name; ``None`` when the workspace
        lists none that fits. Without one (``disabled`` or ``unavailable``), it
        comes from published availability (:func:`record_route`).
        """
        match = self.resolve(identity)
        if match is None:
            return None
        effective = self._current().effective
        record_id = match.record.id
        own = effective.endpoints.get(record_id)
        model_id = own.match.id if own is not None and own.match is not None else record_id
        if effective.workspace.status in (WorkspaceRefreshStatus.current, WorkspaceRefreshStatus.stale):
            precedence = {
                kind: position for position, kind in enumerate(WORKSPACE_OVERLAY_RULES.endpoint_kind_precedence)
            }
            candidates = sorted(
                (
                    endpoint
                    for endpoint in effective.endpoints.values()
                    if endpoint.name == record_id or (endpoint.match is not None and endpoint.match.id == model_id)
                ),
                key=lambda endpoint: (precedence.get(endpoint.kind, len(precedence)), endpoint.name),
            )
            for endpoint in candidates:
                if (route := endpoint_route(endpoint, api_type=api_type)) is not None:
                    return route
            return None
        record = effective.catalog.models.get(model_id) or match.record
        return record_route(record, api_type=api_type, cloud=cloud)

    def refresh_workspace(self) -> WorkspaceRefresh:
        """Refresh this workspace and principal's overlay now; failures are reported, not raised."""
        return self._current(force=True).effective.workspace

    def evict_workspace(self, *, all: bool = False) -> None:  # noqa: A002
        """Drop this workspace and principal's cached overlay, or every cached overlay with ``all``."""
        if self._workspace is not None:
            self._workspace.evict(all_entries=all)

    def close(self) -> None:
        """Wait for an in-flight workspace refresh."""
        if self._workspace is not None:
            self._workspace.settle()

    def __enter__(self) -> Self:
        return self

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        traceback: TracebackType | None,
    ) -> None:
        self.close()

    @property
    def schema_version(self) -> int:
        return self.public_catalog.schema_version

    @property
    def updated_at(self) -> datetime:
        return self.public_catalog.updated_at

    @property
    def size(self) -> int:
        return len(self.catalog().models)

    def search_index(self) -> CatalogSearchIndexPayload:
        return self._current().search_index.payload(
            catalog_schema_version=self.public_catalog.schema_version,
            updated_at=self.public_catalog.updated_at,
        )

    def get(self, identity: str) -> CatalogModelRecord | None:
        """The record an id, alias, or normalized identity resolves to; never fuzzy."""
        match = self.resolve(identity)
        return None if match is None else match.record

    def resolve(self, identity: str) -> CatalogIdentityMatch | None:
        """Resolve an id, alias, or normalized identity exactly; never fuzzy."""
        return self._current().identities.resolve(identity)

    def all(self) -> list[CatalogModelRecord]:
        """Every effective record, in catalog order."""
        return list(self._current().records)

    def query(
        self,
        expression: CatalogQuery | None = None,
        options: CatalogQueryOptions | Mapping[str, object] | None = None,
    ) -> list[CatalogModelRecord]:
        return query_catalog_records(self.all(), expression, options)

    def list(
        self,
        filters: CatalogFilters | Mapping[str, object] | None = None,
    ) -> list[CatalogModelRecord]:
        """Records matching ``filters``, ranked by ``query`` or sorted by name; 50 by default."""
        parsed = CatalogFilters.model_validate(filters or {})
        return self._list(self._current(), parsed)

    @staticmethod
    def _list(view: _CatalogView, parsed: CatalogFilters) -> list[CatalogModelRecord]:
        """Apply all filter policy to one captured catalog and access snapshot."""
        clauses: list[dict[str, object]] = []
        if parsed.status:
            clauses.append({"status": {"$in": parsed.status}})
        if parsed.model_type:
            clauses.append({"type": {"$in": parsed.model_type}})
        if parsed.publisher:
            clauses.append({"publisher": {"$in": parsed.publisher}})
        if parsed.family:
            clauses.append({"family": {"$in": parsed.family}})
        for task in parsed.task:
            clauses.append({"tasks": {"$contains": task}})
        for capability in parsed.capability:
            field = capability.replace("-", "_")
            clauses.append(
                {
                    "capabilities": {
                        field: (
                            {"$ne": None}
                            if capability == "reasoning"
                            else {"$eq": True}
                        )
                    }
                }
            )
        expression: dict[str, object] = (
            {}
            if not clauses
            else clauses[0]
            if len(clauses) == 1
            else {"$and": clauses}
        )
        records = query_catalog_records(list(view.records), expression)
        if parsed.id:
            allowed = {match.record.id for identity in parsed.id
                       if (match := view.identities.resolve(identity)) is not None}
            # A public identity can allow a workspace route serving that model.
            records = [record for record in records if record.id in allowed or (
                (endpoint := view.effective.endpoints.get(record.id)) is not None
                and endpoint.match is not None and endpoint.match.id in allowed
            )]
        records = [record for record in records if (
            (parsed.cloud is None or (
                parsed.cloud in record.availability and record.availability[parsed.cloud].status == "active"
            )) and all(any(
                item.tier == tier
                for item in record.tiers or []
            ) for tier in parsed.tier)
        )]
        if parsed.query:
            return [
                result.record
                for result in view.search_index.search(
                    parsed.query,
                    limit=parsed.limit,
                    record_ids={record.id for record in records},
                )
            ]
        records.sort(key=lambda record: (record.name.casefold(), record.id.casefold()))
        return records if parsed.limit is None else records[: parsed.limit]

    def stream(
        self,
        filters: CatalogFilters | Mapping[str, object] | None = None,
    ) -> Iterator[CatalogModelRecord]:
        """Iterate the records :meth:`list` returns."""
        yield from self.list(filters)

    def selection(self, filters: CatalogFilters | Mapping[str, object] | None = None) -> SelectionFeed:
        """Selection buckets recomputed after live access and candidate restrictions."""
        supplied = (
            filters.model_dump(by_alias=True, exclude_unset=True)
            if isinstance(filters, CatalogFilters) else dict(filters or {})
        )
        parsed = CatalogFilters.model_validate({"status": ["active"], "limit": None, **supplied})
        # Tier and result limits select the output; they must never change the
        # candidate pool used to calculate the requested tier's thresholds.
        view = self._current()
        effective = view.effective
        access = None if effective.workspace.status == "disabled" else {
            name: endpoint.match.id if endpoint.match else None
            for name, endpoint in effective.endpoints.items()
            if endpoint.state != "NOT_READY"
        }
        restricted = access is not None or any((
            parsed.id, parsed.family, parsed.publisher, parsed.model_type, parsed.task,
            parsed.capability, parsed.cloud, parsed.query,
        ))
        records = self._list(view, parsed.model_copy(update={"tier": [], "limit": None}))
        feed = build_selection_feed(
            effective.catalog, records, accessible=access, recalculate=restricted,
            evaluated_at=effective.workspace.refreshed_at or effective.catalog.updated_at,
            public_catalog=self.public_catalog,
        )
        output = [(key, model) for key, model in feed.models.items() if all(
            any(member.tier == tier for member in model.tiers or []) for tier in parsed.tier
        )]
        feed.models = dict(output if parsed.limit is None else output[:parsed.limit])
        return feed

    def search(
        self,
        query: str,
        limit: int | None = 50,
    ) -> list[CatalogSearchResult]:
        return self._current().search_index.search(query, limit=limit)


def create_model_catalog_client(
    source: ModelCatalogSourceInput | None = None,
    *,
    model_serving_client: ModelServingClientOption | None = None,
    workspace_cache: WorkspaceCacheOptions | None = None,
    fetch: CatalogFetch | None = None,
) -> ModelCatalogClient:
    """Create a catalog client from any source.

    ``None`` loads the published catalog (or the file named by ``DBX_MODEL_CATALOG_PATH``), an
    ``http(s)`` URL downloads one, a path reads a JSON or Brotli file, ``bytes`` are JSON or
    Brotli, and a :class:`ModelCatalog` (or mapping) is used as is. ``ws://`` and ``wss://``
    sources are Node-only. With ``model_serving_client`` every read serves the
    workspace-effective catalog, whatever the source.
    """
    options: WorkspaceOptions = {
        "model_serving_client": model_serving_client,
        "workspace_cache": workspace_cache,
    }
    if source is None:
        configured = os.environ.get("DBX_MODEL_CATALOG_PATH", "").strip()
        if configured:
            return ModelCatalogClient.from_file(configured, **options)
        return ModelCatalogClient.from_published(fetch=fetch, **options)
    if isinstance(source, (bytes, bytearray)):
        _validate_model_serving_client(options)
        return ModelCatalogClient._from_payload(bytes(source), **options)
    if isinstance(source, (ModelCatalog, Mapping)):
        return ModelCatalogClient.from_catalog(source, **options)
    location = os.fspath(source)
    scheme = location.split(":", 1)[0].lower() if "://" in location else ""
    if scheme in {"ws", "wss"}:
        raise ValueError(
            "WebSocket catalog sources are only supported by the Node client; "
            "pass an http(s) URL, a file path, bytes, or a ModelCatalog"
        )
    if scheme in {"http", "https"}:
        return ModelCatalogClient.from_url(location, fetch=fetch, **options)
    return ModelCatalogClient.from_file(location, **options)


def fetch_catalog(url: str) -> bytes:
    with urlopen(url) as response:
        return response.read()


def fetch_published_catalog(
    url: str = PUBLISHED_CATALOG_URL,
    *,
    refresh: bool = False,
    cache_directory: CatalogCacheDirectory | None = None,
    cache_ttl: float = PUBLISHED_CATALOG_CACHE_TTL,
    fetch: CatalogFetch | None = None,
) -> bytes:
    loader = fetch or fetch_catalog
    with Cache(published_catalog_cache_directory(cache_directory)) as cache:
        cached_fetch = cache.memoize(
            name="dbx-model-catalog.published-catalog",
            expire=cache_ttl,
            tag="published-catalog",
        )(loader)
        if refresh:
            cache.delete(cached_fetch.__cache_key__(url), retry=True)
        return cached_fetch(url)


def published_catalog_cache_directory(
    directory: CatalogCacheDirectory | None = None,
) -> Path:
    if directory is not None:
        return Path(directory)
    return user_cache_path("dbx-model-catalog") / "published-catalog"


def _validate_model_serving_client(options: WorkspaceOptions) -> None:
    """Reject an unusable ``model_serving_client`` before any download."""
    if (source := options.get("model_serving_client")) is not None:
        ModelServingConnector.from_option(source)


def _catalog_records(catalog: ModelCatalog) -> list[CatalogModelRecord]:
    return [
        CatalogModelRecord(id=model_id, **model.model_dump())
        for model_id, model in catalog.models.items()
    ]


def decode_catalog_payload(payload: bytes, encoding: CatalogPayloadEncoding) -> str:
    decoded = payload if encoding == "json" else brotli.decompress(payload)
    return decoded.decode("utf-8")


def _looks_like_json(payload: bytes) -> bool:
    return payload.lstrip().startswith(b"{")


__all__ = [
    "CatalogCacheDirectory",
    "CatalogFetch",
    "CatalogPayloadDecoder",
    "CatalogPayloadEncoding",
    "ModelCatalogClient",
    "ModelCatalogSource",
    "ModelCatalogSourceInput",
    "ModelCatalogSourceKind",
    "create_model_catalog_client",
    "PUBLISHED_CATALOG_BASE_URL",
    "WorkspaceOptions",
    "PUBLISHED_CATALOG_CACHE_TTL",
    "PUBLISHED_CATALOG_URL",
    "decode_catalog_payload",
    "fetch_catalog",
    "fetch_published_catalog",
    "published_catalog_cache_directory",
]
