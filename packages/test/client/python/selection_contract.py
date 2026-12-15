"""Python selection API exercised by the shared pyduet test body."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

from dbx_model_catalog import ModelCatalogClient, WorkspaceCacheOptions

__all__ = ["snapshot"]


def snapshot(
    public_catalog: Any,
    public_index: Any,
    cases: list[Any],
    raw_listing: Any,
    workspace_enabled: bool,
) -> dict[str, Any]:
    del public_index  # Python builds the search index from its catalog.

    def request(method: str, path: str, query: Any = None) -> Any:
        if path.endswith("/Me"):
            return {"id": "42"}
        return raw_listing

    connection = SimpleNamespace(
        config=SimpleNamespace(
            host="https://adb-123.4.azuredatabricks.net",
            authenticate=lambda: {"Authorization": "Bearer example-token"},
        ),
        api_client=SimpleNamespace(do=request),
    )
    with ModelCatalogClient.from_catalog(
        public_catalog,
        **({
            "model_serving_client": connection,
            "workspace_cache": WorkspaceCacheOptions(persistent=False),
        } if workspace_enabled else {}),
    ) as client:
        identities = [
            "databricks-gpt-6-1-sol", "system.ai.gpt-6-1-sol", "openai/gpt-6.1-sol",
            "team-sol", "team-private-model",
        ]
        feeds = [client.selection(filters) for filters in cases]
        if workspace_enabled:
            status = client.workspace_status()
            for feed in feeds:
                assert feed.selection.evaluated_at == status.refreshed_at
                feed.selection.evaluated_at = client.updated_at
        return {
            "feeds": feeds,
            "lists": [[record.id for record in client.list(filters)] for filters in cases],
            "resolved": {
                identity: (match.record.id if (match := client.resolve(identity)) else None)
                for identity in identities
            },
            "workspace": client.workspace_status().status.value,
        }
