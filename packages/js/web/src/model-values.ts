import type { CatalogModel, CatalogModelRecord } from "@dbx-tools/dbx-model-catalog/browser";
import { reasoningControlLabels } from "./evaluation.js";

export type Cloud = "aws" | "azure" | "gcp";

export interface CatalogRow extends CatalogModelRecord {
  searchRank: number;
}

const capabilityLabels = {
  apply_patch: "Apply patch",
  attachments: "Attachments",
  responses: "Responses API",
  structured_output: "Structured output",
  tools: "Tools",
  web_search: "Web search",
} as const;

type CapabilityName = keyof typeof capabilityLabels;

export function activeCapabilities(model: CatalogModel) {
  return (Object.keys(capabilityLabels) as CapabilityName[])
    .filter(name => model.capabilities?.[name] === true)
    .map(name => capabilityLabels[name]);
}

export function activeClouds(model: CatalogModel) {
  return (Object.entries(model.availability ?? {}) as Array<[Cloud, { status: string }]>)
    .filter(([, availability]) => availability?.status !== "retired")
    .map(([cloud]) => cloud);
}

export function servingModes(model: CatalogModel) {
  return [...new Set(Object.values(model.availability).flatMap(availability => availability.serving_modes))];
}

export function modelReasoningLabels(model: CatalogModel) {
  return reasoningControlLabels(model.capabilities.reasoning);
}

export function bestOverallRanking(model: CatalogModel) {
  return model.rankings
    .filter(ranking => ranking.category.toLocaleLowerCase() === "overall")
    .sort((left, right) => left.rank - right.rank)[0];
}

export function bestCategoryRanking(model: CatalogModel) {
  return model.rankings
    .filter(ranking => ranking.category.toLocaleLowerCase() !== "overall")
    .sort((left, right) => left.rank - right.rank)[0];
}

export function topBenchmark(model: CatalogModel) {
  return [...model.benchmarks].sort((left, right) => left.rank - right.rank)[0];
}

export function searchText(id: string, model: CatalogModel) {
  return [
    id,
    model.name,
    model.description,
    model.publisher,
    model.family,
    model.license,
    ...model.aliases,
    ...model.tasks,
    ...model.use_cases,
    ...model.modalities.input,
    ...model.modalities.output,
    ...activeCapabilities(model),
    ...(model.capabilities.reasoning?.supported ? ["reasoning", ...modelReasoningLabels(model)] : []),
    ...activeClouds(model),
    ...servingModes(model),
    ...model.notices.flatMap(notice => [notice.kind, notice.title, notice.text]),
    ...model.rankings.flatMap(ranking => [ranking.domain, ranking.category]),
    ...model.benchmarks.map(benchmark => benchmark.name),
  ]
    .filter(Boolean)
    .join(" ")
    .toLocaleLowerCase();
}
