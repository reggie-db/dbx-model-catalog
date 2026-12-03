"""Python face of the ``clientSources`` polyglot contract (see ``../contracts.ts``).

The Python client builds its own search index from the catalog, so the published
search index argument is accepted for shape parity and ignored.
"""

from __future__ import annotations

from typing import Any

from dbx_model_catalog import ModelCatalogClient, create_model_catalog_client

__all__ = ["from_catalog", "from_path"]


def _describe(client: ModelCatalogClient, spec: Any) -> dict[str, Any]:
    with client:
        source = {"kind": client.source.kind}
        if client.source.location is not None:
            source["location"] = client.source.location
        return {
            "source": source,
            "lists": [[record.id for record in client.list(filters)] for filters in spec["filters"]],
            "resolve": {
                value: (match.record.id if (match := client.resolve(value)) else None)
                for value in spec["resolve"]
            },
        }


def from_path(path: str, spec: Any) -> dict[str, Any]:
    return _describe(create_model_catalog_client(path), spec)


def from_catalog(catalog: Any, search_index: Any, spec: Any) -> dict[str, Any]:
    del search_index
    return _describe(create_model_catalog_client(catalog), spec)
