import { describe, expect, test } from "bun:test";
import { createModelCatalogIndex, enrichLiveModels } from "../src/catalog-index.js";
import { modelIdentities } from "../src/identity.js";
import {
  CatalogCapabilitiesSchema,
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
