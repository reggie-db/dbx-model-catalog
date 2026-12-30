"""Python face of the ``overlay`` polyglot contract (see ``../contracts.ts``).

Inputs and outputs are plain JSON; the polyglot bridge maps these snake_case
names to the camelCase names the shared test bodies call.
"""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

from dbx_model_catalog import (
    CatalogSearchIndexPayload,
    ModelCatalog,
    ModelCatalogClient,
    WorkspaceCacheOptions,
    WorkspaceRefresh,
)
from dbx_model_catalog.effective import (
    build_effective_catalog as _build_effective_catalog,
)
from dbx_model_catalog.effective import (
    build_effective_search_index as _build_effective_search_index,
)
from dbx_model_catalog.serving_endpoints import normalize_serving_endpoints

__all__ = [
    "build_effective_catalog",
    "build_effective_search_index",
    "normalize_serving_endpoints",
    "public_search_index",
    "workspace_queries",
]

WORKSPACE_HOST = "https://adb-1234567890123456.7.azuredatabricks.net"


def _effective(public_catalog: Any, listing: Any, refresh: Any = None):
    endpoints = [] if listing is None else normalize_serving_endpoints(listing)
    workspace = None if refresh is None else WorkspaceRefresh.model_validate(refresh)
    return _build_effective_catalog(
        ModelCatalog.model_validate(public_catalog), endpoints, workspace=workspace
    )


def build_effective_catalog(public_catalog: Any, listing: Any, refresh: Any = None):
    return _effective(public_catalog, listing, refresh)


def build_effective_search_index(
    public_catalog: Any, public_index: Any, listing: Any, refresh: Any = None
) -> CatalogSearchIndexPayload:
    del public_index  # Python owns quality scores and rebuilds them from the public catalog.
    return _build_effective_search_index(
        _effective(public_catalog, listing, refresh), ModelCatalog.model_validate(public_catalog)
    )


def public_search_index(public_catalog: Any, public_index: Any) -> CatalogSearchIndexPayload:
    del public_index
    return ModelCatalogClient(ModelCatalog.model_validate(public_catalog)).search_index()


def _workspace_client(listing: Any) -> SimpleNamespace:
    """Duck-typed ``databricks.sdk.WorkspaceClient`` serving ``listing`` (a failure when ``None``)."""

    def do(method: str, path: str, query: Any = None) -> Any:
        if path.endswith("/Me"):
            return {"id": "42", "userName": "someone@example.com"}
        if listing is None:
            raise RuntimeError("discovery failed")
        return listing

    return SimpleNamespace(
        config=SimpleNamespace(
            host=WORKSPACE_HOST,
            authenticate=lambda: {"Authorization": "Bearer example-token"},
        ),
        api_client=SimpleNamespace(do=do),
    )


def workspace_queries(
    public_catalog: Any, public_index: Any, listing: Any, refresh: Any, spec: Any
) -> dict[str, Any]:
    del public_index
    public = ModelCatalog.model_validate(public_catalog)
    client = (
        ModelCatalogClient(public)
        if refresh["status"] == "disabled"
        else ModelCatalogClient(
            public,
            model_serving_client=_workspace_client(listing),
            workspace_cache=WorkspaceCacheOptions(persistent=False),
        )
    )
    return {
        "search": {
            query: [result.record.id for result in client.search(query, limit=5)]
            for query in spec["search"]
        },
        "filters": [
            {"filters": filters, "ids": [record.id for record in client.list(filters)]}
            for filters in spec["filters"]
        ],
        "resolve": {
            identity: (match.record.id if (match := client.resolve(identity)) else None)
            for identity in spec["resolve"]
        },
        "accessible": sorted(
            record.id for record in client.all() if client.is_accessible(record.id)
        ),
        "routes": [
            {
                **query,
                "route": (
                    route.model_dump(mode="json", exclude_none=True)
                    if (route := client.invocation_route(query["identity"], api_type=query.get("api_type")))
                    else None
                ),
            }
            for query in spec.get("routes", [])
        ],
        "status": client.workspace_status().status.value,
    }
