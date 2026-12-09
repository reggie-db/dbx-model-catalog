import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import {
  type CatalogSearchIndexPayload,
  type ModelCatalog,
  createModelCatalogClient,
} from "@dbx-tools/dbx-model-catalog/browser";

const catalog = await Bun.file(fileURLToPath(new URL("../../../../fixtures/search-ranking/catalog.json", import.meta.url))).json() as ModelCatalog;
const searchIndex = await Bun.file(
  fileURLToPath(new URL("../../../../fixtures/search-ranking/search-index.json", import.meta.url)),
).json() as CatalogSearchIndexPayload;
// The explorer searches through the same client whether the catalog came from GitHub or the server.
await using client = await createModelCatalogClient(catalog, { searchIndex });
const top = async (query: string) => (await client.list({ query, limit: 1_000 }))[0]?.id;

test("ranks broad family searches with Python-owned quality signals", async () => {
  expect(await top("gpt")).toBe("system.ai.gpt-6-2-astra");
});

test("uses explicit versions before quality tie breakers", async () => {
  expect(await top("openai 6-1")).toBe("databricks-gpt-6-1-sol");
});

test("returns fuzzy matches when strict token retrieval misses", async () => {
  expect(await top("claud sonet")).toBe("databricks-claude-sonnet-5-5");
});
