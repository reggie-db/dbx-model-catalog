import { describe, expect, test } from "bun:test";
import { ModelCatalogSchema, type CatalogModel } from "@dbx-tools/dbx-model-catalog/browser";
import { MODEL_CATALOG_JSON_SCHEMA } from "../../client/src/_generated/json-schema.js";
import catalog from "../catalog.json";
import { tierChipLabels, tierLabel } from "../src/tiers.js";

const published = ModelCatalogSchema.parse(catalog);
const model: CatalogModel = {
  ...Object.values(published.models)[0],
  availability: {
    aws: { status: "active", serving_modes: [] },
    azure: { status: "active", serving_modes: [] },
    gcp: { status: "retired", serving_modes: [] },
  },
  tiers: [
    { tier: "frontier", reason: "Quality", evidence: [] },
    { tier: "value", reason: "Cost", evidence: [] },
    { tier: "budget", reason: "Cost", evidence: [] },
  ],
};

describe("tier presentation", () => {
  test("covers the generated tier enum using published definitions and labels", () => {
    const definitions = published.selection?.definitions ?? [];
    const defined = definitions.map(definition => definition.id);
    expect([...defined].sort()).toEqual([...MODEL_CATALOG_JSON_SCHEMA.$defs.TierMembership.properties.tier.enum].sort());
    expect(new Set(defined).size).toBe(defined.length);
    for (const definition of definitions) {
      expect(tierLabel(definition.id).length).toBeGreaterThan(0);
      expect(definition.rule.length).toBeGreaterThan(0);
    }
    for (const record of Object.values(published.models)) {
      for (const membership of record.tiers ?? []) expect(defined).toContain(membership.tier);
    }
  });

  test("keeps tier labels global when cloud availability differs", () => {
    expect(tierChipLabels(model.tiers!)).toEqual(["Frontier", "Value", "Budget"]);
    const otherCloud = { ...model, availability: { azure: model.availability.azure! } };
    expect(tierChipLabels(otherCloud.tiers!)).toEqual(tierChipLabels(model.tiers!));
    expect(tierLabel("agentic-coding")).toBe("Agentic coding");
    expect(tierChipLabels([])).toEqual([]);
  });

  test("the shared contract rejects provider-specific tier memberships", () => {
    expect(ModelCatalogSchema.safeParse({ ...published, models: { model: {
      ...model, tiers: [{ ...model.tiers![0], cloud: "azure" }],
    } } }).success).toBe(false);
    expect(MODEL_CATALOG_JSON_SCHEMA.$defs.TierMembership.properties).not.toHaveProperty("cloud");
    expect(MODEL_CATALOG_JSON_SCHEMA.$defs.TierThreshold.properties).not.toHaveProperty("cloud");
  });
});
