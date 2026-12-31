"""Compute four overlapping model tiers from active Databricks evidence."""

from __future__ import annotations

from collections import defaultdict
from datetime import datetime
from statistics import quantiles
from urllib.parse import urlsplit

from .models import (
    _TIER_RULES as _RULES,
    CatalogModel, ModelCatalog, ModelEvidence, SelectionMetadata,
    TierDefinition, TierMembership, TierThreshold,
)


def classify_tiers(catalog: ModelCatalog, metadata: SelectionMetadata) -> None:
    """Recompute every model's tiers and record the thresholds in ``catalog.selection``."""
    fallback_rules = {item['tier']: item['reason'] for item in _RULES['fallbacks']}
    metadata.definitions = [TierDefinition.model_validate({
        **item, 'fallback_rule': fallback_rules[item['id']],
    }) for item in _RULES["definitions"]]
    metadata.thresholds = []
    eligible = {key: model for key, model in catalog.models.items() if _eligible(model)}
    if metadata.scope is None:
        metadata.scope = "global"
    metadata.candidate_ids = sorted(eligible)
    evaluation_time = metadata.evaluated_at or catalog.updated_at
    for model in catalog.models.values():
        model.tiers = []
        model.evidence = [item for item in model.evidence or [] if item.dataset != "databricks-standard-price"]
        _mark_evidence(model, evaluation_time, metadata.maximum_speed_age_days)
    _use_historical_latency(eligible, evaluation_time)

    intelligence = _intelligence_evidence(eligible)
    # Availability changes tier filters, never the comparable public measurement.
    if metadata.scope == "global":
        _reset_capability_levels(catalog, intelligence)
    _join_intelligence_tiers(eligible, intelligence, metadata)
    _join_fast_tier(eligible, metadata, evaluation_time)
    _join_economy_tier(eligible, metadata, catalog.updated_at)
    _apply_fallbacks(eligible)
    catalog.selection = metadata


def _intelligence_evidence(eligible: dict[str, CatalogModel]) -> dict[str, ModelEvidence]:
    """Each eligible model's usable Artificial Analysis intelligence score."""
    return {
        key: evidence
        for key, model in eligible.items()
        for evidence in model.evidence or []
        if evidence.usable
        and evidence.dataset == "artificial-analysis"
        and evidence.name == "intelligence_index"
        and evidence.score is not None
    }


def _latency_cohorts(
    eligible: dict[str, CatalogModel],
) -> dict[tuple[str, str, str | None, str | None], dict[str, ModelEvidence]]:
    """Best usable latency evidence per model; units and directions are separate evaluations."""
    cohorts = defaultdict(dict)
    for key, model in eligible.items():
        for evidence in model.evidence or []:
            measured = evidence.rank is not None or evidence.score is not None
            if not evidence.usable or not measured or evidence.dataset != "latency":
                continue
            cohort = cohorts[(evidence.dataset, evidence.name, evidence.unit, evidence.direction)]
            prior = cohort.get(key)
            if prior is None or _better(evidence, prior):
                cohort[key] = evidence
    return cohorts


def _reset_capability_levels(catalog: ModelCatalog, intelligence: dict[str, ModelEvidence]) -> None:
    for model in catalog.models.values():
        for item in model.evidence or []:
            if item.metadata:
                for field in ("capability_level", "capability_revision"):
                    item.metadata.pop(field, None)
    for item in intelligence.values():
        item.metadata = {**(item.metadata or {}), "capability_level": 0,
                         "capability_revision": _RULES["capability_revision"]}


def _join_intelligence_tiers(
    eligible: dict[str, CatalogModel], intelligence: dict[str, ModelEvidence], metadata: SelectionMetadata
) -> None:
    if not intelligence:
        return
    for rule in _RULES['intelligence']:
        level = rule["capability_level"]
        cutoff = _quartile([e.score for e in intelligence.values()], rule['quartile'])
        metadata.thresholds.append(TierThreshold(
            tier=rule['tier'], dataset="artificial-analysis/intelligence_index",
            sample_count=len(intelligence), cohort=sorted(intelligence),
            values={"minimum_intelligence": cutoff, "capability_level": level},
        ))
        for key, evidence in intelligence.items():
            if evidence.score < cutoff:
                continue
            if metadata.scope == "global":
                evidence.metadata["capability_level"] = max(evidence.metadata["capability_level"], level)
            _join(eligible[key], rule['tier'], evidence, f"Intelligence index {evidence.score:g} meets the Databricks cohort cutoff {cutoff:g}.")


def _join_fast_tier(
    eligible: dict[str, CatalogModel], metadata: SelectionMetadata, evaluation_time: datetime
) -> None:
    cohorts = _latency_cohorts(eligible)
    for (dataset, name, _unit, _direction), cohort in sorted(cohorts.items(), key=lambda pair: tuple(str(value or "") for value in pair[0])):
        ranks = all(e.rank is not None for e in cohort.values())
        lower = ranks or next(iter(cohort.values())).direction == "lower"
        values = {key: e.rank if ranks else e.score for key, e in cohort.items()}
        cutoff = _quartile(list(values.values()), 1 if lower else 3)
        metadata.thresholds.append(TierThreshold(
            tier="fast", dataset=f"{dataset}/{name}", sample_count=len(cohort), cohort=sorted(cohort),
            values={"maximum_rank" if ranks else "maximum_score" if lower else "minimum_score": cutoff},
        ))
        for key, evidence in cohort.items():
            value = values[key]
            if not (value <= cutoff if lower else value >= cutoff):
                continue
            _join(eligible[key], "fast", evidence, f"{dataset} {name} {'rank' if ranks else 'score'} {value:g} meets the Databricks cohort cutoff {cutoff:g}.")
            if (evaluation_time.date() - evidence.published_at).days > metadata.maximum_speed_age_days:
                next(item for item in eligible[key].tiers if item.tier == "fast").basis = 'stale'


def _join_economy_tier(
    eligible: dict[str, CatalogModel], metadata: SelectionMetadata, updated_at: datetime
) -> None:
    costs = {}
    for key, model in eligible.items():
        cloud_costs = {cloud: cost for cloud in sorted(model.availability)
                       if (cost := _reference_cost(model, cloud, metadata)) is not None}
        if not cloud_costs:
            continue
        costs[key] = _mean(list(cloud_costs.values()))
        model.evidence.append(_price_evidence(key, model, cloud_costs, updated_at, metadata))
    if not costs:
        return

    tolerance = metadata.cost_comparison_relative_tolerance
    budget = _quartile(list(costs.values()), 1)
    metadata.thresholds.append(TierThreshold(
        tier="economy", dataset="databricks-standard-price",
        sample_count=len(costs), cohort=sorted(costs), values={"maximum_reference_cost_usd": budget},
    ))
    for key, cost in costs.items():
        if cost <= budget or abs(cost - budget) <= tolerance * max(abs(cost), abs(budget)):
            eligible[key].tiers.append(TierMembership(
                tier="economy", basis='measured', reference_cost_usd=cost, evidence=[f"databricks-price:{key}:average"],
                reason=f"Average standard reference request costs ${cost:g}, within the least expensive quartile (${budget:g}).",
            ))


def _apply_fallbacks(eligible: dict[str, CatalogModel]) -> None:
    """Fill each tier that no eligible model joined from its configured source tier."""
    for fallback in _RULES['fallbacks']:
        tier = fallback['tier']
        if any(any(item.tier == tier for item in model.tiers) for model in eligible.values()):
            continue
        for model in eligible.values():
            source = next((item for item in model.tiers if item.tier == fallback['source']), None)
            if fallback['source'] != 'all' and source is None:
                continue
            model.tiers.append(TierMembership(
                tier=tier, basis='fallback', reason=fallback['reason'],
                evidence=list(source.evidence) if source else [],
            ))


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
        if not evidence.usable and evidence.issue not in {_RULES['stale_latency_issue'], _RULES['historical_latency_issue']}:
            continue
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
            evidence.issue = _RULES['stale_latency_issue']


def _use_historical_latency(eligible: dict[str, CatalogModel], evaluated_at: datetime) -> None:
    """Prefer recent speed data; otherwise reuse each model/metric's latest valid run."""
    if any(e.dataset == 'latency' and e.usable and (e.rank is not None or e.score is not None)
           for model in eligible.values() for e in model.evidence or []):
        return
    for model in eligible.values():
        groups = defaultdict(list)
        for evidence in model.evidence or []:
            if (evidence.dataset != 'latency' or not evidence.published_at
                or evidence.published_at > evaluated_at.date()
                or (model.release_date and evidence.published_at < model.release_date)
                or (evidence.rank is None and evidence.score is None)
                or (not evidence.usable and evidence.issue not in {
                    _RULES['stale_latency_issue'], _RULES['historical_latency_issue'],
                })):
                continue
            groups[(evidence.name, evidence.unit, evidence.direction)].append(evidence)
        for rows in groups.values():
            latest = max(row.published_at for row in rows)
            for evidence in rows:
                if evidence.published_at == latest:
                    evidence.usable = True
                    evidence.issue = _RULES['historical_latency_issue']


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
        name="average_reference_cost", source_model=key, score=_mean(list(cloud_costs.values())), direction="lower", unit="USD/reference-request",
        fetched_at=fetched, sources=model.sources.get("price", []),
        metadata={
            "input_tokens": policy.reference_input_tokens, "output_tokens": policy.reference_output_tokens,
            "aggregation": policy.price_aggregation, "cached_input": False,
            "priced_cloud_count": len(cloud_costs),
            "available_cloud_count": sum(_available(model, cloud) for cloud in model.availability),
            **{f"{cloud}_reference_cost_usd": cost for cloud, cost in cloud_costs.items()},
        },
    )


def _mean(values: list[float]) -> float:
    # Explicit accumulation matches JavaScript IEEE-754 arithmetic. Python's
    # sum/mean use different compensation and can move a cutoff by one ULP.
    total = 0.0
    for value in values:
        total += value
    return total / len(values)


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
        model.tiers.append(TierMembership(tier=tier, basis='measured', evidence=[evidence.id], reason=reason))
