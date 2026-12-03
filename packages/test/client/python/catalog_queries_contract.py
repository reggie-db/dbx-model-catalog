"""Python face of the ``catalogQueries`` polyglot contract (see ``../contracts.ts``).

The Python client builds its own search index from the catalog, so the
published search index argument is accepted for shape parity and ignored.
"""

from __future__ import annotations

from typing import Any

from dbx_model_catalog import ModelCatalogClient

__all__ = ["filter", "resolve", "search"]


def filter(catalog: Any, search_index: Any, filters: list[Any]) -> list[Any]:  # noqa: A001
    del search_index
    client = ModelCatalogClient.from_catalog(catalog)
    return [client.list(case) for case in filters]


def search(catalog: Any, search_index: Any, queries: list[str], limit: int | None) -> dict[str, Any]:
    del search_index
    client = ModelCatalogClient.from_catalog(catalog)
    return {
        query: [
            {"id": result.record.id, "score": result.score, "relevance": result.scores.relevance}
            for result in client.search(query, limit=limit)
        ]
        for query in queries
    }


def resolve(catalog: Any, search_index: Any, identities: list[str]) -> dict[str, Any]:
    del search_index
    client = ModelCatalogClient.from_catalog(catalog)
    return {
        value: (
            {"id": match.record.id, "kind": match.identity.kind}
            if (match := client.resolve(value))
            else None
        )
        for value in identities
    }
