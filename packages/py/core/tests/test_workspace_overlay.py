"""Write the shared workspace overlay goldens from the Python reference implementation.

The polyglot suite (``packages/test/client/overlay.test.ts``) checks the
Python and TypeScript implementations against these goldens with one test body.
The writers run only with ``UPDATE_WORKSPACE_GOLDENS=1``; the schema check always runs.
"""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

import pytest
from pydantic import RootModel

from dbx_model_catalog import (
    CatalogModel,
    ModelCatalog,
    ModelCatalogClient,
    WorkspaceCacheOptions,
    WorkspaceRefresh,
)
from dbx_model_catalog.effective import build_effective_catalog, build_effective_search_index
from dbx_model_catalog.models import MODEL_CATALOG_SCHEMA_VERSION
from dbx_model_catalog.publishing import dump_published_json
from dbx_model_catalog.serving_endpoints import WorkspaceEndpoint, normalize_serving_endpoints

FIXTURES = Path(__file__).resolve().parents[4] / "fixtures" / "workspace-overlay"
CASES = sorted(path.name for path in (FIXTURES / "cases").iterdir() if path.is_dir())
UPDATE = os.environ.get("UPDATE_WORKSPACE_GOLDENS") == "1"
writes_goldens = pytest.mark.skipif(
    not UPDATE, reason="set UPDATE_WORKSPACE_GOLDENS=1 to rewrite the polyglot goldens"
)


class FakeWorkspaceClient:
    """Duck-typed ``databricks.sdk.WorkspaceClient`` serving fixture responses."""

    def __init__(self, responses: dict[str, Any], *, host: str = "https://adb-1234567890123456.7.azuredatabricks.net") -> None:
        self.responses = responses
        self.calls: list[str] = []
        self.config = type(
            "Config",
            (),
            {"host": host, "authenticate": lambda _self: {"Authorization": "Bearer example-token"}},
        )()
        client = self

        class ApiClient:
            def do(self, method: str, path: str, query: Any = None) -> Any:
                client.calls.append(f"{method} {path}")
                value = client.responses[path]
                if isinstance(value, Exception):
                    raise value
                return value

        self.api_client = ApiClient()


def load(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def serialize(model: Any) -> Any:
    return json.loads(dump_published_json(model))


def write_golden(path: Path, value: Any) -> None:
    path.write_text(json.dumps(value, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


@pytest.fixture(scope="module")
def public() -> ModelCatalog:
    return ModelCatalog.model_validate(load(FIXTURES / "public-catalog.json"))


@writes_goldens
def test_write_public_search_index_golden(public: ModelCatalog) -> None:
    client = ModelCatalogClient(public)
    write_golden(FIXTURES / "public-search-index.json", serialize(client.search_index()))


@writes_goldens
@pytest.mark.parametrize("case", CASES)
def test_write_overlay_goldens(case: str, public: ModelCatalog) -> None:
    directory = FIXTURES / "cases" / case
    spec = load(directory / "case.json")
    raw_path = directory / "serving-endpoints.json"
    raw = load(raw_path) if raw_path.is_file() else None
    refresh = WorkspaceRefresh.model_validate(spec["refresh"])

    endpoints = normalize_serving_endpoints(raw) if raw is not None else []
    if raw is not None:
        write_golden(
            directory / "expected-endpoints.json",
            serialize(RootModel[list[WorkspaceEndpoint]](endpoints)),
        )
    effective = build_effective_catalog(public, endpoints, workspace=refresh)
    write_golden(directory / "expected-effective-catalog.json", serialize(effective))
    write_golden(
        directory / "expected-search-index.json",
        serialize(build_effective_search_index(effective, public)),
    )

    client = query_client(public, spec, raw)
    assert client.catalog() == effective.catalog
    assert client.effective_catalog().endpoints == effective.endpoints
    write_golden(directory / "expected-queries.json", queries(client, spec))


def query_client(public: ModelCatalog, spec: dict[str, Any], raw: Any) -> ModelCatalogClient:
    status = spec["refresh"]["status"]
    if status == "disabled":
        return ModelCatalogClient(public)
    responses: dict[str, Any] = {
        "/api/2.0/preview/scim/v2/Me": {"id": "42", "userName": "someone@example.com"},
        "/api/2.0/serving-endpoints": (
            {"endpoints": raw.get("endpoints", [])} if raw is not None else RuntimeError("discovery failed")
        ),
        "/api/2.1/unity-catalog/model-services": {"model_services": (raw or {}).get("model_services", [])},
    }
    return ModelCatalogClient(
        public,
        model_serving_client=FakeWorkspaceClient(responses),
        workspace_cache=WorkspaceCacheOptions(persistent=False),
    )


def queries(client: ModelCatalogClient, spec: dict[str, Any]) -> dict[str, Any]:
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
    }


def test_public_schema_excludes_workspace_state() -> None:
    assert MODEL_CATALOG_SCHEMA_VERSION == 21
    assert "workspace" not in json.dumps(ModelCatalog.model_json_schema())
    assert set(CatalogModel.model_fields) == {
        "name", "description", "aliases", "type", "family", "publisher", "license",
        "open_weights", "status", "release_date", "last_updated", "knowledge_cutoff",
        "retirement", "modalities", "capabilities", "limits", "rate_limits", "latency",
        "tasks", "use_cases", "availability", "price", "average_price", "sources",
        "notices", "rankings", "benchmarks", "evidence", "tiers",
    }
