import assert from "node:assert/strict";
import { describe, it } from "bun:test";
import { fileURLToPath } from "node:url";
import { polygotTest } from "@dbx-model-catalog/test-harness/polyglot";
import type { CatalogFilters } from "../../js/client/src/index.js";
import { clientSources } from "./contracts.js";
import { Language, published, pythonContract, sameAcrossLanguages } from "./support.js";

const catalogPath = fileURLToPath(new URL("../../js/web/catalog.json", import.meta.url));
const spec: { filters: CatalogFilters[]; resolve: string[] } = {
  filters: [{}, { limit: null }, { query: "gpt", limit: 5 }, { status: ["active"], type: ["embedding"], limit: null }],
  resolve: ["system.ai.gpt-6-1-sol", "openai/gpt-6.1-sol", "no-such-model"],
};

await polygotTest(
  async () => ({ clientSources }),
  "clientSources",
  (implementation, language) => {
    const { fromCatalog, fromPath } = implementation;

    describe(`createModelCatalogClient sources (${language})`, () => {
      it("a file path loads the catalog and reports the resolved path", async () => {
        const results = await fromPath(catalogPath, spec);
        assert.deepEqual(results.source, { kind: "file", location: catalogPath });
        assert.equal(results.resolve["openai/gpt-6.1-sol"], "databricks-gpt-6-1-sol");
        sameAcrossLanguages(language, "file source", results);
      });

      it("an in-memory catalog serves the same records as its file", async () => {
        const results = await fromCatalog(published("catalog.json"), published("search-index.json"), spec);
        const file = await fromPath(catalogPath, spec);
        assert.deepEqual(results.source, { kind: "memory" });
        assert.deepEqual({ ...results, source: file.source }, file);
      });
    });
  },
  { identifiers: { [Language.Python]: pythonContract("client_sources_contract.py") } },
);
