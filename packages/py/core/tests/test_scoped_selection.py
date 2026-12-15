"""Availability restrictions define the comparison pool before output filtering."""

from datetime import UTC, datetime
from types import SimpleNamespace

import pytest

from dbx_model_catalog import ModelCatalog, ModelCatalogClient, WorkspaceCacheOptions
from dbx_model_catalog.models import CatalogModel, ModelEvidence

NOW = datetime(2026, 12, 15, tzinfo=UTC)


@pytest.fixture
def catalog():
    def model(n):
        return CatalogModel.model_validate({
            "name": f"Model {n}", "description": "", "aliases": [f"system.ai.model-{n}"],
            "type": "chat", "status": "active", "publisher": "Anthropic" if n < 4 else "OpenAI",
            "family": "claude" if n < 4 else "gpt", "release_date": "2026-01-01",
            "modalities": {"input": ["text"], "output": ["text"]},
            "capabilities": {"tools": True, "responses": False, "apply_patch": False, "web_search": False},
            "tasks": [], "use_cases": [], "rankings": [], "benchmarks": [], "notices": [],
            "availability": {"aws": {"status": "active", "serving_modes": ["pay_per_token"], "endpoint_name": f"databricks-model-{n}"}},
            "price": {"aws": {"USD": {"unit": "per_million_tokens", "rates": {"input": n, "output": n}}}},
            "average_price": {}, "sources": {"availability": [{"label": "Supported", "url": "https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models"}]},
            "evidence": [{"id": f"aa:{n}", "source": "Artificial Analysis", "dataset": "artificial-analysis", "name": "intelligence_index", "source_model": f"model-{n}", "score": n * 10, "fetched_at": NOW, "sources": []}],
        })
    return ModelCatalog(schema_version=18, updated_at=NOW, models={f"databricks-model-{n}": model(n) for n in range(1, 5)})


def workspace(catalog, endpoints):
    def request(method, path, query=None):
        if path.endswith("/Me"):
            return {"id": "test"}
        if isinstance(endpoints, Exception):
            raise endpoints
        return {"endpoints": endpoints}

    sdk = SimpleNamespace(config=SimpleNamespace(host="https://workspace.example", authenticate=lambda: {}), api_client=SimpleNamespace(do=request))
    return ModelCatalogClient(catalog, model_serving_client=sdk, workspace_cache=WorkspaceCacheOptions(persistent=False))


def route(name, n, **extra):
    return {"name": name, "task": "llm/v1/chat", "config": {"served_entities": [{"entity_name": f"system.ai.model-{n}"}]}, **extra}


def members(feed, tier):
    return {key for key, value in feed.models.items() if any(t.tier == tier for t in value.tiers or [])}


@pytest.mark.parametrize("filters", [{"publisher": ["Anthropic"]}, {"family": ["claude"]}, {"id": ["system.ai.model-1", "databricks-model-2", "system.ai.model-3"]}])
def test_allowlist_recalculates_before_tier_and_limit(catalog, filters):
    client = ModelCatalogClient(catalog)
    before = catalog.model_dump()
    all_candidates = client.selection(filters)
    assert all_candidates.selection.candidate_ids == [f"databricks-model-{n}" for n in range(1, 4)]
    assert members(all_candidates, "frontier") == {"databricks-model-3"}
    filtered = client.selection({**filters, "tier": ["frontier"], "limit": 1})
    assert set(filtered.models) == {"databricks-model-3"}
    assert filtered.selection == all_candidates.selection
    assert catalog.model_dump() == before


def test_duplicate_routes_count_underlying_model_once(catalog):
    with workspace(catalog, [route("one", 1), route("another-one", 1), route("two", 2)]) as client:
        feed = client.selection()
        assert set(feed.models) == {"one", "another-one", "two"}
        assert feed.selection.candidate_ids == ["databricks-model-1", "databricks-model-2"]
        assert members(feed, "frontier") == {"two"}
        assert members(feed, "economy") == {"one", "another-one"}
        selected = client.selection({"id": ["system.ai.model-1"]})
        assert set(selected.models) == {"one", "another-one"}
        assert members(selected, "frontier") == set(selected.models)


@pytest.mark.parametrize("endpoints", [[], RuntimeError("Discovery unavailable")])
def test_empty_or_failed_discovery_never_uses_public_fallback(catalog, endpoints):
    with workspace(catalog, endpoints) as client:
        assert client.selection().models == {}
        assert client.selection().selection.candidate_ids == []


def test_unknown_ambiguous_and_not_ready_routes(catalog):
    ambiguous = route("mixed", 1)
    ambiguous["config"]["served_entities"].append({"entity_name": "system.ai.model-4"})
    with workspace(catalog, [route("ready", 2), route("not-ready", 4, state={"ready": "NOT_READY"}), {"name": "custom", "task": "llm/v1/chat"}, ambiguous]) as client:
        feed = client.selection()
        assert set(feed.models) == {"ready", "custom", "mixed"}
        assert feed.selection.candidate_ids == ["databricks-model-2"]
        assert not feed.models["custom"].tiers
        assert not feed.models["mixed"].tiers
        assert client.effective_catalog().endpoints["mixed"].match is None
        assert client.get("not-ready") is not None


def test_single_snapshot_and_original_public_facts(catalog, monkeypatch):
    with workspace(catalog, [route("databricks-model-1", 1, capabilities={"function_calling": False})]) as client:
        original = client._current
        calls = []
        def current():
            calls.append(1)
            return original()
        monkeypatch.setattr(client, "_current", current)
        feed = client.selection()
        assert len(calls) == 1
        assert feed.models["databricks-model-1"].capabilities.tools is False
        assert catalog.models["databricks-model-1"].capabilities.tools is True


def test_freshness_is_evaluated_at_workspace_snapshot(catalog):
    model = catalog.models["databricks-model-1"]
    model.evidence.append(ModelEvidence(id="speed", source="test", dataset="latency", name="response-100-tokens", source_model="model-1", score=1, direction="lower", unit="milliseconds", fetched_at=NOW, published_at="2026-08-03", sources=[]))
    feed = ModelCatalogClient(catalog).selection({"id": ["system.ai.model-1"]})
    assert members(feed, "fast") == {'databricks-model-1'}
    assert feed.selection.evaluated_at == NOW
    assert next(t for t in feed.models['databricks-model-1'].tiers if t.tier == 'fast').basis == 'stale'
    assert next(e for e in feed.models["databricks-model-1"].evidence if e.id == "speed").usable


def test_equal_costs_do_not_split_at_float_boundary(catalog):
    first, second = list(catalog.models)[:2]
    for key, cost in [(first, 1.0), (second, 1.0000000000000002)]:
        catalog.models[key].price['aws']['USD'].rates = {'input': cost, 'output': cost}
        catalog.models[key].evidence[0].score = 50
    feed = ModelCatalogClient(catalog).selection({'id': [first, second]})
    assert members(feed, 'economy') == {first, second}
    assert members(feed, 'advanced') == {first, second}


def test_all_tiers_remain_available_without_measurements(catalog):
    for model in catalog.models.values():
        model.evidence = []
        model.price = {}
    feed = ModelCatalogClient(catalog).selection({'family': ['claude']})
    assert feed.selection.thresholds == []
    for definition in feed.selection.definitions:
        assert members(feed, definition.id)
    assert all(t.basis == 'fallback' and t.reference_cost_usd is None
               for m in feed.models.values() for t in m.tiers)
