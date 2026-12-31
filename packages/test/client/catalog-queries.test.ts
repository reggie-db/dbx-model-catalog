import assert from "node:assert/strict";
import { describe, it } from "bun:test";
import { duet } from "pyduet";
import type { CatalogFilters, ModelCatalog } from "../../js/client/src/browser.js";
import { catalogQueries } from "./contracts.js";
import { plain, published, pythonContract, pythonRuntime, sameAcrossLanguages } from "./support.js";

const catalog = published("catalog.json") as ModelCatalog;
const searchIndex = published("search-index.json");
const rankingCatalog = await Bun.file(
  new URL("../../../fixtures/search-ranking/catalog.json", import.meta.url),
).json() as ModelCatalog;
const rankingIndex = await Bun.file(
  new URL("../../../fixtures/search-ranking/search-index.json", import.meta.url),
).json();

const filterCases = [
  {},
  { limit: null },
  { status: ["active"], limit: 17 },
  { type: ["embedding"], limit: null },
  { publisher: ["Anthropic"], limit: null },
  { capability: ["reasoning"], limit: null },
  { capability: ["responses", "apply-patch"], limit: null },
  { capability: ["structured-output", "tools"], limit: null },
  { status: ["active"], type: ["chat"], publisher: ["OpenAI"], capability: ["tools"], limit: null },
  { task: ["not-present"], limit: null },
  { query: "gpt", limit: 10 },
  { query: "openai 6-1", limit: 10 },
  { query: "claud sonet", limit: 10 },
  { query: "reasoning tools", limit: 10 },
  { query: "embedding", type: ["embedding"], limit: null },
  { query: "vision", status: ["active"], capability: ["attachments"], limit: 12 },
] satisfies CatalogFilters[];

const searchMatrix = [
  { query: "gpt", expected: "system.ai.gpt-6-2-astra", expectation: "current version with fresh, well-supported evidence over stale rank-one evidence" },
  { query: "claude 5-6", expected: "databricks-claude-sonnet-5-5", expectation: "closest active Claude 5.x version to 5.6" },
  { query: "openai 6-1", expected: "databricks-gpt-6-1-sol", expectation: "explicit version before newer releases" },
];

duet(
  "catalogQueries",
  { javascript: catalogQueries, python: pythonContract("catalog_queries_contract.py"), runtime: pythonRuntime },
  (implementation, language) => {
    const { filter, resolve, search } = implementation;

    describe(`catalog filters (${language})`, () => {
      it("every filter case returns the same records in both languages", async () => {
        sameAcrossLanguages(language, "published filters", plain(await filter(catalog, searchIndex, filterCases)));
      });

      it("published records carry probed forced tool choice per API", async () => {
        const [records] = await filter(catalog, searchIndex, [{ limit: null }]);
        type Capabilities = { forced_tool_choice?: boolean | null; forced_tool_choice_by_api?: Record<string, string> | null };
        const probed = records!
          .map(record => [record, record.capabilities as Capabilities] as const)
          .filter(([, capabilities]) => capabilities.forced_tool_choice_by_api && Object.keys(capabilities.forced_tool_choice_by_api).length);
        assert.ok(probed.length > 0);
        for (const [record, capabilities] of probed) {
          const values = Object.values(capabilities.forced_tool_choice_by_api!);
          assert.ok(values.every(value => ["supported", "rejected", "ignored"].includes(value)), record.id);
          // The summary is false when any probed API rejects or ignores a forced call.
          assert.equal(capabilities.forced_tool_choice, values.every(value => value === "supported"), record.id);
          assert.ok(record.sources["capabilities.forced_tool_choice_by_api"]?.length, record.id);
        }
        // Only Responses API types are probed.
        const responsesApis = ["mlflow/v1/responses", "codex/v1/responses", "openai/v1/responses"];
        for (const [record, capabilities] of probed) {
          assert.ok(Object.keys(capabilities.forced_tool_choice_by_api!).every(api => responsesApis.includes(api)), record.id);
        }
        // A documented false is settled, so Claude Opus 5.6 is not probed.
        assert.ok(!probed.some(([record]) => record.id === "system.ai.claude-opus-5-6"));
        sameAcrossLanguages(language, "forced tool choice by API", probed.map(([record, capabilities]) => [record.id, capabilities.forced_tool_choice_by_api]));
      });

      it("published records carry documented request limits with provenance", async () => {
        const [records] = await filter(catalog, searchIndex, [{ limit: null }]);
        const opus = records!.find(record => record.id === "system.ai.claude-opus-5-6")!;
        assert.equal(opus.capabilities.forced_tool_choice, false);
        assert.equal(opus.capabilities.reasoning && "mode" in opus.capabilities.reasoning ? opus.capabilities.reasoning.mode : null, "adaptive");
        assert.ok(opus.sources["capabilities.forced_tool_choice"]?.length);
        assert.ok(opus.sources["capabilities.reasoning.mode"]?.length);
        const limits = records!
          .filter(record => record.capabilities.forced_tool_choice != null || (record.capabilities.reasoning as { mode?: string } | undefined)?.mode)
          .map(record => [record.id, record.capabilities.forced_tool_choice ?? null, (record.capabilities.reasoning as { mode?: string } | undefined)?.mode ?? null]);
        for (const [id] of limits) {
          const record = records!.find(item => item.id === id)!;
          if (record.capabilities.forced_tool_choice != null) assert.ok(record.sources["capabilities.forced_tool_choice"]?.length, `${id} forced_tool_choice provenance`);
          if ((record.capabilities.reasoning as { mode?: string } | undefined)?.mode) assert.ok(record.sources["capabilities.reasoning.mode"]?.length, `${id} reasoning.mode provenance`);
        }
        sameAcrossLanguages(language, "request limits", limits);
      });

      it("gateway-only deployments publish a service name and no endpoint name", async () => {
        const [records] = await filter(catalog, searchIndex, [{ limit: null }]);
        const neon = records!.find(record => record.id === "system.ai.gemini-4-neon");
        assert.deepEqual(
          [neon?.availability.aws?.service_name, neon?.availability.aws?.endpoint_name ?? null],
          ["system.ai.gemini-4-neon", null],
        );
        assert.ok(neon?.aliases.includes("databricks-gemini-4-neon"));
        const sonnet = records!.find(record => record.id === "system.ai.claude-sonnet-4-6");
        assert.equal(sonnet?.availability.aws?.endpoint_name, "databricks-claude-sonnet-4-6");
        const gatewayOnly = records!
          .filter(record => Object.values(record.availability).some(item => item.service_name && !item.endpoint_name && item.status !== "retired"))
          .map(record => record.id)
          .sort();
        sameAcrossLanguages(language, "gateway-only records", gatewayOnly);
        assert.ok(gatewayOnly.length >= 10);
      });
    });

    describe(`catalog search (${language})`, () => {
      for (const { query, expected, expectation } of searchMatrix) {
        it(`"${query}" ranks the ${expectation} first`, async () => {
          assert.equal((await search(rankingCatalog, rankingIndex, [query], 5))[query]?.[0]?.id, expected, expectation);
          assert.equal((await filter(rankingCatalog, rankingIndex, [{ query, limit: 5 }]))[0]?.[0]?.id, expected, expectation);
        });
      }

      it("published search ordering matches in both languages", async () => {
        const results = await search(catalog, searchIndex, searchMatrix.map(({ query }) => query), 5);
        sameAcrossLanguages(language, "published search ordering", Object.fromEntries(
          Object.entries(results).map(([query, matches]) => [query, matches.map(match => match.id)]),
        ));
      });

      it("returns scored search details", async () => {
        const [match] = (await search(catalog, searchIndex, ["gpt 6.1 sol"], 1))["gpt 6.1 sol"] ?? [];
        assert.equal(match?.id, "system.ai.gpt-6-1-sol");
        assert.ok((match?.score ?? 0) > 0);
        assert.ok((match?.relevance ?? 0) > 0);
      });
    });

    describe(`catalog identity resolution (${language})`, () => {
      it("resolves endpoint, system-service, and provider identities to one record", async () => {
        assert.deepEqual(
          await resolve(catalog, searchIndex, ["databricks-gpt-6-1-sol", "system.ai.gpt-6-1-sol", "openai/gpt-6.1-sol", "no-such-model"]),
          {
            "databricks-gpt-6-1-sol": { id: "system.ai.gpt-6-1-sol", kind: "endpoint" },
            "system.ai.gpt-6-1-sol": { id: "system.ai.gpt-6-1-sol", kind: "model-service" },
            "openai/gpt-6.1-sol": { id: "system.ai.gpt-6-1-sol", kind: "provider" },
            "no-such-model": null,
          },
        );
      });
    });
  },
);
