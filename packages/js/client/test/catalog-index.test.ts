import { z } from "zod";
import { describe, expect, test } from "bun:test";
import { createModelCatalogIndex, enrichLiveModels } from "../src/catalog-index.js";
import { modelIdentities } from "../src/identity.js";
import { SELECTION_RULES } from "../src/_generated/selection-rules.js";
import {
  CatalogCapabilitiesSchema,
  ModelGroupSchema,
  ModelGroupDefinitionSchema,
  ModelGroupMembershipSchema,
  CatalogModelRecordSchema,
  CatalogStatusSchema,
  parseCatalogSearchIndex,
  parseCatalogModelRecord,
  parseModelCatalog,
} from "../src/validation.js";

const catalog = parseModelCatalog(
  await Bun.file(new URL("../../web/catalog.json", import.meta.url)).json(),
);
const searchIndex = parseCatalogSearchIndex(
  await Bun.file(new URL("../../web/search-index.json", import.meta.url)).json(),
);
const modelCatalogIndex = createModelCatalogIndex(catalog, searchIndex);

describe("model catalog index (Node-only APIs)", () => {
  test("keeps undocumented live models while enriching known endpoints", () => {
    const live = [
      { name: "workspace-custom-model" },
      { name: "databricks-claude-sonnet-4-6", service: "system.ai.claude-sonnet-4-6" },
    ];
    const enriched = enrichLiveModels(
      modelCatalogIndex,
      live,
      model => [model.name, ...(model.service ? [model.service] : [])],
    );

    expect(enriched).toHaveLength(2);
    expect(enriched[0]?.published).toBeUndefined();
    expect(enriched[1]?.published?.record.id).toBe(modelCatalogIndex.resolve("system.ai.claude-sonnet-4-6")?.record.id);
  });
});

test("classifies a canonical system service and preserves its endpoint alias", () => {
  const record = parseCatalogModelRecord({
    ...modelCatalogIndex.records[0],
    id: "system.ai.gpt-test",
    aliases: ["databricks-gpt-test"],
  });
  expect(modelIdentities(record)).toEqual([
    { kind: "model-service", value: "system.ai.gpt-test" },
    { kind: "endpoint", value: "databricks-gpt-test" },
  ]);
});

test("rejects untrusted catalog payloads that only satisfy TypeScript casts", () => {
  expect(() => parseModelCatalog({ schema_version: 16, models: {} })).toThrow();
});

test("exports composable runtime schemas for catalog-owned contracts", () => {
  const record = modelCatalogIndex.records[0];
  if (!record) throw new Error("Catalog is empty");
  expect(CatalogModelRecordSchema.parse(record)).toEqual(record);
  expect(parseCatalogModelRecord(record)).toEqual(record);
  expect(CatalogCapabilitiesSchema.parse(record.capabilities)).toEqual(record.capabilities);
  expect(CatalogStatusSchema.parse(record.status)).toBe(record.status);
  expect(() => CatalogModelRecordSchema.parse({ id: record.id })).toThrow();
});


test("described model group schemas compose into LLM tool arguments", () => {
  const request = z.object({ group: ModelGroupSchema });
  const schema = z.toJSONSchema(request);
  const groupSchema = schema.properties?.group;
  if (!groupSchema || typeof groupSchema === "boolean") throw new Error("Missing group argument schema");
  expect(groupSchema.enum).toEqual(["frontier", "advanced", "fast", "economy"]);
  const description = groupSchema.description ?? "";
  for (const definition of catalog.selection!.definitions!) {
    expect(description).toContain(definition.description);
    expect(ModelGroupDefinitionSchema.parse(definition)).toEqual(definition);
    const rule = SELECTION_RULES.definitions.find(({ id }) => id === definition.id);
    expect(definition.description).toBe(rule?.description as string);
    expect(definition.use_cases).toEqual([...(rule?.use_cases ?? [])]);
    expect(definition.use_cases?.length).toBeGreaterThan(0);
    for (const useCase of definition.use_cases ?? []) expect(description).toContain(useCase);
  }
  expect(description).toContain("Reasoning effort is a separate");
  for (const group of ["frontier", "advanced", "fast", "economy"]) expect(request.safeParse({ group }).success).toBe(true);
  for (const group of ["max", "value", "coding", "budget", "fast-azure"]) expect(request.safeParse({ group }).success).toBe(false);
  const member = Object.values(catalog.models).flatMap(model => model.tiers ?? [])[0]!;
  expect(ModelGroupMembershipSchema.parse(member)).toEqual(member);
});

test("group use cases reject invalid task patterns and default independently for older definitions", () => {
  const definition = {
    id: "advanced", description: "Investigate and verify work.",
    kind: "objective", rule: "Measured capability.",
  };
  const first = ModelGroupDefinitionSchema.parse(definition);
  const second = ModelGroupDefinitionSchema.parse(definition);
  expect(first.use_cases).toEqual([]);
  expect(second.use_cases).toEqual([]);
  first.use_cases!.push("Inspect backlog completion evidence");
  expect(second.use_cases).toEqual([]);
  expect(ModelGroupDefinitionSchema.parse({ ...definition, use_cases: first.use_cases })).toEqual(first);
  for (const invalid of [[""], [" \t\n"], [42], "Coding", null]) {
    expect(ModelGroupDefinitionSchema.safeParse({ ...definition, use_cases: invalid }).success).toBe(false);
  }
});
