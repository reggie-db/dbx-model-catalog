from __future__ import annotations

import io
import json
import re
import shutil
import subprocess
import sys
import threading
import time
import types
import zipfile
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlencode, urlsplit

import pytest
from pydantic import ValidationError

import dbx_model_catalog.workspace as workspace_module
from dbx_model_catalog import (
    ModelCatalog,
    ModelCatalogClient,
    ModelServingConnection,
    WorkspaceCacheOptions,
    WorkspaceRefreshStatus,
)
from dbx_model_catalog.workspace import ModelServingConnector, workspace_cache_key

FIXTURES = Path(__file__).resolve().parents[4] / "fixtures" / "workspace-overlay"
ENDPOINTS_PATH = "/api/2.0/serving-endpoints"
MODEL_SERVICES_PATH = "/api/2.1/unity-catalog/model-services"
MODEL_SERVICES_QUERY = "parent=schemas%2Fsystem.ai&view=FULL"
ME_PATH = "/api/2.0/preview/scim/v2/Me"
PRIVATE = json.loads((FIXTURES / "cases" / "unpublished" / "serving-endpoints.json").read_text())
HOST = "https://adb-1234567890123456.7.azuredatabricks.net"


@pytest.fixture
def public() -> ModelCatalog:
    return ModelCatalog.model_validate_json((FIXTURES / "public-catalog.json").read_text())


@pytest.fixture
def clock(monkeypatch: pytest.MonkeyPatch) -> list[datetime]:
    now = [datetime(2026, 12, 3, 18, tzinfo=UTC)]
    monkeypatch.setattr(workspace_module, "utcnow", lambda: now[0])
    return now


@pytest.fixture
def cache(tmp_path: Path) -> WorkspaceCacheOptions:
    return WorkspaceCacheOptions(directory=tmp_path / "overlay")


class FakeWorkspace:
    """In-process Serving Endpoints and SCIM API keyed by bearer token."""

    def __init__(self, principals: dict[str, str] | None = None) -> None:
        self.principals = principals or {"token-a": "user-a"}
        self.endpoints: Any = PRIVATE
        self.model_services: Any = {"model_services": []}
        self.requests: list[tuple[str, dict[str, str]]] = []
        self.delay = 0.0

    def respond(self, url: str, headers: dict[str, str]) -> Any:
        path = re.sub(r"^https://[^/]+", "", url).split("?", 1)[0]
        self.requests.append((url, headers))
        token = headers.get("Authorization", "").removeprefix("Bearer ")
        if path == ME_PATH:
            if token not in self.principals:
                raise HTTPError(url, 401, "Unauthorized", {}, None)  # type: ignore[arg-type]
            return {"id": self.principals[token], "userName": f"{token}@example.com"}
        if path == ENDPOINTS_PATH:
            time.sleep(self.delay)
            if isinstance(self.endpoints, Exception):
                raise self.endpoints
            if isinstance(self.endpoints, list):
                token = parse_qs(urlsplit(url).query).get("page_token", ["0"])[0]
                return self.endpoints[int(token)]
            return self.endpoints
        if path == MODEL_SERVICES_PATH:
            if isinstance(self.model_services, Exception):
                raise self.model_services
            return self.model_services
        raise AssertionError(f"unexpected request {url}")

    def count(self, path: str) -> int:
        return sum(1 for url, _ in self.requests if url.endswith(path))


@pytest.fixture
def server(monkeypatch: pytest.MonkeyPatch) -> FakeWorkspace:
    fake = FakeWorkspace({"token-a": "user-a", "token-b": "user-b"})

    def urlopen(request: Any) -> Any:
        headers = dict(request.header_items())
        return io.BytesIO(json.dumps(fake.respond(request.full_url, headers)).encode())

    monkeypatch.setattr(workspace_module, "urlopen", urlopen)
    return fake


class FakeSdkClient:
    """Duck-typed ``databricks.sdk.WorkspaceClient`` over a :class:`FakeWorkspace`."""

    def __init__(self, fake: FakeWorkspace, token: str = "token-a", host: str = HOST) -> None:
        headers = {"Authorization": f"Bearer {token}"}
        self.config = types.SimpleNamespace(host=host, authenticate=lambda: dict(headers))
        self.calls: list[tuple[str, str, dict[str, str] | None]] = []

        def do(method: str, path: str, query: dict[str, str] | None = None) -> Any:
            self.calls.append((method, path, query))
            suffix = f"?{urlencode(query)}" if query else ""
            return fake.respond(f"{host}{path}{suffix}", headers)

        self.api_client = types.SimpleNamespace(do=do)


def context(token: str = "token-a", host: str = HOST) -> ModelServingConnection:
    return ModelServingConnection(host=host, headers={"Authorization": f"Bearer {token}"})


def test_public_only_client_makes_no_workspace_request(
    public: ModelCatalog, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(workspace_module, "urlopen", pytest.fail)
    client = ModelCatalogClient(public)
    assert client.workspace_status().status is WorkspaceRefreshStatus.disabled
    assert client.catalog() is public
    assert client.search("gpt", limit=1)
    assert "databricks.sdk" not in sys.modules


def test_model_serving_client_normalizes_each_supported_form(server: FakeWorkspace) -> None:
    assert ModelServingConnector.from_option(FakeSdkClient(server)).kind == "workspace_client"
    assert ModelServingConnector.from_option(context()).kind == "connection"
    assert ModelServingConnector.from_option({"host": HOST, "headers": {}}).kind == "connection"
    assert ModelServingConnector.from_option(context).kind == "generator"
    snapshot = ModelServingConnector.from_option(context()).snapshot()
    assert snapshot.workspace == "id:1234567890123456"
    assert snapshot.principal() == "user-a"
    assert [endpoint.name for endpoint in snapshot.endpoints()] == sorted(
        endpoint["name"] for endpoint in PRIVATE["endpoints"]
    )


def test_connection_forms_are_validated_before_requests(
    public: ModelCatalog, server: FakeWorkspace
) -> None:
    with pytest.raises(ValidationError):
        ModelCatalogClient(public, model_serving_client={"headers": {"Authorization": "Bearer x"}})
    with pytest.raises(ValidationError):
        ModelServingConnection(host="", headers={})
    for unsupported in (42, object(), "adb-1.2.azuredatabricks.net"):
        with pytest.raises(TypeError, match=r"WorkspaceClient, a ModelServingConnection .* callable"):
            ModelCatalogClient(public, model_serving_client=unsupported)  # type: ignore[arg-type]
    with pytest.raises(ValidationError):
        ModelCatalogClient.from_url(
            "https://example.invalid/catalog.json",
            fetch=pytest.fail,
            model_serving_client={"host": ""},
        )
    assert server.requests == []


def test_connection_and_sdk_listings_follow_next_page_token(server: FakeWorkspace) -> None:
    first, second = PRIVATE["endpoints"][:1], PRIVATE["endpoints"][1:]
    server.endpoints = [
        {"endpoints": first, "next_page_token": "1"},
        {"endpoints": second, "next_page_token": "1"},
    ]
    listing = ModelServingConnector.from_option(context()).snapshot().listing()
    assert listing == {"endpoints": [*first, *second], "model_services": []}
    urls = [url for url, _ in server.requests]
    assert urls == [
        f"{HOST}{ENDPOINTS_PATH}",
        f"{HOST}{ENDPOINTS_PATH}?page_token=1",
        f"{HOST}{MODEL_SERVICES_PATH}?{MODEL_SERVICES_QUERY}",
    ]
    sdk = FakeSdkClient(server)
    assert ModelServingConnector.from_option(sdk).snapshot().listing() == listing
    assert sdk.calls == [
        ("GET", ENDPOINTS_PATH, None),
        ("GET", ENDPOINTS_PATH, {"page_token": "1"}),
        ("GET", MODEL_SERVICES_PATH, {"parent": "schemas/system.ai", "view": "FULL"}),
    ]


def test_workspace_id_header_is_the_workspace_identity(
    public: ModelCatalog, server: FakeWorkspace, cache: WorkspaceCacheOptions, clock: list[datetime]
) -> None:
    client = ModelCatalogClient(
        public,
        model_serving_client=ModelServingConnection(
            host="https://dbc-a1b2c3d4-e5f6.cloud.databricks.com",
            headers={"Authorization": "Bearer token-a", "X-Databricks-Workspace-Id": "246"},
        ),
        workspace_cache=cache,
    )
    assert client.workspace_status().workspace == "id:246"


def test_static_context_sends_headers_and_includes_private_models(
    public: ModelCatalog, server: FakeWorkspace, cache: WorkspaceCacheOptions, clock: list[datetime]
) -> None:
    client = ModelCatalogClient(
        public,
        model_serving_client=ModelServingConnection(
            host=f"{HOST}/?o=1234567890123456", headers={"Authorization": "Bearer token-a"}
        ),
        workspace_cache=cache,
    )
    assert server.requests == []
    assert client.get("databricks-gpt-6-3") is not None
    assert client.resolve("system.ai.gpt-6-3").record.id == "databricks-gpt-6-3"  # type: ignore[union-attr]
    assert client.search("gpt 6.3", limit=1)[0].record.id == "databricks-gpt-6-3"
    assert "databricks-gpt-6-3" in {r.id for r in client.list({"capability": ["tools"], "limit": None})}
    assert client.is_accessible("databricks-gpt-6-3")
    assert not client.is_accessible("databricks-claude-sonnet-4-5")
    status = client.workspace_status()
    assert (status.status, status.workspace, status.persistent) == (
        WorkspaceRefreshStatus.current, "id:1234567890123456", True
    )
    urls = [url for url, _ in server.requests]
    assert urls == [
        f"{HOST}{ME_PATH}",
        f"{HOST}{ENDPOINTS_PATH}",
        f"{HOST}{MODEL_SERVICES_PATH}?{MODEL_SERVICES_QUERY}",
    ]
    assert all(headers["Authorization"] == "Bearer token-a" for _, headers in server.requests)


def test_generator_runs_each_refresh_and_reports_missing_host(
    public: ModelCatalog, server: FakeWorkspace, cache: WorkspaceCacheOptions, clock: list[datetime]
) -> None:
    tokens = iter(["token-a", "token-b"])
    contexts: list[Any] = []

    def generate() -> Any:
        if not contexts:
            contexts.append(context(next(tokens)))
        elif len(contexts) == 1:
            contexts.append(context(next(tokens)))
        else:
            contexts.append({"headers": {"Authorization": "Bearer token-a"}})
        return contexts[-1]

    client = ModelCatalogClient(public, model_serving_client=generate, workspace_cache=cache)
    assert client.is_accessible("databricks-gpt-6-3")
    clock[0] += timedelta(minutes=5)
    assert client.refresh_workspace().status is WorkspaceRefreshStatus.current
    assert [headers["Authorization"] for _, headers in server.requests[-2:]] == [
        "Bearer token-b", "Bearer token-b"
    ]
    clock[0] += timedelta(minutes=5)
    failed = client.refresh_workspace()
    assert failed.status is WorkspaceRefreshStatus.stale
    assert failed.error is not None and failed.error.startswith("ValidationError")
    assert len(contexts) == 3


def test_injected_sdk_client_is_reused(
    public: ModelCatalog, cache: WorkspaceCacheOptions, clock: list[datetime]
) -> None:
    fake = FakeWorkspace()
    sdk = FakeSdkClient(fake)
    client = ModelCatalogClient(public, model_serving_client=sdk, workspace_cache=cache)
    assert client.is_accessible("databricks-gpt-5-2")
    assert fake.count(ENDPOINTS_PATH) == 1
    assert client.workspace_status().workspace == "id:1234567890123456"


def test_refresh_interval_and_targeted_refresh(
    public: ModelCatalog, server: FakeWorkspace, cache: WorkspaceCacheOptions, clock: list[datetime]
) -> None:
    client = ModelCatalogClient(public, model_serving_client=context(), workspace_cache=cache)
    client.list()
    clock[0] += timedelta(minutes=4, seconds=59)
    client.list()
    assert server.count(ENDPOINTS_PATH) == 1
    clock[0] += timedelta(seconds=1)
    client.list()
    assert server.count(ENDPOINTS_PATH) == 2
    client.refresh_workspace()
    assert server.count(ENDPOINTS_PATH) == 3


def test_concurrent_clients_share_one_refresh(
    public: ModelCatalog, cache: WorkspaceCacheOptions, clock: list[datetime]
) -> None:
    fake = FakeWorkspace()
    fake.delay = 0.2
    clients = [
        ModelCatalogClient(public, model_serving_client=FakeSdkClient(fake), workspace_cache=cache)
        for _ in range(4)
    ]
    threads = [threading.Thread(target=client.list) for client in clients]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert fake.count(ENDPOINTS_PATH) == 1
    assert all(client.is_accessible("databricks-gpt-6-3") for client in clients)


def test_cache_isolates_principals_and_workspaces(
    public: ModelCatalog, server: FakeWorkspace, cache: WorkspaceCacheOptions, clock: list[datetime]
) -> None:
    other_host = "https://dbc-a1b2c3d4-e5f6.cloud.databricks.com"
    for workspace in (context("token-a"), context("token-b"), context("token-a", other_host)):
        ModelCatalogClient(public, model_serving_client=workspace, workspace_cache=cache).list()
    assert server.count(ENDPOINTS_PATH) == 3
    ModelCatalogClient(public, model_serving_client=context("token-b"), workspace_cache=cache).list()
    assert server.count(ENDPOINTS_PATH) == 3
    keys = {
        workspace_cache_key("id:1234567890123456", "user-a"),
        workspace_cache_key("id:1234567890123456", "user-b"),
        workspace_cache_key("host:dbc-a1b2c3d4-e5f6.cloud.databricks.com", "user-a"),
    }
    assert len(keys) == 3
    stored = b"".join(path.read_bytes() for path in Path(cache.directory).rglob("*") if path.is_file())  # type: ignore[arg-type]
    assert b"token-a" not in stored and b"token-b" not in stored and b"Bearer" not in stored
    assert b"user-a" not in stored


def test_stale_on_error_is_bounded(
    public: ModelCatalog, server: FakeWorkspace, cache: WorkspaceCacheOptions, clock: list[datetime]
) -> None:
    client = ModelCatalogClient(public, model_serving_client=context(), workspace_cache=cache)
    client.list()
    server.endpoints = HTTPError(HOST, 503, "Service Unavailable", {}, None)  # type: ignore[arg-type]
    clock[0] += timedelta(minutes=10)
    stale = client.refresh_workspace()
    assert stale.status is WorkspaceRefreshStatus.stale
    assert stale.age_seconds == 600
    assert stale.error == "HTTPError: HTTP Error 503: Service Unavailable"
    assert client.is_accessible("databricks-gpt-6-3")
    fresh_client = ModelCatalogClient(public, model_serving_client=context(), workspace_cache=cache)
    assert fresh_client.refresh_workspace().status is WorkspaceRefreshStatus.stale
    clock[0] += timedelta(days=7)
    expired = client.refresh_workspace()
    assert expired.status is WorkspaceRefreshStatus.unavailable
    assert not client.is_accessible("databricks-gpt-6-3")
    assert client.get("databricks-gpt-5-2") is not None


def test_initial_failure_keeps_public_catalog_without_claims(
    public: ModelCatalog, server: FakeWorkspace, cache: WorkspaceCacheOptions, clock: list[datetime]
) -> None:
    server.endpoints = HTTPError(HOST, 403, "Forbidden", {}, None)  # type: ignore[arg-type]
    client = ModelCatalogClient(public, model_serving_client=context(), workspace_cache=cache)
    status = client.workspace_status()
    assert status.status is WorkspaceRefreshStatus.unavailable
    assert status.error == "HTTPError: HTTP Error 403: Forbidden"
    assert client.catalog() == public
    assert client.effective_catalog().endpoints == {}


def test_unknown_principal_is_session_only(
    public: ModelCatalog, server: FakeWorkspace, cache: WorkspaceCacheOptions, clock: list[datetime]
) -> None:
    server.principals = {}
    client = ModelCatalogClient(public, model_serving_client=context("token-x"), workspace_cache=cache)
    assert client.is_accessible("databricks-gpt-6-3")
    assert client.workspace_status().persistent is False
    other = ModelCatalogClient(public, model_serving_client=context("token-x"), workspace_cache=cache)
    other.list()
    assert server.count(ENDPOINTS_PATH) == 2
    assert not Path(cache.directory).exists() or not any(  # type: ignore[arg-type]
        b"gpt-6-3" in path.read_bytes() for path in Path(cache.directory).rglob("*") if path.is_file()  # type: ignore[arg-type]
    )


def test_evict_targets_one_principal_unless_all(
    public: ModelCatalog, server: FakeWorkspace, cache: WorkspaceCacheOptions, clock: list[datetime]
) -> None:
    first = ModelCatalogClient(public, model_serving_client=context("token-a"), workspace_cache=cache)
    second = ModelCatalogClient(public, model_serving_client=context("token-b"), workspace_cache=cache)
    first.list(), second.list()
    first.evict_workspace()
    ModelCatalogClient(public, model_serving_client=context("token-a"), workspace_cache=cache).list()
    ModelCatalogClient(public, model_serving_client=context("token-b"), workspace_cache=cache).list()
    assert server.count(ENDPOINTS_PATH) == 3
    second.evict_workspace(all=True)
    ModelCatalogClient(public, model_serving_client=context("token-a"), workspace_cache=cache).list()
    assert server.count(ENDPOINTS_PATH) == 4


def test_readme_examples_execute(
    public: ModelCatalog,
    server: FakeWorkspace,
    cache: WorkspaceCacheOptions,
    clock: list[datetime],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sdk = types.ModuleType("databricks.sdk")
    sdk.WorkspaceClient = lambda **_: FakeSdkClient(server)  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "databricks", types.ModuleType("databricks"))
    monkeypatch.setitem(sys.modules, "databricks.sdk", sdk)
    # The published catalog is the fixture, and overlays go to the test's cache directory.
    monkeypatch.delenv("DBX_MODEL_CATALOG_PATH", raising=False)
    monkeypatch.setattr(workspace_module, "user_cache_path", lambda _name: Path(cache.directory).parent)  # type: ignore[arg-type]
    monkeypatch.setattr(
        ModelCatalogClient,
        "from_published",
        classmethod(lambda cls, fetch=None, **options: cls(public, **{**options, "workspace_cache": cache})),
    )
    # The root README reads a connection from the environment.
    monkeypatch.setenv("DATABRICKS_HOST", HOST)
    monkeypatch.setenv("DATABRICKS_TOKEN", "token-a")
    repository = Path(__file__).resolve().parents[4]
    documents = [
        Path(__file__).resolve().parents[1] / "README.md",
        repository / "README.md",
        repository / "docs" / "dbx-tools-migration.md",
    ]
    blocks = [
        (str(document.relative_to(repository)), block)
        for document in documents
        for block in re.findall(r"```(?:py|python)\n(.*?)```", document.read_text(), flags=re.S)
    ]
    assert len(blocks) >= 8
    for name, block in blocks:
        if "example.com/catalog.json" in block:  # Reads a local file and downloads a URL.
            continue
        namespace: dict[str, Any] = {"__name__": "readme"}
        exec(compile(block, name, "exec"), namespace)


@pytest.mark.skipif(shutil.which("uv") is None, reason="uv is required to build the wheel")
def test_wheel_includes_rules_and_workspace_modules(tmp_path: Path) -> None:
    project = Path(__file__).resolve().parents[1]
    subprocess.run(
        ["uv", "build", "--wheel", "--out-dir", str(tmp_path), str(project)],
        check=True,
        capture_output=True,
    )
    [wheel] = tmp_path.glob("dbx_model_catalog-*.whl")
    with zipfile.ZipFile(wheel) as archive:
        names = set(archive.namelist())
        metadata = next(
            archive.read(name).decode() for name in names if name.endswith("/METADATA")
        )
    assert {
        "dbx_model_catalog/schema/workspace-overlay-rules.json",
        "dbx_model_catalog/effective.py",
        "dbx_model_catalog/serving_endpoints.py",
        "dbx_model_catalog/workspace.py",
        "dbx_model_catalog/workspace_rules.py",
    } <= names
    assert "Provides-Extra: workspace" in metadata
    requirements = [line for line in metadata.splitlines() if line.startswith("Requires-Dist:")]
    assert requirements
    for test_only in ("pyduet", "pyfig", "test-client"):
        assert not any(test_only in line.lower() for line in requirements), test_only
