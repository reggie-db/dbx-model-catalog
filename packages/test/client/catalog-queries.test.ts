import assert from "node:assert/strict";
import { describe, it } from "bun:test";
import { polygotTest } from "@dbx-model-catalog/test-harness/polyglot";
import type { CatalogFilters, CatalogModelRecord, ModelCatalog } from "../../js/client/src/browser.js";
import { catalogQueries } from "./contracts.js";
import { Language, plain, published, pythonContract, sameAcrossLanguages } from "./support.js";

const catalog = published("catalog.json") as ModelCatalog;
const searchIndex = published("search-index.json");
const records: CatalogModelRecord[] = Object.entries(catalog.models).map(([id, model]) => ({ ...model, id }));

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
  { query: "gpt", expectation: "newest active GPT version, then aggregate overall rank" },
  { query: "claude 5-6", expectation: "closest active Claude 5.x version to 5.6, then aggregate overall rank" },
  { query: "openai 6-1", expectation: "active OpenAI model with version 6.1" },
];

await polygotTest(
  async () => ({ catalogQueries }),
  "catalogQueries",
  (implementation, language) => {
    const { filter, resolve, search } = implementation;

    describe(`catalog filters (${language})`, () => {
      it("every filter case returns the same records in both languages", () => {
        sameAcrossLanguages(language, "published filters", plain(filter(catalog, searchIndex, filterCases)));
      });
    });

    describe(`catalog search (${language})`, () => {
      for (const { query, expectation } of searchMatrix) {
        it(`"${query}" ranks the ${expectation} first`, () => {
          const expected = expectedTop(records, query).id;
          assert.equal(search(catalog, searchIndex, [query], 5)[query]?.[0]?.id, expected, expectation);
          assert.equal(filter(catalog, searchIndex, [{ query, limit: 5 }])[0]?.[0]?.id, expected, expectation);
        });
      }

      it("returns scored search details", () => {
        const [match] = search(catalog, searchIndex, ["gpt 6.1 sol"], 1)["gpt 6.1 sol"] ?? [];
        assert.equal(match?.id, "databricks-gpt-6-1-sol");
        assert.ok((match?.score ?? 0) > 0);
        assert.ok((match?.relevance ?? 0) > 0);
      });
    });

    describe(`catalog identity resolution (${language})`, () => {
      it("resolves endpoint, system-service, and provider identities to one record", () => {
        assert.deepEqual(
          resolve(catalog, searchIndex, ["databricks-gpt-6-1-sol", "system.ai.gpt-6-1-sol", "openai/gpt-6.1-sol", "no-such-model"]),
          {
            "databricks-gpt-6-1-sol": { id: "databricks-gpt-6-1-sol", kind: "endpoint" },
            "system.ai.gpt-6-1-sol": { id: "databricks-gpt-6-1-sol", kind: "model-service" },
            "openai/gpt-6.1-sol": { id: "databricks-gpt-6-1-sol", kind: "provider" },
            "no-such-model": null,
          },
        );
      });
    });
  },
  { identifiers: { [Language.Python]: pythonContract("catalog_queries_contract.py") } },
);

// Data-driven expectation for the search matrix, independent of either search implementation.
const VERSION = /(?<![a-z0-9])(\d+)(?:[.\-_](\d+))?(?:[.\-_](\d+))?(?![a-z0-9])/i;
type SortKey = (number | string)[];

function expectedTop(candidates: CatalogModelRecord[], query: string): CatalogModelRecord {
  const requested = version(query);
  const text = query.toLowerCase();
  const family = text.includes("claude")
    ? candidates.filter(record => identityText(record).includes("claude"))
    : text.includes("openai")
      ? candidates.filter(record => record.publisher === "OpenAI")
      : candidates.filter(record => identityText(record).includes("gpt"));
  const keyed = family
    .filter(record => record.status === "active")
    .map(record => {
      const candidate = version(record.name).length ? version(record.name) : version(record.id);
      const released = record.release_date ? Date.parse(record.release_date) / 86_400_000 : 0;
      const key: SortKey = [...versionDistance(candidate, requested), ...overallRank(record), -released, record.name.toLowerCase()];
      return { record, key };
    });
  return keyed.reduce((best, item) => (compareKeys(item.key, best.key) < 0 ? item : best)).record;
}

function identityText(record: CatalogModelRecord): string {
  return [record.id, record.name, record.family ?? "", ...record.aliases].join(" ").toLowerCase();
}

function version(value: string): number[] {
  const match = VERSION.exec(value.toLowerCase());
  return match ? match.slice(1).filter(part => part !== undefined).map(Number) : [];
}

function versionDistance(candidate: number[], requested: number[]): number[] {
  const pad = (parts: number[]) => [...parts, 0, 0, 0].slice(0, 3) as [number, number, number];
  if (!requested.length) return [0, ...pad(candidate).map(part => -part)];
  if (!candidate.length) return [1, 1, 1_000, 1_000, 1_000];
  const [left, right] = [pad(candidate), pad(requested)];
  return [0, left[0] === right[0] ? 0 : 1, ...left.map((part, index) => Math.abs(part - right[index]!))];
}

function overallRank(record: CatalogModelRecord): number[] {
  const ranks = record.rankings.filter(ranking => ranking.category.toLowerCase() === "overall").map(ranking => ranking.rank);
  if (!ranks.length) return [2 ** 31 - 1, 2 ** 31 - 1, 2 ** 31 - 1, 0];
  const sorted = [...ranks].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
  return [median, ranks.reduce((sum, rank) => sum + rank, 0) / ranks.length, Math.min(...ranks), -ranks.length];
}

function compareKeys(left: SortKey, right: SortKey): number {
  for (let index = 0; index < Math.min(left.length, right.length); index += 1) {
    const [a, b] = [left[index]!, right[index]!];
    if (a !== b) return a < b ? -1 : 1;
  }
  return left.length - right.length;
}
