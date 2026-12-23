import { describe, expect, test } from "bun:test";
import {
  evaluationName,
  evaluationScore,
  evaluationScores,
  evaluationSections,
  evaluationStanding,
  evaluationVariantContext,
  evaluationVariantLabels,
  reasoningBudgetLabel,
  reasoningControlLabels,
} from "../src/evaluation.js";

test("labels thinking and reasoning effort independently", () => {
  expect(evaluationVariantLabels({
    reasoning: true,
    reasoning_effort: "max",
    reasoning_mode: "thinking",
  })).toEqual(["thinking", "max"]);
});

test("labels reasoning when no mode or effort is available", () => {
  expect(evaluationVariantLabels({ reasoning: true })).toEqual(["reasoning"]);
});

test("labels model-supported reasoning controls", () => {
  expect(reasoningControlLabels({
    supported: true,
    effort: ["low", "medium", "high", "xhigh", "max"],
    toggle: true,
    budget: { min: 1024, max: 32768 },
  })).toEqual([
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
    "Toggle",
    "Token budget",
  ]);
  expect(reasoningBudgetLabel({ min: 1024, max: 32768 })).toBe("1,024–32,768 tokens");
});

test("summarizes a shared reasoning variant without repeating it on every ranking", () => {
  expect(evaluationVariantContext([
    { variant: { reasoning_effort: "high" } },
    { variant: { reasoning_effort: "high" } },
  ])).toEqual({ sharedLabel: "high", showColumn: false });
  expect(evaluationVariantContext([
    { variant: { reasoning_effort: "high" } },
    { variant: { reasoning_effort: "max" } },
  ])).toEqual({ sharedLabel: undefined, showColumn: true });
  expect(evaluationVariantContext([
    { variant: { reasoning_mode: "thinking", reasoning_effort: "high" } },
    { variant: { reasoning_mode: "thinking", reasoning_effort: "max" } },
  ])).toEqual({ sharedLabel: undefined, showColumn: true });
  expect(evaluationVariantContext([
    { variant: null },
    { variant: { reasoning_effort: "high" } },
  ])).toEqual({ sharedLabel: undefined, showColumn: true });
  expect(evaluationVariantContext([{ variant: null }])).toEqual({
    sharedLabel: undefined,
    showColumn: false,
  });
});

describe("evaluation standings", () => {
  const evidence = (score: number | null, extra = {}) => ({
    id: `e${score}`, source: "Source", dataset: "data", name: "strategy_and_ops_index", source_model: "m",
    score, direction: "higher" as const, fetched_at: "2026-12-22T00:00:00Z", sources: [], usable: true, ...extra,
  });

  test("places scores by direction, shares ties, and ignores unusable scores", () => {
    const scores = evaluationScores([90, 80, 80, 70].map(score => ({ evidence: [evidence(score)] }))
      .concat({ evidence: [evidence(99, { usable: false })] }));
    expect(evaluationStanding(evidence(90), scores)).toEqual({ place: 1, total: 4 });
    expect(evaluationStanding(evidence(80), scores)).toEqual({ place: 2, total: 4 });
    expect(evaluationStanding(evidence(70, { direction: "lower" }), scores)).toEqual({ place: 1, total: 4 });
    expect(evaluationStanding(evidence(99, { usable: false }), scores)).toBeUndefined();
    expect(evaluationStanding(evidence(5), evaluationScores([{ evidence: [evidence(5)] }]))).toBeUndefined();
  });

  test("names evaluations and splits sources into sections", () => {
    expect(evaluationName({ name: "strategy_and_ops_index" })).toBe("Strategy and ops");
    expect(evaluationName({ name: "models/uicomponent" })).toBe("UI components");
    expect(evaluationName({ name: "models/new_board" })).toBe("New board");
    expect(evaluationScore({ score: 3840, unit: "milliseconds" })).toBe("3.84 s");
    expect(evaluationSections([
      evidence(1), evidence(2, { name: "models/svg" }), evidence(3, { name: "agents/pdf" }),
    ]).map(section => section.title)).toEqual(["Source", "Source · Models", "Source · Agents"]);
  });
});
