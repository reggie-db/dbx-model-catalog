"""The ``model_serving_client`` option and the workspace overlay cache.

A catalog client accepts at most one ``model_serving_client``: an existing
``databricks.sdk.WorkspaceClient``, a static :class:`ModelServingConnection` (or
mapping), or a zero-argument callable returning one. The client normalizes it
once, internally, into a ``ModelServingConnector``. The SDK is never imported
here; an injected client is used through its ``config`` and ``api_client`` only.

Overlays (normalized endpoint inventories, never credentials) are cached in
``diskcache`` under a key built from the workspace identity, the effective
contract version, and a SHA-256 hash of the principal's SCIM id or user name.
When the principal cannot be determined, the overlay stays in the client session.
"""

from __future__ import annotations

import hashlib
import json
import re
import threading
from collections.abc import Callable, Mapping
from contextlib import nullcontext
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, ClassVar, Literal, Protocol, TypeAlias
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import Request, urlopen

from diskcache import Cache
from platformdirs import user_cache_path
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field

from .effective import (
    EFFECTIVE_CATALOG_CONTRACT_VERSION,
    WorkspaceRefresh,
    WorkspaceRefreshStatus,
)
from .serving_endpoints import WorkspaceEndpoint, normalize_serving_endpoints
from .workspace_rules import WORKSPACE_OVERLAY_RULES

WORKSPACE_REFRESH_INTERVAL = WORKSPACE_OVERLAY_RULES.cache.refresh_interval_seconds
WORKSPACE_STALE_TTL = WORKSPACE_OVERLAY_RULES.cache.stale_ttl_seconds
WORKSPACE_CACHE_NAMESPACE = "dbx-model-catalog.workspace-overlay"


class ModelServingConnection(BaseModel):
    """Workspace host (bare host or workspace URL) and request headers."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    host: str = Field(min_length=1)
    headers: Mapping[str, str] = Field(default_factory=dict, repr=False)


ModelServingConnectionGenerator: TypeAlias = Callable[
    [], ModelServingConnection | Mapping[str, Any]
]


class WorkspaceClientLike(Protocol):
    """The ``databricks.sdk.WorkspaceClient`` surface the catalog uses."""

    @property
    def config(self) -> Any: ...

    @property
    def api_client(self) -> Any: ...


ModelServingClientOption: TypeAlias = (
    WorkspaceClientLike
    | ModelServingConnection
    | Mapping[str, Any]
    | ModelServingConnectionGenerator
)
"""Every form ``model_serving_client`` accepts."""


@dataclass(frozen=True)
class WorkspaceCacheOptions:
    """Workspace overlay refresh and persistence settings."""

    refresh_interval: float = WORKSPACE_REFRESH_INTERVAL
    stale_ttl: float = WORKSPACE_STALE_TTL
    directory: str | Path | None = None
    persistent: bool = True


class CachedWorkspaceOverlay(BaseModel):
    """Persisted overlay payload: a normalized endpoint inventory and its fetch time."""

    model_config = ConfigDict(extra="forbid")

    fetched_at: AwareDatetime
    endpoints: list[WorkspaceEndpoint]


def workspace_identity(host: str, headers: Mapping[str, str] | None = None) -> str:
    """Resolve the non-secret workspace identity used in cache keys.

    Order: a workspace id from the first configured header present
    (case-insensitive); else from a host pattern or query parameter; else the
    lowercase host plus any non-root path. Ids are ``id:<value>``; hosts are
    ``host:<host[:port][/path]>``.
    """
    rules = WORKSPACE_OVERLAY_RULES.workspace_identity
    lowered = {name.lower(): value for name, value in (headers or {}).items()}
    for name in rules.header_names:
        if (value := str(lowered.get(name.lower()) or "").strip()):
            return f"id:{value}"
    url = _workspace_url(host)
    hostname = (url.hostname or "").lower()
    for pattern in rules.host_patterns:
        if match := re.match(pattern, hostname):
            return f"id:{match.group(1)}"
    query = parse_qs(url.query)
    for name in rules.query_parameters:
        if values := [value.strip() for value in query.get(name, []) if value.strip()]:
            return f"id:{values[0]}"
    port = f":{url.port}" if url.port else ""
    path = url.path.rstrip("/")
    return f"host:{hostname}{port}{path}"


def workspace_base_url(host: str) -> str:
    """API base URL for a bare host or workspace URL; query and fragment are dropped."""
    url = _workspace_url(host)
    port = f":{url.port}" if url.port else ""
    return f"{url.scheme}://{(url.hostname or '').lower()}{port}{url.path.rstrip('/')}"


def principal_hash(principal: str) -> str:
    """SHA-256 hex digest of a non-secret principal identity."""
    return hashlib.sha256(principal.encode("utf-8")).hexdigest()


def workspace_cache_key(workspace: str, principal: str) -> str:
    """Persistent cache key: namespace, contract version, workspace, hashed principal."""
    return json.dumps(
        [
            WORKSPACE_CACHE_NAMESPACE,
            EFFECTIVE_CATALOG_CONTRACT_VERSION,
            workspace,
            principal_hash(principal),
        ],
        separators=(",", ":"),
    )


def workspace_cache_directory(directory: str | Path | None = None) -> Path:
    if directory is not None:
        return Path(directory)
    return user_cache_path("dbx-model-catalog") / "workspace-overlay"


def clear_workspace_overlay_cache(directory: str | Path | None = None) -> None:
    """Delete every persisted workspace overlay in ``directory``."""
    with Cache(workspace_cache_directory(directory)) as cache:
        cache.clear(retry=True)


WorkspaceGet: TypeAlias = Callable[[str, Mapping[str, str] | None], Any]
"""Raw-JSON GET of a workspace REST path with optional query parameters."""


def principal_identity(user: Any) -> str | None:
    """Non-secret principal identity (SCIM ``id``, else ``userName``) from a SCIM ``Me`` body."""
    if not isinstance(user, Mapping):
        return None
    for field in WORKSPACE_OVERLAY_RULES.principal.fields:
        if isinstance(value := user.get(field), str | int) and str(value).strip():
            return str(value).strip()
    return None


@dataclass(frozen=True)
class WorkspaceSnapshot:
    """One refresh attempt's resolved workspace and request function."""

    workspace: str
    get: WorkspaceGet

    def principal(self) -> str | None:
        """SCIM ``id`` or ``userName`` of the caller, or ``None`` when unavailable."""
        try:
            body = self.get(WORKSPACE_OVERLAY_RULES.principal.path, None)
        except Exception:
            return None
        return principal_identity(body)

    def listing(self) -> dict[str, list[Any]]:
        """Both workspace inventories: every Serving Endpoints page and every model service page.

        Both sources are always listed, because each can report fields the other
        lacks. A Serving Endpoints failure fails the refresh. Model services are
        listed per configured parent; a parent that fails (Unity Gateway
        unavailable, or no ``USE SCHEMA``) contributes no services.
        """
        endpoints = self._pages(WORKSPACE_OVERLAY_RULES.serving_endpoints_path, "endpoints", {})
        services: list[Any] = []
        for parent in WORKSPACE_OVERLAY_RULES.model_services.parents:
            try:
                services.extend(
                    self._pages(
                        WORKSPACE_OVERLAY_RULES.model_services.path,
                        "model_services",
                        {"parent": parent, **WORKSPACE_OVERLAY_RULES.model_services.query},
                    )
                )
            except Exception:
                continue
        return {"endpoints": endpoints, "model_services": services}

    def _pages(self, path: str, key: str, query: Mapping[str, str]) -> list[Any]:
        """Follow ``next_page_token`` until it is absent or repeats."""
        items: list[Any] = []
        seen: set[str] = set()
        token: str | None = None
        while True:
            params = {**query, **({} if token is None else {"page_token": token})}
            page = self.get(path, params or None)
            if not isinstance(page, Mapping):
                raise TypeError(f"{path} response is not a JSON object")
            values = page.get(key)
            items.extend(values if isinstance(values, list) else [])
            token = page.get("next_page_token")
            if not isinstance(token, str) or not token or token in seen:
                return items
            seen.add(token)

    def endpoints(self) -> list[WorkspaceEndpoint]:
        return normalize_serving_endpoints(self.listing())


class ModelServingConnector:
    """Internal normalization of one ``model_serving_client`` option.

    Each refresh takes one :meth:`snapshot`: a generator is called once, and that
    host and those headers serve the SCIM ``Me`` and Serving Endpoints requests.
    It never resolves profiles.
    """

    __slots__ = ("_connect", "kind")

    def __init__(
        self,
        connect: Callable[[], WorkspaceSnapshot],
        *,
        kind: Literal["workspace_client", "connection", "generator"],
    ) -> None:
        self._connect = connect
        self.kind = kind

    def snapshot(self) -> WorkspaceSnapshot:
        """Resolve the workspace and transport for one refresh attempt."""
        return self._connect()

    @classmethod
    def from_option(cls, source: ModelServingClientOption) -> ModelServingConnector:
        """Normalize a ``WorkspaceClient``, connection value or mapping, or connection generator.

        A static connection without a host fails here; a generator's value
        without a host fails that refresh. Anything else raises ``TypeError``
        naming the supported forms.
        """
        if hasattr(source, "api_client") and hasattr(source, "config"):
            client = source
            return cls(lambda: _sdk_snapshot(client), kind="workspace_client")  # type: ignore[arg-type]
        if isinstance(source, ModelServingConnection | Mapping):
            value = _connection(source)
            return cls(lambda: _connection_snapshot(value), kind="connection")
        if callable(source):
            generator = source
            return cls(
                lambda: _connection_snapshot(_connection(generator())),  # type: ignore[arg-type]
                kind="generator",
            )
        raise TypeError(
            "model_serving_client must be a databricks.sdk.WorkspaceClient, a "
            "ModelServingConnection (host and headers) or mapping, or a zero-argument "
            f"callable returning one; got {type(source).__name__}"
        )


class WorkspaceOverlayStore:
    """Persistent overlay entries with per-key locks for coalesced refreshes."""

    _locks: ClassVar[dict[str, threading.Lock]] = {}
    _locks_guard = threading.Lock()

    def __init__(self, options: WorkspaceCacheOptions) -> None:
        self.options = options
        self.directory = workspace_cache_directory(options.directory)

    @classmethod
    def lock(cls, key: str) -> threading.Lock:
        with cls._locks_guard:
            return cls._locks.setdefault(key, threading.Lock())

    def get(self, key: str) -> CachedWorkspaceOverlay | None:
        with Cache(self.directory) as cache:
            value = cache.get(key, retry=True)
        if not isinstance(value, str):
            return None
        try:
            return CachedWorkspaceOverlay.model_validate_json(value)
        except ValueError:
            return None

    def set(self, key: str, overlay: CachedWorkspaceOverlay) -> None:
        with Cache(self.directory) as cache:
            cache.set(
                key,
                overlay.model_dump_json(),
                expire=self.options.stale_ttl,
                retry=True,
            )

    def delete(self, key: str) -> None:
        with Cache(self.directory) as cache:
            cache.delete(key, retry=True)

    def clear(self) -> None:
        with Cache(self.directory) as cache:
            cache.clear(retry=True)


class WorkspaceOverlaySession:
    """One client's workspace overlay: refresh schedule, cache use, and failure state.

    A refresh is attempted when none has been attempted within the refresh
    interval (or on ``load(force=True)``). It reuses a fresh persistent entry
    written by another client, otherwise fetches the inventory under a per-key
    lock so concurrent loads share one request. A failed refresh serves the
    newest eligible entry (at most ``stale_ttl`` old) as stale, or reports the
    workspace unavailable with no endpoints.
    """

    def __init__(
        self,
        model_serving: ModelServingConnector,
        options: WorkspaceCacheOptions | None = None,
    ) -> None:
        self.options = options or WorkspaceCacheOptions()
        self._model_serving = model_serving
        self._store = WorkspaceOverlayStore(self.options) if self.options.persistent else None
        self._lock = threading.Lock()
        self._entry: CachedWorkspaceOverlay | None = None
        self._key: str | None = None
        self._workspace: str | None = None
        self._refresh: WorkspaceRefresh | None = None

    def load(
        self, *, force: bool = False
    ) -> tuple[list[WorkspaceEndpoint] | None, WorkspaceRefresh]:
        """Return the served endpoints (``None`` when unavailable) and refresh state."""
        with self._lock:
            now = utcnow()
            if not force and self._refresh is not None and self._refresh.attempted_at and (
                (now - self._refresh.attempted_at).total_seconds()
                < self.options.refresh_interval
            ):
                return self._served()
            try:
                snapshot = self._model_serving.snapshot()
            except Exception as error:
                return self._failed(error, now, self._workspace, None)
            principal = snapshot.principal()
            key = (
                workspace_cache_key(snapshot.workspace, principal)
                if principal and self._store is not None
                else None
            )
            if snapshot.workspace != self._workspace or key not in (None, self._key):
                self._entry = None
            self._workspace, self._key = snapshot.workspace, key
            with WorkspaceOverlayStore.lock(key) if key else nullcontext():
                cached = self._store.get(key) if key and self._store else None
                if cached is not None and (
                    cached.fetched_at > now
                    or (
                        not force
                        and (now - cached.fetched_at).total_seconds()
                        < self.options.refresh_interval
                    )
                ):
                    return self._succeeded(cached, now)
                try:
                    endpoints = snapshot.endpoints()
                except Exception as error:
                    return self._failed(error, now, snapshot.workspace, cached)
                entry = CachedWorkspaceOverlay(fetched_at=utcnow(), endpoints=endpoints)
                if key and self._store is not None:
                    self._store.set(key, entry)
                return self._succeeded(entry, now)

    def settle(self) -> None:
        """Wait for a load in progress on another thread."""
        with self._lock:
            pass

    def evict(self, *, all_entries: bool = False) -> None:
        """Forget this session's overlay and delete its persistent entry (or all entries)."""
        with self._lock:
            if self._store is not None:
                if all_entries:
                    self._store.clear()
                elif self._key:
                    self._store.delete(self._key)
            self._entry = self._key = self._refresh = None

    def _served(self) -> tuple[list[WorkspaceEndpoint] | None, WorkspaceRefresh]:
        assert self._refresh is not None
        endpoints = (
            None
            if self._refresh.status is WorkspaceRefreshStatus.unavailable or self._entry is None
            else self._entry.endpoints
        )
        return endpoints, self._refresh

    def _succeeded(
        self, entry: CachedWorkspaceOverlay, now: datetime
    ) -> tuple[list[WorkspaceEndpoint] | None, WorkspaceRefresh]:
        self._entry = entry
        self._refresh = WorkspaceRefresh(
            status=WorkspaceRefreshStatus.current,
            workspace=self._workspace,
            persistent=self._key is not None,
            refreshed_at=entry.fetched_at,
            attempted_at=now,
            age_seconds=max(0.0, (now - entry.fetched_at).total_seconds()),
        )
        return self._served()

    def _failed(
        self,
        error: Exception,
        now: datetime,
        workspace: str | None,
        cached: CachedWorkspaceOverlay | None,
    ) -> tuple[list[WorkspaceEndpoint] | None, WorkspaceRefresh]:
        candidates = [entry for entry in (self._entry, cached) if entry is not None]
        fallback = max(candidates, key=lambda entry: entry.fetched_at, default=None)
        if fallback is not None and (
            (now - fallback.fetched_at).total_seconds() > self.options.stale_ttl
        ):
            fallback = None
        self._entry = fallback
        self._refresh = WorkspaceRefresh(
            status=(
                WorkspaceRefreshStatus.stale
                if fallback is not None
                else WorkspaceRefreshStatus.unavailable
            ),
            workspace=workspace,
            persistent=fallback is not None and self._key is not None,
            refreshed_at=fallback.fetched_at if fallback else None,
            attempted_at=now,
            age_seconds=(
                max(0.0, (now - fallback.fetched_at).total_seconds()) if fallback else None
            ),
            error=f"{type(error).__name__}: {error}",
        )
        return self._served()


def utcnow() -> datetime:
    return datetime.now(UTC)


def _workspace_url(host: str):
    value = host.strip()
    return urlsplit(value if "://" in value else f"https://{value}")


def _connection(value: ModelServingConnection | Mapping[str, Any]) -> ModelServingConnection:
    return (
        value
        if isinstance(value, ModelServingConnection)
        else ModelServingConnection.model_validate(value)
    )


def _connection_snapshot(connection: ModelServingConnection) -> WorkspaceSnapshot:
    base = workspace_base_url(connection.host)
    headers = {"Accept": "application/json", **dict(connection.headers)}

    def get(path: str, query: Mapping[str, str] | None) -> Any:
        url = f"{base}{path}" + (f"?{urlencode(query)}" if query else "")
        with urlopen(Request(url, headers=headers)) as response:
            return json.loads(response.read() or b"{}")

    return WorkspaceSnapshot(workspace_identity(connection.host, connection.headers), get)


def _sdk_snapshot(client: WorkspaceClientLike) -> WorkspaceSnapshot:
    config = client.config
    headers = config.authenticate() if callable(getattr(config, "authenticate", None)) else {}

    def get(path: str, query: Mapping[str, str] | None) -> Any:
        if query:
            return client.api_client.do("GET", path, query=dict(query))
        return client.api_client.do("GET", path)

    return WorkspaceSnapshot(workspace_identity(str(config.host), headers or {}), get)


__all__ = [
    "CachedWorkspaceOverlay",
    "WORKSPACE_CACHE_NAMESPACE",
    "WORKSPACE_REFRESH_INTERVAL",
    "WORKSPACE_STALE_TTL",
    "ModelServingClientOption",
    "ModelServingConnection",
    "ModelServingConnectionGenerator",
    "WorkspaceCacheOptions",
    "WorkspaceClientLike",
    "WorkspaceOverlaySession",
    "WorkspaceOverlayStore",
    "WorkspaceSnapshot",
    "clear_workspace_overlay_cache",
    "principal_hash",
    "principal_identity",
    "workspace_base_url",
    "workspace_cache_directory",
    "workspace_cache_key",
    "workspace_identity",
]
