import type {
  CatalogModel,
  ModelCatalog,
  ModelEvidence,
  SelectionMetadata,
  TierMembership,
} from "./_generated/schemas.js";
import { SELECTION_RULES } from "./_generated/selection-rules.js";

type TierId = TierMembership["tier"];
type Cohort = {
  dataset: string;
  name: string;
  publishedAt: string | null;
  unit: string | null;
  direction: ModelEvidence["direction"];
  evidence: Map<string, ModelEvidence>;
};

const workloadTiers = new Map(SELECTION_RULES.workloads.map(rule => [
  JSON.stringify([rule.dataset, rule.name]), rule.tier as TierId,
]));

/** Python-owned policy applied to a caller-owned copy of one eligible catalog snapshot. */
export function classifyTiers(catalog: ModelCatalog, metadata: SelectionMetadata): void {
  metadata.definitions = SELECTION_RULES.definitions.map(definition => ({
    ...definition,
    fallback_rule: SELECTION_RULES.fallbacks.find(fallback => fallback.tier === definition.id)!.reason,
  }));
  metadata.thresholds = [];
  const evaluatedAt = metadata.evaluated_at ?? catalog.updated_at;
  const eligible = new Map(Object.entries(catalog.models).filter(([, model]) => tierEligible(model)));
  if (metadata.scope != null) metadata.candidate_ids = [...eligible.keys()].sort();
  for (const model of Object.values(catalog.models)) {
    model.tiers = [];
    model.evidence = (model.evidence ?? []).filter(evidence => evidence.dataset !== "databricks-standard-price");
    markEvidence(model, evaluatedAt, metadata.maximum_speed_age_days);
  }
  reviveHistoricalLatency(eligible, evaluatedAt);

  const intelligence = new Map<string, ModelEvidence>();
  const cohorts = new Map<string, Cohort>();
  for (const [id, model] of eligible) {
    for (const evidence of model.evidence ?? []) {
      if (evidence.usable === false) continue;
      if (evidence.dataset === "artificial-analysis" && evidence.name === "intelligence_index" && evidence.score != null) {
        intelligence.set(id, evidence);
      }
      const workload = workloadTiers.has(JSON.stringify([evidence.dataset, evidence.name]));
      if ((evidence.rank != null || evidence.score != null) && (workload || evidence.dataset === "latency")) {
        const publishedAt = evidence.dataset === "latency" ? null : evidence.published_at ?? null;
        const direction = evidence.direction ?? "higher";
        const key = JSON.stringify([evidence.dataset, evidence.name, publishedAt, evidence.unit ?? null, direction]);
        let cohort = cohorts.get(key);
        if (!cohort) {
          cohort = { dataset: evidence.dataset, name: evidence.name, publishedAt, unit: evidence.unit ?? null, direction, evidence: new Map() };
          cohorts.set(key, cohort);
        }
        const prior = cohort.evidence.get(id);
        if (!prior || better(evidence, prior)) cohort.evidence.set(id, evidence);
      }
    }
  }

  if (intelligence.size) {
    const cutoff = quartile([...intelligence.values()].map(evidence => evidence.score!), 3);
    metadata.thresholds.push({
      tier: "frontier", dataset: "artificial-analysis/intelligence_index",
      sample_count: intelligence.size, cohort: [...intelligence.keys()].sort(), values: { minimum_intelligence: cutoff },
    });
    for (const [id, evidence] of intelligence) {
      if (evidence.score! >= cutoff) join(eligible.get(id)!, "frontier", evidence,
        `Intelligence index ${general(evidence.score!)} meets the Databricks cohort cutoff ${general(cutoff)}.`);
    }
  }

  for (const cohort of [...cohorts.values()].sort(compareCohorts)) {
    const tier = cohort.dataset === "latency" ? "fast" : workloadTiers.get(JSON.stringify([cohort.dataset, cohort.name]))!;
    const ranks = [...cohort.evidence.values()].every(evidence => evidence.rank != null);
    const lower = ranks || cohort.direction === "lower";
    const values = new Map([...cohort.evidence].map(([id, evidence]) => [id, (ranks ? evidence.rank : evidence.score)!]));
    const cutoff = quartile([...values.values()], lower ? 1 : 3);
    metadata.thresholds.push({
      tier, dataset: `${cohort.dataset}/${cohort.name}`, sample_count: cohort.evidence.size,
      cohort: [...cohort.evidence.keys()].sort(), published_at: cohort.publishedAt,
      values: { [ranks ? "maximum_rank" : lower ? "maximum_score" : "minimum_score"]: cutoff },
    });
    for (const [id, evidence] of cohort.evidence) {
      const value = values.get(id)!;
      if (lower ? value <= cutoff : value >= cutoff) join(eligible.get(id)!, tier, evidence,
        `${cohort.dataset} ${cohort.name} ${ranks ? "rank" : "score"} ${general(value)} meets the Databricks cohort cutoff ${general(cutoff)}.`,
        cohort.dataset === "latency" && evidence.published_at
          && dateDays(evaluatedAt) - dateDays(evidence.published_at) > metadata.maximum_speed_age_days ? "stale" : "measured");
    }
  }

  const costs = new Map<string, number>();
  for (const [id, model] of eligible) {
    const cloudCosts: Record<string, number> = {};
    for (const cloud of Object.keys(model.availability).sort()) {
      const cost = referenceCost(model, cloud, metadata);
      if (cost != null) cloudCosts[cloud] = cost;
    }
    if (!Object.keys(cloudCosts).length) continue;
    const cost = mean(Object.values(cloudCosts));
    costs.set(id, cost);
    model.evidence!.push({
      id: `databricks-price:${id}:average`, source: "Databricks", dataset: "databricks-standard-price",
      name: "average_reference_cost", source_model: id, score: cost, direction: "lower", unit: "USD/reference-request",
      fetched_at: catalog.updated_at, sources: model.sources.price ?? [], usable: true,
      metadata: {
        input_tokens: metadata.reference_input_tokens, output_tokens: metadata.reference_output_tokens,
        aggregation: metadata.price_aggregation, cached_input: false,
        priced_cloud_count: Object.keys(cloudCosts).length,
        available_cloud_count: Object.keys(model.availability).filter(cloud => available(model, cloud)).length,
        ...Object.fromEntries(Object.entries(cloudCosts).map(([cloud, value]) => [`${cloud}_reference_cost_usd`, value])),
      },
    });
  }

  if (costs.size) {
    const tolerance = metadata.cost_comparison_relative_tolerance;
    const costLe = (left: number, right: number) => left <= right
      || Math.abs(left - right) <= tolerance * Math.max(Math.abs(left), Math.abs(right));
    const budget = quartile([...costs.values()], 1);
    metadata.thresholds.push({ tier: "budget", dataset: "databricks-standard-price", sample_count: costs.size,
      cohort: [...costs.keys()].sort(), values: { maximum_reference_cost_usd: budget } });
    for (const [id, cost] of costs) {
      if (costLe(cost, budget)) eligible.get(id)!.tiers!.push({
        tier: "budget", basis: "measured", reference_cost_usd: cost, evidence: [`databricks-price:${id}:average`],
        reason: `Average standard reference request costs $${general(cost)}, within the least expensive quartile ($${general(budget)}).`,
      });
    }
    if (intelligence.size) {
      const quality = quartile([...intelligence.values()].map(evidence => evidence.score!), 2);
      const medianCost = quartile([...costs.values()], 2);
      metadata.thresholds.push({
        tier: "value", dataset: "artificial-analysis/intelligence_index+databricks-standard-price",
        sample_count: intelligence.size, cohort: [...intelligence.keys()].sort(),
        comparison_cohorts: { intelligence: [...intelligence.keys()].sort(), reference_cost: [...costs.keys()].sort() },
        values: { minimum_intelligence: quality, maximum_reference_cost_usd: medianCost },
      });
      for (const [id, evidence] of intelligence) {
        const cost = costs.get(id);
        if (cost == null || evidence.score! < quality || !costLe(cost, medianCost)) continue;
        const dominated = [...intelligence].some(([other, peer]) => other !== id && costs.has(other)
          && peer.score! >= evidence.score! && costLe(costs.get(other)!, cost)
          && (peer.score! > evidence.score! || !costLe(cost, costs.get(other)!)));
        if (!dominated) eligible.get(id)!.tiers!.push({
          tier: "value", basis: "measured", reference_cost_usd: cost, evidence: [evidence.id, `databricks-price:${id}:average`],
          reason: `Intelligence ${general(evidence.score!)} and $${general(cost)} average reference cost meet the medians and have no dominating peer.`,
        });
      }
    }
  }
  fillEmptyTiers(eligible);
  catalog.selection = metadata;
}

function fillEmptyTiers(eligible: ReadonlyMap<string, CatalogModel>): void {
  for (const fallback of SELECTION_RULES.fallbacks) {
    if ([...eligible.values()].some(model => model.tiers?.some(member => member.tier === fallback.tier))) continue;
    for (const model of eligible.values()) {
      const inherited = model.tiers?.find(member => member.tier === fallback.source);
      if (fallback.source !== "all" && !inherited) continue;
      model.tiers!.push({ tier: fallback.tier, basis: "fallback", reason: fallback.reason,
        evidence: [...(inherited?.evidence ?? [])] });
    }
  }
}

function reviveHistoricalLatency(eligible: ReadonlyMap<string, CatalogModel>, evaluatedAt: string): void {
  const measured = (evidence: ModelEvidence) => evidence.dataset === "latency"
    && (evidence.rank != null || evidence.score != null);
  if ([...eligible.values()].some(model => model.evidence?.some(evidence => measured(evidence) && evidence.usable !== false))) return;
  for (const model of eligible.values()) {
    const historical = (model.evidence ?? []).filter(evidence => measured(evidence)
      && evidence.published_at && evidence.published_at <= evaluatedAt.slice(0, 10)
      && (!model.release_date || evidence.published_at >= model.release_date)
      && (evidence.usable !== false || evidence.issue === SELECTION_RULES.stale_latency_issue
        || evidence.issue === SELECTION_RULES.historical_latency_issue));
    const latest = new Map<string, string>();
    for (const evidence of historical) {
      const key = JSON.stringify([evidence.name, evidence.unit ?? null, evidence.direction ?? "higher"]);
      if (evidence.published_at! > (latest.get(key) ?? "")) latest.set(key, evidence.published_at!);
    }
    for (const evidence of historical) {
      const key = JSON.stringify([evidence.name, evidence.unit ?? null, evidence.direction ?? "higher"]);
      if (evidence.published_at !== latest.get(key)) continue;
      evidence.usable = true;
      evidence.issue = SELECTION_RULES.historical_latency_issue;
    }
  }
}

function tierEligible(model: CatalogModel): boolean {
  const documented = (model.sources.availability ?? []).some(source => {
    if (!URL.canParse(source.url)) return false;
    const hostname = new URL(source.url).hostname;
    return (hostname === "docs.databricks.com" || hostname === "learn.microsoft.com") && source.url.includes("supported-models");
  });
  return model.status === "active" && model.type === "chat" && documented
    && Object.keys(model.availability).some(cloud => available(model, cloud));
}

function available(model: CatalogModel, cloud: string): boolean {
  const availability = model.availability[cloud];
  return availability?.status === "active" && Boolean(availability.service_name || availability.endpoint_name);
}

function markEvidence(model: CatalogModel, evaluatedAt: string, maximumSpeedAge: number): void {
  for (const evidence of model.evidence ?? []) {
    if (evidence.usable === false && evidence.issue !== SELECTION_RULES.stale_latency_issue
      && evidence.issue !== SELECTION_RULES.historical_latency_issue) continue;
    if (evidence.published_at && model.release_date && evidence.published_at < model.release_date) {
      evidence.usable = false;
      evidence.issue = "Evaluation predates this model's release.";
    } else if (evidence.published_at && evidence.published_at > evaluatedAt.slice(0, 10)) {
      evidence.usable = false;
      evidence.issue = "Evaluation date is in the future.";
    } else if (evidence.dataset === "latency" && (!evidence.published_at
      || (dateDays(evaluatedAt) - dateDays(evidence.published_at)) > maximumSpeedAge)) {
      evidence.usable = false;
      evidence.issue = SELECTION_RULES.stale_latency_issue;
    }
  }
}

function referenceCost(model: CatalogModel, cloud: string, metadata: SelectionMetadata): number | undefined {
  const price = model.price[cloud]?.USD;
  if (!available(model, cloud) || price?.unit !== "per_million_tokens") return undefined;
  const rates = price.rates;
  for (const [input, output] of [["input", "output"], ["short_context_input", "short_context_output"]]) {
    if (rates[input!] != null && rates[output!] != null) {
      return (metadata.reference_input_tokens * rates[input!]! + metadata.reference_output_tokens * rates[output!]!) / 1_000_000;
    }
  }
  return undefined;
}

function better(candidate: ModelEvidence, current: ModelEvidence): boolean {
  if (candidate.rank != null && current.rank != null) return candidate.rank < current.rank;
  if (candidate.score != null && current.score != null) return candidate.direction === "lower"
    ? candidate.score < current.score : candidate.score > current.score;
  return false;
}

function join(model: CatalogModel, tier: TierId, evidence: ModelEvidence, reason: string, basis: TierMembership["basis"] = "measured"): void {
  const existing = model.tiers!.find(item => item.tier === tier);
  if (existing) { existing.evidence.push(evidence.id); existing.reason += ` ${reason}`; }
  else model.tiers!.push({ tier, basis, evidence: [evidence.id], reason });
}

function quartile(values: number[], number: number): number {
  const sorted = [...values].sort((left, right) => left - right);
  if (sorted.length === 1) return sorted[0]!;
  const m = sorted.length - 1;
  const j = Math.floor(number * m / 4);
  const delta = number * m % 4;
  return (sorted[j]! * (4 - delta) + sorted[j + 1]! * delta) / 4;
}

function mean(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0) / values.length;
}

function dateDays(value: string): number {
  return Math.floor(Date.parse(`${value.slice(0, 10)}T00:00:00Z`) / 86_400_000);
}

function general(value: number): string {
  if (value === 0) return "0";
  const [mantissa, rawExponent] = value.toExponential(5).split("e");
  const exponent = Number(rawExponent);
  if (exponent < -4 || exponent >= 6) return `${mantissa!.replace(/\.?0+$/, "")}e${exponent < 0 ? "-" : "+"}${String(Math.abs(exponent)).padStart(2, "0")}`;
  return Number(value.toPrecision(6)).toString();
}

function compareCohorts(left: Cohort, right: Cohort): number {
  const key = (cohort: Cohort) => [cohort.dataset, cohort.name, cohort.publishedAt, cohort.unit, cohort.direction ?? "higher"];
  const a = key(left), b = key(right);
  for (let index = 0; index < a.length; index++) {
    const l = a[index] ?? "", r = b[index] ?? "";
    if (l !== r) return l < r ? -1 : 1;
  }
  return 0;
}
