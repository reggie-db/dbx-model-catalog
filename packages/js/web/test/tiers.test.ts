import { describe, expect, test } from "bun:test";
import { ModelCatalogSchema, ModelGroupSchema, type CatalogModel } from "@dbx-tools/dbx-model-catalog/browser";
import { z } from "zod";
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
    { tier: "advanced", reason: "Capability", evidence: [] },
    { tier: "economy", reason: "Cost", evidence: [] },
  ],
};

describe("model group presentation", () => {
  test("covers the generated group enum using published definitions and labels", () => {
    const definitions = published.selection?.definitions ?? [];
    const defined = definitions.map(definition => definition.id);
    const schemaGroups = ModelGroupSchema.array().parse(z.toJSONSchema(ModelGroupSchema).enum);
    expect([...defined].sort()).toEqual(schemaGroups.sort());
    expect([...defined].sort()).toEqual(["advanced", "economy", "fast", "frontier"]);
    expect(new Set(defined).size).toBe(defined.length);
    for (const definition of definitions) {
      expect(tierLabel(definition.id).length).toBeGreaterThan(0);
      expect(definition.description.length).toBeGreaterThan(0);
      expect(definition.rule.length).toBeGreaterThan(0);
    }
    for (const record of Object.values(published.models)) {
      for (const membership of record.tiers ?? []) expect(defined).toContain(membership.tier);
    }
  });

  test("keeps group labels global when cloud availability differs", () => {
    expect(tierChipLabels(model.tiers!)).toEqual(["Frontier", "Advanced", "Economy"]);
    const otherCloud = { ...model, availability: { azure: model.availability.azure! } };
    expect(tierChipLabels(otherCloud.tiers!)).toEqual(tierChipLabels(model.tiers!));
    expect(tierLabel("fast")).toBe("Fast");
    expect(tierChipLabels([])).toEqual([]);
  });

  test("the shared contract rejects provider-specific group memberships", () => {
    expect(ModelCatalogSchema.safeParse({ ...published, models: { model: {
      ...model, tiers: [{ ...model.tiers![0], cloud: "azure" }],
    } } }).success).toBe(false);
    expect(MODEL_CATALOG_JSON_SCHEMA.$defs.TierMembership.properties).not.toHaveProperty("cloud");
    expect(MODEL_CATALOG_JSON_SCHEMA.$defs.TierThreshold.properties).not.toHaveProperty("cloud");
  });
});
