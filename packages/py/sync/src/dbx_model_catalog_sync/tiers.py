"""Compute overlapping tiers from evidence for active Databricks models."""

from __future__ import annotations

from collections import defaultdict
from datetime import datetime
from statistics import mean, quantiles
from urllib.parse import urlsplit

from dbx_model_catalog.models import (
    CatalogModel, ModelCatalog, ModelEvidence, SelectionMetadata,
    TierDefinition, TierMembership, TierThreshold,
)

TIER_RULES = {
    "frontier": "Top quartile of Artificial Analysis intelligence scores among eligible Databricks models.",
    "value": "At least median intelligence and at most median reference cost, with no dominating intelligence/cost peer. Reference cost is the arithmetic mean across active clouds with complete standard Databricks token prices.",
    "budget": "Lowest quartile of average standard Databricks reference costs across eligible models. Each model uses the arithmetic mean across active clouds with complete token prices.",
    "fast": "Fastest quartile of comparable exact-model latency measurements collected within 90 days.",
    "coding": "Top quartile within a coding evaluation among eligible Databricks models.",
    "agentic-coding": "Top quartile within an agentic coding evaluation among eligible Databricks models.",
    "document-analysis": "Top quartile within a document evaluation among eligible Databricks models.",
    "data-analysis": "Top quartile within a data analysis evaluation among eligible Databricks models.",
    "reasoning": "Top quartile within a reasoning evaluation among eligible Databricks models.",
}
WORKLOAD_DATASETS = {
    ("arena", "webdev/overall"): "coding",
    ("arena", "document/overall"): "document-analysis",
    ("livebench", "Coding"): "coding",
    ("livebench", "Agentic Coding"): "agentic-coding",
    ("livebench", "Reasoning"): "reasoning",
    ("livebench", "Data Analysis"): "data-analysis",
    ("design-arena", "models/codecategories"): "coding",
    ("design-arena", "agents/fullstack"): "agentic-coding",
    ("design-arena", "agents/spreadsheet"): "data-analysis",
    ("openrouter-benchmarks", "gpqa_diamond"): "reasoning",
}


def classify_tiers(catalog: ModelCatalog, metadata: SelectionMetadata) -> None:
    metadata.definitions = [TierDefinition(
        id=name, kind="objective" if name in {"frontier", "value", "budget", "fast"} else "workload",
        rule=rule,
    ) for name, rule in TIER_RULES.items()]
    metadata.thresholds = []
    eligible = {key: model for key, model in catalog.models.items() if _eligible(model)}
    for model in catalog.models.values():
        model.tiers = []
        model.evidence = [item for item in model.evidence or [] if item.dataset != "databricks-standard-price"]
        _mark_evidence(model, catalog.updated_at, metadata.maximum_speed_age_days)

    intelligence = {}
    cohorts = defaultdict(dict)
    for key, model in eligible.items():
        for evidence in model.evidence or []:
            if not evidence.usable:
                continue
            if evidence.dataset == "artificial-analysis" and evidence.name == "intelligence_index" and evidence.score is not None:
                intelligence[key] = evidence
            workload = (evidence.dataset, evidence.name) in WORKLOAD_DATASETS
            measured = evidence.rank is not None or evidence.score is not None
            if measured and (workload or evidence.dataset == "latency"):
                # Different releases, units and measurement directions are separate evaluations.
                publication = None if evidence.dataset == "latency" else evidence.published_at
                cohort = cohorts[(evidence.dataset, evidence.name, publication, evidence.unit, evidence.direction)]
                prior = cohort.get(key)
                if prior is None or _better(evidence, prior):
                    cohort[key] = evidence

    if intelligence:
        cutoff = _quartile([e.score for e in intelligence.values()], 3)
        metadata.thresholds.append(TierThreshold(
            tier="frontier", dataset="artificial-analysis/intelligence_index",
            sample_count=len(intelligence), cohort=sorted(intelligence), values={"minimum_intelligence": cutoff},
        ))
        for key, evidence in intelligence.items():
            if evidence.score >= cutoff:
                _join(eligible[key], "frontier", evidence, f"Intelligence index {evidence.score:g} meets the Databricks cohort cutoff {cutoff:g}.")

    for (dataset, name, published_at, unit, direction), cohort in sorted(cohorts.items(), key=lambda pair: str(pair[0])):
        tier = "fast" if dataset == "latency" else WORKLOAD_DATASETS[(dataset, name)]
        ranks = all(e.rank is not None for e in cohort.values())
        lower = ranks or next(iter(cohort.values())).direction == "lower"
        values = {key: e.rank if ranks else e.score for key, e in cohort.items()}
        cutoff = _quartile(list(values.values()), 1 if lower else 3)
        metadata.thresholds.append(TierThreshold(
            tier=tier, dataset=f"{dataset}/{name}", sample_count=len(cohort), cohort=sorted(cohort),
            published_at=published_at,
            values={"maximum_rank" if ranks else "maximum_score" if lower else "minimum_score": cutoff},
        ))
        for key, evidence in cohort.items():
            value = values[key]
            qualifies = value <= cutoff if lower else value >= cutoff
            if qualifies:
                _join(eligible[key], tier, evidence, f"{dataset} {name} {'rank' if ranks else 'score'} {value:g} meets the Databricks cohort cutoff {cutoff:g}.")

    costs = {}
    for key, model in eligible.items():
        cloud_costs = {cloud: cost for cloud in model.availability
                       if (cost := _reference_cost(model, cloud, metadata)) is not None}
        if not cloud_costs:
            continue
        costs[key] = mean(cloud_costs.values())
        model.evidence.append(_price_evidence(key, model, cloud_costs, catalog.updated_at, metadata))

    if costs:
        budget = _quartile(list(costs.values()), 1)
        metadata.thresholds.append(TierThreshold(
            tier="budget", dataset="databricks-standard-price",
            sample_count=len(costs), cohort=sorted(costs), values={"maximum_reference_cost_usd": budget},
        ))
        for key, cost in costs.items():
            if cost <= budget:
                eligible[key].tiers.append(TierMembership(
                    tier="budget", reference_cost_usd=cost, evidence=[f"databricks-price:{key}:average"],
                    reason=f"Average standard reference request costs ${cost:g}, within the least expensive quartile (${budget:g}).",
                ))
        if intelligence:
            quality = _quartile([e.score for e in intelligence.values()], 2)
            median_cost = _quartile(list(costs.values()), 2)
            metadata.thresholds.append(TierThreshold(
                tier="value", dataset="artificial-analysis/intelligence_index+databricks-standard-price",
                sample_count=len(intelligence), cohort=sorted(intelligence),
                comparison_cohorts={"intelligence": sorted(intelligence), "reference_cost": sorted(costs)},
                values={"minimum_intelligence": quality, "maximum_reference_cost_usd": median_cost},
            ))
            for key, evidence in intelligence.items():
                if key not in costs or evidence.score < quality or costs[key] > median_cost:
                    continue
                dominated = any(
                    other != key and other in costs
                    and peer.score >= evidence.score and costs[other] <= costs[key]
                    and (peer.score > evidence.score or costs[other] < costs[key])
                    for other, peer in intelligence.items()
                )
                if not dominated:
                    eligible[key].tiers.append(TierMembership(
                        tier="value", reference_cost_usd=costs[key], evidence=[evidence.id, f"databricks-price:{key}:average"],
                        reason=f"Intelligence {evidence.score:g} and ${costs[key]:g} average reference cost meet the medians and have no dominating peer.",
                    ))
    catalog.selection = metadata


def add_existing_evidence(catalog: ModelCatalog) -> None:
    for key, model in catalog.models.items():
        evidence = list(model.evidence or [])
        for ranking in model.rankings:
            name = f"{ranking.domain}/{ranking.category}"
            evidence.append(ModelEvidence(
                id=f"arena:{key}:{name}:{ranking.source_model or key}", source="LM Arena", dataset="arena", name=name,
                source_model=ranking.source_model or key, rank=ranking.rank, published_at=ranking.published_at,
                variant=ranking.variant.model_dump() if ranking.variant else None,
                fetched_at=catalog.updated_at, sources=ranking.sources,
            ))
        for benchmark in model.benchmarks:
            evidence.append(ModelEvidence(
                id=f"livebench:{key}:{benchmark.name}:{benchmark.source_model or key}", source="LiveBench", dataset="livebench",
                name=benchmark.name, source_model=benchmark.source_model or key, score=benchmark.score, rank=benchmark.rank,
                published_at=benchmark.published_at,
                variant=benchmark.variant.model_dump() if benchmark.variant else None,
                fetched_at=catalog.updated_at, sources=benchmark.sources,
            ))
        if model.latency:
            evidence.append(ModelEvidence(
                id=f"latency:{key}", source="vicaroai/tokens-per-second", dataset="latency",
                name=f"response-{model.latency.measurements.completion_token_count}-tokens",
                source_model=key, score=model.latency.score, unit="milliseconds", direction="lower",
                published_at=model.latency.measurements.measured_at.date(), fetched_at=catalog.updated_at,
                sources=model.sources.get("latency", []),
            ))
        model.evidence = evidence


def _eligible(model: CatalogModel) -> bool:
    documented = any(
        urlsplit(source.url).hostname in {"docs.databricks.com", "learn.microsoft.com"}
        and "supported-models" in source.url
        for source in model.sources.get("availability", [])
    )
    return model.status == "active" and model.type == "chat" and documented and any(
        cloud.status == "active" and (cloud.service_name or cloud.endpoint_name)
        for cloud in model.availability.values()
    )


def _mark_evidence(model: CatalogModel, updated_at: datetime, maximum_speed_age: int) -> None:
    for evidence in model.evidence or []:
        if evidence.published_at and model.release_date and evidence.published_at < model.release_date:
            evidence.usable = False
            evidence.issue = "Evaluation predates this model's release."
        elif evidence.published_at and evidence.published_at > updated_at.date():
            evidence.usable = False
            evidence.issue = "Evaluation date is in the future."
        elif evidence.dataset == "latency" and (
            not evidence.published_at or (updated_at.date() - evidence.published_at).days > maximum_speed_age
        ):
            evidence.usable = False
            evidence.issue = "Latency measurement is older than the speed tier's freshness window."


def _reference_cost(model: CatalogModel, cloud: str, metadata: SelectionMetadata) -> float | None:
    price = model.price.get(cloud, {}).get("USD")
    if not _available(model, cloud) or not price or price.unit != "per_million_tokens":
        return None
    rates = price.rates
    pair = next(((rates[input_key], rates[output_key]) for input_key, output_key in (
        ("input", "output"), ("short_context_input", "short_context_output"),
    ) if input_key in rates and output_key in rates), None)
    if pair is None:
        return None
    input_rate, output_rate = pair
    return (metadata.reference_input_tokens * input_rate + metadata.reference_output_tokens * output_rate) / 1_000_000


def _available(model: CatalogModel, cloud: str) -> bool:
    availability = model.availability.get(cloud)
    return bool(availability and availability.status == "active" and (availability.service_name or availability.endpoint_name))


def _price_evidence(key: str, model: CatalogModel, cloud_costs: dict[str, float], fetched: datetime, policy: SelectionMetadata) -> ModelEvidence:
    return ModelEvidence(
        id=f"databricks-price:{key}:average", source="Databricks", dataset="databricks-standard-price",
        name="average_reference_cost", source_model=key, score=mean(cloud_costs.values()), direction="lower", unit="USD/reference-request",
        fetched_at=fetched, sources=model.sources.get("price", []),
        metadata={
            "input_tokens": policy.reference_input_tokens, "output_tokens": policy.reference_output_tokens,
            "aggregation": policy.price_aggregation, "cached_input": False,
            "priced_cloud_count": len(cloud_costs),
            "available_cloud_count": sum(_available(model, cloud) for cloud in model.availability),
            **{f"{cloud}_reference_cost_usd": cost for cloud, cost in cloud_costs.items()},
        },
    )


def _better(candidate: ModelEvidence, current: ModelEvidence) -> bool:
    if candidate.rank is not None and current.rank is not None:
        return candidate.rank < current.rank
    if candidate.score is not None and current.score is not None:
        return candidate.score < current.score if candidate.direction == "lower" else candidate.score > current.score
    return False


def _quartile(values: list[float], number: int) -> float:
    return values[0] if len(values) == 1 else quantiles(values, n=4, method="inclusive")[number - 1]


def _join(model: CatalogModel, tier: str, evidence: ModelEvidence, reason: str) -> None:
    # Multiple sources independently support one membership. Retain every supporting reference.
    existing = next((item for item in model.tiers if item.tier == tier), None)
    if existing:
        existing.evidence.append(evidence.id)
        existing.reason += f" {reason}"
    else:
        model.tiers.append(TierMembership(tier=tier, evidence=[evidence.id], reason=reason))
