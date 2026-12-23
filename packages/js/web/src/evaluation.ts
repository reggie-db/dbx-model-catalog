import type { CatalogModel, ModelEvidence } from "@dbx-tools/dbx-model-catalog/browser";

type RankingVariant = NonNullable<CatalogModel["rankings"][number]["variant"]>;
type BenchmarkVariant = NonNullable<CatalogModel["benchmarks"][number]["variant"]>;

export type EvaluationVariant = RankingVariant | BenchmarkVariant;
export type ReasoningCapability = CatalogModel["capabilities"]["reasoning"];

export function reasoningControlLabels(reasoning: ReasoningCapability) {
  if (!reasoning?.supported) return [];
  const labels: string[] = [...(reasoning.effort ?? [])];
  if (reasoning.toggle) labels.push("Toggle");
  if (reasoning.budget && (reasoning.budget.min != null || reasoning.budget.max != null)) {
    labels.push("Token budget");
  }
  return labels.length ? labels : ["Supported"];
}

export function reasoningBudgetLabel(
  budget: { max?: number | null; min?: number | null } | null | undefined,
) {
  if (!budget || (budget.min == null && budget.max == null)) return null;
  const format = (value: number) => new Intl.NumberFormat().format(value);
  if (budget.min != null && budget.max != null) {
    return budget.min === budget.max
      ? `${format(budget.min)} tokens`
      : `${format(budget.min)}–${format(budget.max)} tokens`;
  }
  return budget.min != null
    ? `At least ${format(budget.min)} tokens`
    : `Up to ${format(budget.max!)} tokens`;
}

export function evaluationVariantLabels(variant: EvaluationVariant | null | undefined) {
  if (!variant) return [];

  const labels: string[] = [];
  if (variant.reasoning_mode) labels.push(variant.reasoning_mode);

  const effort = variant.reasoning_effort;
  if (effort) labels.push(effort);
  if (variant.reasoning === true && !variant.reasoning_mode && !effort) labels.push("reasoning");

  return labels;
}

/** Share a reasoning label only when every result reports the same configuration. */
export function evaluationVariantContext(
  results: ReadonlyArray<Pick<CatalogModel["rankings"][number] | CatalogModel["benchmarks"][number], "variant">>,
) {
  const labels = [...new Set(results.map(result => evaluationVariantLabels(result.variant).join(" · ")))];
  return {
    sharedLabel: labels.length === 1 && labels[0] ? labels[0] : undefined,
    showColumn: labels.length > 1 && labels.some(Boolean),
  };
}

const evaluationNames: Record<string, string> = {
  "agents/agenticgamedev": "Agentic game development",
  "agents/agentichtmlslides": "Agentic HTML slides",
  "agents/agenticslides": "Agentic slides",
  "agents/agenticslides(html)": "Agentic slides (HTML)",
  "agents/agenticslides(python-pptx)": "Agentic slides (python-pptx)",
  "agents/androidnative": "Native Android apps",
  "agents/blender3d": "Blender 3D",
  "agents/codeart": "Code art",
  "agents/codetovideo": "Code to video",
  "agents/fullstack": "Full-stack apps",
  "agents/godotgamedev": "Godot games",
  "agents/htmlslides": "Slides (HTML)",
  "agents/mobileapps": "Mobile apps",
  "agents/pdf": "PDFs",
  "agents/pptxslides": "Slides (PPTX)",
  "agents/python-pptxslides": "Slides (python-pptx)",
  "agents/spreadsheet": "Spreadsheets",
  "agents/webapps": "Web apps",
  "models/3d": "3D",
  "models/asciiart": "ASCII art",
  "models/codecategories": "Code categories",
  "models/dataviz": "Data visualization",
  "models/gamedev": "Game development",
  "models/svg": "SVG",
  "models/uicomponent": "UI components",
  "models/website": "Websites",
  "response-512-tokens": "Response time, 512 tokens",
};

/** Reader-facing evaluation name; sources publish slugs such as `strategy_and_ops_index`. */
export function evaluationName({ name }: Pick<ModelEvidence, "name">): string {
  const known = evaluationNames[name];
  if (known) return known;
  const words = name.slice(name.lastIndexOf("/") + 1).replace(/_index$/, "").replaceAll("_", " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : name;
}

export function evaluationScore({ score, unit }: Pick<ModelEvidence, "score" | "unit">): string {
  if (score == null) return "—";
  return unit === "milliseconds"
    ? `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(score / 1000)} s`
    : new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(score);
}

const evaluationKey = (evidence: ModelEvidence) => `${evidence.dataset}\n${evidence.name}\n${evidence.unit ?? ""}`;

export type EvaluationScores = ReadonlyMap<string, readonly number[]>;

/** Every usable catalog score per evaluation, for placing one model among the others. */
export function evaluationScores(models: Iterable<Pick<CatalogModel, "evidence">>): EvaluationScores {
  const scores = new Map<string, number[]>();
  for (const model of models) {
    for (const evidence of model.evidence ?? []) {
      if (evidence.usable === false || evidence.score == null) continue;
      const key = evaluationKey(evidence);
      const values = scores.get(key);
      if (values) values.push(evidence.score);
      else scores.set(key, [evidence.score]);
    }
  }
  return scores;
}

/** Position among scored catalog models. Ties share a place; a lone score has no comparison. */
export function evaluationStanding(evidence: ModelEvidence, scores: EvaluationScores) {
  const values = scores.get(evaluationKey(evidence));
  const { score } = evidence;
  if (evidence.usable === false || score == null || !values || values.length < 2) return undefined;
  const place = 1 + values.filter(value => evidence.direction === "lower" ? value < score : value > score).length;
  return { place, total: values.length };
}

export interface EvaluationSection {
  readonly title: string;
  readonly evidence: readonly ModelEvidence[];
}

/** One section per source; Design Arena scores models and agents on separate leaderboards. */
export function evaluationSections(evidence: readonly ModelEvidence[]): EvaluationSection[] {
  const sections = new Map<string, ModelEvidence[]>();
  for (const item of evidence) {
    const kind = item.name.startsWith("agents/") ? " · Agents" : item.name.startsWith("models/") ? " · Models" : "";
    const title = `${item.dataset === "latency" ? "Speed" : item.source}${kind}`;
    const items = sections.get(title);
    if (items) items.push(item);
    else sections.set(title, [item]);
  }
  return [...sections].map(([title, items]) => ({ title, evidence: items }));
}
