"""Python face of the ``liveWorkspace`` polyglot contract (see ``../contracts.ts``)."""

from __future__ import annotations

from typing import Any

from dbx_model_catalog import ModelCatalog, ModelCatalogClient, ModelServingConnection, WorkspaceCacheOptions

__all__ = ["inventory"]


def inventory(public_catalog: Any, public_index: Any, connection: dict[str, Any]) -> dict[str, Any]:
    """Enrich ``public_catalog`` from a real workspace through a ``{host, headers}`` connection."""
    del public_index
    with ModelCatalogClient(
        ModelCatalog.model_validate(public_catalog),
        model_serving_client=ModelServingConnection.model_validate(connection),
        workspace_cache=WorkspaceCacheOptions(persistent=False),
    ) as client:
        effective = client.effective_catalog()
        endpoints = [
            {
                "name": endpoint.name,
                "kind": endpoint.kind,
                "match": endpoint.match.id if endpoint.match else None,
                "function_calling": endpoint.capabilities.function_calling,
                "tools": (
                    record.capabilities.tools
                    if (record := effective.catalog.models.get(endpoint.name))
                    else None
                ),
                "model_service": endpoint.model_service.name if endpoint.model_service else None,
            }
            for endpoint in effective.endpoints.values()
        ]
        return {
            "status": str(effective.workspace.status),
            "error": effective.workspace.error,
            "endpoints": sorted(endpoints, key=lambda item: item["name"]),
        }
