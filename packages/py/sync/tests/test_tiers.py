from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest

from dbx_model_catalog.models import (
    MODEL_CATALOG_SCHEMA_VERSION,
    CatalogModel,
    ModelCatalog,
    ModelEvidence,
    SelectionMetadata,
)
from dbx_model_catalog.tiers import (
    _reference_cost,
    add_existing_evidence,
    classify_tiers,
)


NOW = datetime(2026, 12, 14, 12, tzinfo=UTC)
SUPPORTED = "https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models"


def model(name: str, score: float | None = None, *, cost: float = 1) -> CatalogModel:
    evidence = [] if score is None else [observation(name, score)]
    return CatalogModel.model_validate({
        "name": name,
        "description": name,
        "publisher": "OpenAI",
        "aliases": [],
        "type": "chat",
        "status": "active",
        "release_date": "2026-01-01",
        "modalities": {"input": ["text"], "output": ["text"]},
        "capabilities": {"responses": False, "apply_patch": False, "web_search": False},
        "tasks": [], "use_cases": [], "notices": [], "rankings": [], "benchmarks": [],
        "availability": {"aws": {"status": "active", "serving_modes": ["pay_per_token"], "endpoint_name": "databricks-test"}},
        "price": {"aws": {"USD": {"unit": "per_million_tokens", "rates": {"input": cost, "output": cost}}}},
        "average_price": {},
        "sources": {"availability": [{"label": "Databricks supported models", "url": SUPPORTED}]},
        "evidence": evidence,
    })


def observation(identity: str, score: float, **changes) -> ModelEvidence:
    return ModelEvidence.model_validate({
        "id": f"aa:{identity}", "source": "Artificial Analysis", "dataset": "artificial-analysis",
        "name": "intelligence_index", "source_model": identity, "score": score,
        "fetched_at": NOW, "sources": [{"label": "Artificial Analysis", "url": "https://artificialanalysis.ai/"}],
        **changes,
    })


def catalog(models: dict[str, CatalogModel]) -> ModelCatalog:
    return ModelCatalog(schema_version=MODEL_CATALOG_SCHEMA_VERSION, updated_at=NOW, models=models)


def memberships(value: ModelCatalog, tier: str) -> set[str]:
    return {key for key, item in value.models.items() if any(
        member.tier == tier for member in item.tiers or []
    )}


def test_only_active_documented_databricks_models_affect_thresholds() -> None:
    baseline = catalog({f"databricks-m-{n}": model(f"m-{n}", n, cost=n) for n in (10, 20, 30, 40)})
    classify_tiers(baseline, SelectionMetadata())
    augmented = baseline.model_copy(deep=True)
    external = model("OpenRouter-only", 9999, cost=0)
    external.sources = {}
    retired = model("Retired", 9999, cost=0)
    retired.status = "retired"
    no_active_cloud = model("No active cloud", 9999, cost=0)
    no_active_cloud.availability["aws"].status = "retired"
    preview = model("Preview", 9999, cost=0)
    preview.status = "preview"
    decision = model("Decision", 9999, cost=0)
    decision.type = "decision"
    augmented.models.update({
        "openrouter/only": external, "databricks-retired": retired,
        "databricks-no-cloud": no_active_cloud, "databricks-preview": preview,
        "databricks-decision": decision,
    })
    classify_tiers(augmented, SelectionMetadata())

    assert augmented.selection.thresholds == baseline.selection.thresholds
    for key in baseline.models:
        assert augmented.models[key].tiers == baseline.models[key].tiers
    assert all(not augmented.models[key].tiers for key in set(augmented.models) - set(baseline.models))


def test_frontier_and_advanced_use_quality_cutoffs_independent_of_price() -> None:
    value = catalog({
        "databricks-low": model("low", 10, cost=1),
        "databricks-mid": model("mid", 30, cost=2),
        "databricks-dominated": model("dominated", 30, cost=3),
        "databricks-top-a": model("top-a", 50, cost=4),
        "databricks-top-b": model("top-b", 50, cost=4),
    })
    classify_tiers(value, SelectionMetadata())

    assert memberships(value, "frontier") == {"databricks-top-a", "databricks-top-b"}
    assert memberships(value, "advanced") == {"databricks-mid", "databricks-dominated", "databricks-top-a", "databricks-top-b"}
    assert memberships(value, "economy") == {"databricks-low", "databricks-mid"}


def test_documentation_url_without_a_documented_serving_identity_is_ineligible() -> None:
    item = model("missing-identity", 9999, cost=0)
    item.availability["aws"].endpoint_name = None
    item.availability["aws"].service_name = None
    value = catalog({"missing-identity": item})
    classify_tiers(value, SelectionMetadata())
    assert not item.tiers
    assert not value.selection.thresholds


def test_active_cloud_requires_its_own_documented_serving_identity() -> None:
    item = model("identity-on-retired-cloud", 9999, cost=0)
    item.availability["azure"] = item.availability["aws"].model_copy(deep=True)
    item.availability["azure"].status = "retired"
    item.availability["aws"].endpoint_name = None
    item.availability["aws"].service_name = None
    value = catalog({"identity-on-retired-cloud": item})
    classify_tiers(value, SelectionMetadata())
    assert not item.tiers
    assert not value.selection.thresholds


def test_price_membership_requires_identity_on_the_priced_cloud() -> None:
    item = model("only-azure-has-identity", 50)
    item.availability["azure"] = item.availability["aws"].model_copy(deep=True)
    item.price["azure"] = {"USD": item.price["aws"]["USD"].model_copy(deep=True)}
    item.availability["aws"].endpoint_name = None
    item.availability["aws"].service_name = None
    value = catalog({"only-azure-has-identity": item})
    classify_tiers(value, SelectionMetadata())
    assert memberships(value, "frontier") == {"only-azure-has-identity"}
    assert memberships(value, "economy") == {"only-azure-has-identity"}
    price = next(item for item in item.evidence if item.dataset == "databricks-standard-price")
    assert price.metadata["priced_cloud_count"] == 1
    assert "aws_reference_cost_usd" not in price.metadata


def test_price_tiers_use_arithmetic_means_and_exclude_retired_cloud_prices() -> None:
    a, b, c, d = [model(name, score, cost=cost) for name, score, cost in (
        ("a", 10, 1), ("b", 20, 2), ("c", 30, 3), ("d", 40, 4),
    )]
    for item in (a, b, c):
        item.availability["azure"] = item.availability["aws"].model_copy(deep=True)
        item.price["azure"] = {"USD": item.price["aws"]["USD"].model_copy(deep=True)}
    a.availability["azure"].status = "retired"
    b.price["azure"]["USD"].rates = {"input": 40, "output": 40}
    c.price["azure"]["USD"].rates = {"input": 1, "output": 1}
    value = catalog(dict(zip(("a", "b", "c", "d"), (a, b, c, d), strict=True)))
    classify_tiers(value, SelectionMetadata())

    assert memberships(value, "economy") == {"a"}
    averages = {key: next(e.score for e in item.evidence if e.dataset == "databricks-standard-price") for key, item in value.models.items()}
    assert averages == pytest.approx({"a": 0.004, "b": 0.084, "c": 0.008, "d": 0.016})
    assert all("cloud" not in entry.model_dump() for item in value.models.values() for entry in item.tiers)
    assert len([entry for entry in value.selection.thresholds if entry.tier == "economy"]) == 1
    assert len([entry for entry in value.selection.thresholds if entry.tier == "advanced"]) == 1
    assert value.selection.price_aggregation == "arithmetic_mean"


@pytest.mark.parametrize(("rates", "unit"), [
    ({"input": 1}, "per_million_tokens"),
    ({"output": 1}, "per_million_tokens"),
    ({"cached_input": 0.1, "output": 1}, "per_million_tokens"),
    ({"input": 1, "short_context_output": 2}, "per_million_tokens"),
    ({"short_context_input": 1, "output": 2}, "per_million_tokens"),
    ({"long_context_input": 1, "long_context_output": 2}, "per_million_tokens"),
    ({"input": 1, "output": 2}, "per_hour"),
    ({"input": 1, "output": 2}, "per_hour_per_50_model_units"),
])
def test_incomplete_or_incomparable_prices_are_not_ranked(rates, unit) -> None:
    item = model("partial", 30)
    item.price["aws"]["USD"].rates = rates
    item.price["aws"]["USD"].unit = unit
    assert _reference_cost(item, "aws", SelectionMetadata()) is None
    value = catalog({"partial": item})
    classify_tiers(value, SelectionMetadata())
    membership = next(t for t in item.tiers if t.tier == 'economy')
    assert membership.basis == 'fallback' and membership.reference_cost_usd is None
    assert not any(t.tier == 'economy' for t in value.selection.thresholds)
    assert next(t for t in item.tiers if t.tier == 'advanced').basis == 'measured'


def test_reference_request_uses_uncached_applicable_context_rates() -> None:
    item = model("context")
    item.price["aws"]["USD"].rates = {
        "short_context_input": 2, "short_context_output": 10,
        "long_context_input": 4, "long_context_output": 20,
        "cached_input": 0.1,
    }
    assert _reference_cost(item, "aws", SelectionMetadata()) == pytest.approx(0.016)
    item.price["aws"]["USD"].rates = {"input": 0, "output": 0}
    assert _reference_cost(item, "aws", SelectionMetadata()) == 0


def test_missing_price_does_not_create_a_free_budget_membership() -> None:
    item = model("no-price", 50)
    item.price = {}
    value = catalog({"no-price": item})
    classify_tiers(value, SelectionMetadata())
    assert memberships(value, "frontier") == {"no-price"}
    membership = next(t for t in item.tiers if t.tier == 'economy')
    assert membership.basis == 'fallback' and membership.reference_cost_usd is None
    assert next(t for t in item.tiers if t.tier == 'advanced').basis == 'measured'


def test_incomplete_cloud_price_is_not_averaged_as_zero() -> None:
    item = model("partial-cloud", 50, cost=2)
    item.availability["azure"] = item.availability["aws"].model_copy(deep=True)
    item.price["azure"] = {"USD": item.price["aws"]["USD"].model_copy(deep=True)}
    item.price["azure"]["USD"].rates = {"input": 1}
    value = catalog({"partial-cloud": item})
    classify_tiers(value, SelectionMetadata())
    price = next(entry for entry in item.evidence if entry.dataset == "databricks-standard-price")
    assert price.score == pytest.approx(0.008)
    assert price.metadata["priced_cloud_count"] == 1
    assert price.metadata["available_cloud_count"] == 2
    assert all(tier.reference_cost_usd == pytest.approx(0.008) for tier in item.tiers if tier.reference_cost_usd is not None)


def test_latency_freshness_chronology_and_comparable_measurement_cohorts() -> None:
    models = {}
    for name, days, score, completion in (
        ("recent-fast", 1, 100, 512), ("recent-slow", 2, 1000, 512),
        ("at-boundary", 90, 2000, 512), ("stale", 91, 1, 512),
        ("future", -1, 1, 512), ("other-workload", 1, 5000, 1024),
        ("predates-release", 2, 1, 512),
    ):
        item = model(name)
        item.evidence = [observation(
            name, score, dataset="latency", name=f"response-{completion}-tokens",
            direction="lower", unit="milliseconds", published_at=(NOW - timedelta(days=days)).date(),
        )]
        if name == "predates-release":
            item.release_date = (NOW - timedelta(days=1)).date()
        models[name] = item
    value = catalog(models)
    classify_tiers(value, SelectionMetadata())

    assert memberships(value, "fast") == {"recent-fast", "other-workload"}
    assert models["at-boundary"].evidence[0].usable
    for name in ("stale", "future", "predates-release"):
        assert not models[name].evidence[0].usable
        assert models[name].evidence[0].issue
    threshold = next(item for item in value.selection.thresholds if item.dataset == "latency/response-512-tokens")
    assert threshold.sample_count == 3


def test_workload_results_remain_source_specific_and_reject_pre_release_scores() -> None:
    models = {}
    for name, rank in (("a", 1), ("b", 2), ("c", 3), ("d", 4)):
        item = model(name)
        item.evidence = [observation(
            name, 100 - rank, dataset="livebench", name="Coding", rank=rank,
            published_at="2026-11-01", variant={"reasoning": True, "reasoning_effort": "high"},
        )]
        models[name] = item
    models["pre-release"] = model("pre-release")
    models["pre-release"].release_date = NOW.date()
    models["pre-release"].evidence = [observation(
        "pre-release", 100, dataset="livebench", name="Coding", rank=1,
        published_at="2026-11-01",
    )]
    value = catalog(models)
    classify_tiers(value, SelectionMetadata())

    assert not memberships(value, "coding")
    assert all(t.tier in {"frontier", "advanced", "fast", "economy"} for m in models.values() for t in m.tiers)
    assert models["a"].evidence[0].variant.reasoning_effort == "high"
    assert not models["pre-release"].evidence[0].usable
    assert not any(t.tier == 'reasoning' for m in models.values() for t in m.tiers)


def test_existing_rankings_and_benchmarks_preserve_evaluated_variants() -> None:
    item = model("variant")
    item.rankings = CatalogModel.model_validate({
        **item.model_dump(),
        "rankings": [{
            "domain": "webdev", "category": "overall", "rank": 1,
            "metric": "rating", "rating": 1200, "lower": 1100, "upper": 1300,
            "variance": 1, "votes": 100, "published_at": "2026-11-01", "sources": [],
            "variant": {"reasoning": True, "reasoning_effort": "high"},
        }],
    }).rankings
    item.benchmarks = CatalogModel.model_validate({
        **item.model_dump(),
        "benchmarks": [{
            "name": "Coding", "rank": 1, "score": 80, "task_count": 100,
            "published_at": "2026-11-01", "sources": [],
            "variant": {"reasoning": True, "reasoning_effort": "high"},
        }],
    }).benchmarks
    value = catalog({"databricks-variant": item})
    add_existing_evidence(value)

    assert len(item.evidence) == 2
    assert all(entry.variant.reasoning_effort == "high" for entry in item.evidence)
    assert all(entry.published_at.isoformat() == "2026-11-01" for entry in item.evidence)


def test_public_levels_ignore_order_ties_unusable_and_missing_scores() -> None:
    value = catalog({key: model(key, score) for key, score in (
        ("z", 70), ("a", 70), ("b", 10), ("c", 30), ("missing", None), ("invalid", 90),
    )})
    value.models["invalid"].evidence[0].usable = False
    classify_tiers(value, SelectionMetadata())
    levels = {name: e.metadata["capability_level"] for name, item in value.models.items()
              for e in item.evidence if e.metadata and "capability_level" in e.metadata}
    assert levels == {"z": 2, "a": 2, "b": 0, "c": 0}
    assert value.selection.scope == "global"
    assert {t.tier: t.values["capability_level"] for t in value.selection.thresholds
            if "capability_level" in t.values} == {"frontier": 2, "advanced": 1}
