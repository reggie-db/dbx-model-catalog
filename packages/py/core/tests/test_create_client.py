"""Python-specific ``create_model_catalog_client`` dispatch and the public ``__all__``.

Behaviour shared with Node (file and in-memory sources return the same records) is
covered by ``packages/test/client/client-sources.test.ts``.
"""

from __future__ import annotations

import json
from pathlib import Path
from types import ModuleType
from typing import Any

import brotli
import pytest

import dbx_model_catalog
import dbx_model_catalog.client as client_module
from dbx_model_catalog import (
    PUBLISHED_CATALOG_URL,
    ModelCatalog,
    ModelCatalogClient,
    ModelCatalogSource,
    WorkspaceRefreshStatus,
    create_model_catalog_client,
)

CATALOG = Path(__file__).resolve().parents[4] / "fixtures" / "workspace-overlay" / "public-catalog.json"
PAYLOAD = CATALOG.read_bytes()


@pytest.fixture(autouse=True)
def no_catalog_path(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("DBX_MODEL_CATALOG_PATH", raising=False)


def test_no_source_loads_the_published_catalog(monkeypatch: pytest.MonkeyPatch) -> None:
    requested: list[tuple[str, Any]] = []

    def fetch_published(url: str, **options: Any) -> bytes:
        requested.append((url, options["fetch"]))
        return PAYLOAD

    monkeypatch.setattr(client_module, "fetch_published_catalog", fetch_published)
    fetch = lambda _url: PAYLOAD  # noqa: E731
    client = create_model_catalog_client(fetch=fetch)
    assert client.source == ModelCatalogSource("published", PUBLISHED_CATALOG_URL)
    assert requested == [(PUBLISHED_CATALOG_URL, fetch)]
    assert client.workspace_status().status is WorkspaceRefreshStatus.disabled


def test_no_source_reads_dbx_model_catalog_path(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("DBX_MODEL_CATALOG_PATH", str(CATALOG))
    client = create_model_catalog_client()
    assert client.source == ModelCatalogSource("file", str(CATALOG))


def test_http_url_downloads_json_or_brotli() -> None:
    compressed = brotli.compress(PAYLOAD)
    for url, payload in [
        ("https://example.com/catalog.json", PAYLOAD),
        ("http://example.com/catalog.json.br", compressed),
    ]:
        client = create_model_catalog_client(url, fetch=lambda _url, payload=payload: payload)
        assert client.source == ModelCatalogSource("url", url)
        assert client.catalog() == ModelCatalog.model_validate_json(PAYLOAD)


def test_path_reads_json_or_brotli_files(tmp_path: Path) -> None:
    brotli_path = tmp_path / "catalog.json.br"
    brotli_path.write_bytes(brotli.compress(PAYLOAD))
    for source in [CATALOG, str(CATALOG), brotli_path]:
        client = create_model_catalog_client(source)
        assert client.source.kind == "file"
        assert client.source.location == str(Path(source).resolve())
        assert len(client.catalog().models) == len(json.loads(PAYLOAD)["models"])


def test_bytes_and_in_memory_catalogs() -> None:
    expected = ModelCatalog.model_validate_json(PAYLOAD)
    for source in [PAYLOAD, brotli.compress(PAYLOAD), expected, json.loads(PAYLOAD)]:
        client = create_model_catalog_client(source)
        assert client.source == ModelCatalogSource("memory")
        assert client.catalog() == expected


@pytest.mark.parametrize("url", ["ws://127.0.0.1:8787", "WSS://catalog.example.com"])
def test_websocket_sources_are_node_only(url: str) -> None:
    with pytest.raises(ValueError, match="WebSocket catalog sources are only supported by the Node client"):
        create_model_catalog_client(url)


def test_invalid_workspace_connection_fails_before_any_download() -> None:
    def fetch(_url: str) -> bytes:
        raise AssertionError("downloaded before validating model_serving_client")

    with pytest.raises(TypeError):
        create_model_catalog_client("https://example.com/catalog.json", model_serving_client=42, fetch=fetch)  # type: ignore[arg-type]
    with pytest.raises(TypeError):
        create_model_catalog_client(PAYLOAD, model_serving_client=42)  # type: ignore[arg-type]


def test_client_is_a_context_manager_with_stream() -> None:
    with create_model_catalog_client(PAYLOAD) as client:
        assert isinstance(client, ModelCatalogClient)
        filters = {"query": "gpt", "limit": 3}
        assert list(client.stream(filters)) == client.list(filters)
    client.close()


def test_public_names_are_deliberate() -> None:
    assert sorted(dbx_model_catalog.__all__) == [
        "CapabilityName",
        "CatalogCacheDirectory",
        "CatalogFetch",
        "CatalogFilters",
        "CatalogIdentityMatch",
        "CatalogModel",
        "CatalogModelRecord",
        "CatalogPayloadDecoder",
        "CatalogPayloadEncoding",
        "CatalogQuery",
        "CatalogQueryOptions",
        "CatalogSearchIndexDocument",
        "CatalogSearchIndexPayload",
        "CatalogSearchQualityScores",
        "CatalogSearchResult",
        "CatalogSearchScores",
        "EFFECTIVE_CATALOG_CONTRACT_VERSION",
        "EffectiveEndpoint",
        "EffectiveModelCatalog",
        "FieldOrigin",
        "IdentityCandidate",
        "InvocationRoute",
        "InvocationVia",
        "MatchedPublicIdentity",
        "ModelCatalog",
        "ModelCatalogClient",
        "ModelCatalogSource",
        "ModelCatalogSourceInput",
        "ModelCatalogSourceKind",
        "ModelEvidence",
        "ModelIdentity",
        "ModelServingClientOption",
        "ModelServingConnection",
        "ModelServingConnectionGenerator",
        "PUBLISHED_CATALOG_BASE_URL",
        "PUBLISHED_CATALOG_CACHE_TTL",
        "PUBLISHED_CATALOG_INDEX_URL",
        "PUBLISHED_CATALOG_SCHEMA_URL",
        "PUBLISHED_CATALOG_SCHEMA_VERSION",
        "PUBLISHED_CATALOG_URL",
        "SelectionFeed",
        "SelectionMetadata",
        "SelectionModel",
        "Tier",
        "TierDefinition",
        "TierMembership",
        "TierThreshold",
        "WorkspaceCacheOptions",
        "WorkspaceClientLike",
        "WorkspaceEndpointCapabilities",
        "WorkspaceEndpointSource",
        "WorkspaceModelProfile",
        "WorkspaceOptions",
        "WorkspaceRefresh",
        "WorkspaceRefreshStatus",
        "create_model_catalog_client",
        "endpoint_route",
        "record_route",
    ]
    # Nothing but the public names and submodules is in the package namespace.
    public = {
        name
        for name, value in vars(dbx_model_catalog).items()
        if not name.startswith("_") and not isinstance(value, ModuleType)
    }
    assert public == set(dbx_model_catalog.__all__)
