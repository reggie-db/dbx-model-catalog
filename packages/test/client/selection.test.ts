import assert from "node:assert/strict";
import { describe, it } from "bun:test";
import { duet } from "pyduet";
import {
  type CatalogFilters,
  type ModelCatalog,
  type SelectionFeed,
  createModelCatalogClient,
  parseCatalogSearchIndex,
  parseModelCatalog,
} from "../../js/client/src/browser.js";
import { createMemoryWorkspaceCacheStore } from "../../js/client/src/workspace-cache.js";
import { SelectionMetadataSchema } from "../../js/client/src/validation.js";
import { fixture, plain, published, pythonContract, pythonRuntime, sameAcrossLanguages } from "./support.js";

const first = "databricks-gpt-6-1-sol";
const second = "databricks-claude-sonnet-4-5";
const retired = "databricks-gpt-5-2";
const workspaceAlias = "team-sol";
const privateEndpoint = "team-private-model";
const identities = [first, "system.ai.gpt-6-1-sol", "openai/gpt-6.1-sol", workspaceAlias, privateEndpoint];

const catalog = fixture("public-catalog.json") as ModelCatalog;
catalog.schema_version = 18;
catalog.models = Object.fromEntries([first, second, retired].map(id => [id, catalog.models[id]!]));
catalog.selection = {
  ...SelectionMetadataSchema.parse({}),
  policy_version: 2,
  price_aggregation: "arithmetic_mean",
  reference_input_tokens: 3000,
  reference_output_tokens: 1000,
  maximum_speed_age_days: 90,
  definitions: [
    { id: "frontier", description: "Highest capability", use_cases: ["Critical review of conflicting evidence"], kind: "objective", rule: "At least the eligible intelligence upper quartile." },
    { id: "advanced", description: "Strong everyday capability", use_cases: ["Open-ended cleanup requiring investigation and verification"], kind: "objective", rule: "Global median bounds and Pareto frontier using average prices." },
  ],
  thresholds: [
    { tier: "frontier", dataset: "artificial-analysis.intelligence", sample_count: 2, cohort: [first, second], values: { cutoff: 55 } },
    { tier: "advanced", dataset: "intelligence-cost", sample_count: 2, cohort: [first, second], values: { median_cost_usd: 0.02 } },
  ],
  sources: [{ source: "openrouter-benchmarks", status: "disabled", url: "https://openrouter.ai/api/v1/benchmarks", detail: "No API key supplied." }],
};
catalog.models[first]!.evidence = [{
  id: "intelligence-sol", source: "openrouter", dataset: "artificial-analysis",
  name: "intelligence_index", source_model: "openai/gpt-6.1-sol", score: 55,
  direction: "higher", fetched_at: catalog.updated_at, usable: true,
  published_at: "2026-10-01",
  sources: [{ label: "Artificial Analysis via OpenRouter", url: "https://openrouter.ai/openai/gpt-6.1-sol" }],
}];
catalog.models[first]!.tiers = [
  { tier: "frontier", reason: "55 >= cutoff 55", evidence: ["intelligence-sol"] },
  { tier: "advanced", reason: "Median bounds and nondominated", evidence: ["intelligence-sol"], reference_cost_usd: 0.016 },
];
catalog.models[first]!.availability = {
  aws: { status: "active", serving_modes: ["pay_per_token"], service_name: "system.ai.gpt-6-1-sol", requirements: ["Unity Gateway enabled"] },
  azure: { status: "active", serving_modes: ["pay_per_token"], endpoint_name: first },
};
catalog.models[second]!.tiers = [
  { tier: "frontier", reason: "55 >= cutoff 55", evidence: [] },
  { tier: "economy", reason: "At the average cost cutoff", evidence: [], reference_cost_usd: 0.004 },
];
catalog.models[second]!.availability = {
  aws: { status: "active", serving_modes: ["pay_per_token"], endpoint_name: second },
  azure: { status: "retired", serving_modes: [] },
};
catalog.models[second]!.evidence = [{
  ...catalog.models[first]!.evidence![0]!, id: "intelligence-sonnet", score: 45,
  source_model: second,
}];
catalog.models[retired]!.status = "retired";
catalog.models[retired]!.tiers = [];

const searchIndex = parseCatalogSearchIndex({
  ...fixture("public-search-index.json"), catalog_schema_version: catalog.schema_version,
});

const filters = [
  {},
  { status: ["retired"] },
  { tier: ["frontier"] },
  { tier: ["frontier", "advanced"], cloud: "aws", limit: null },
  { tier: ["advanced"], cloud: "azure" },
  { tier: ["frontier"], cloud: "azure" },
  { tier: ["economy"], cloud: "azure" },
  { tier: ["frontier"], limit: 1 },
] satisfies CatalogFilters[];

const listing = {
  endpoints: [
    {
      name: workspaceAlias, task: "llm/v1/chat", endpoint_type: "FOUNDATION_MODEL_API",
      config: { served_entities: [{ entity_name: "system.ai.gpt-6-1-sol", foundation_model: { name: "system.ai.gpt-6-1-sol" } }] },
    },
    { name: privateEndpoint, task: "llm/v1/chat", description: "Private workspace model" },
  ],
};

const selectionContract = {
  async snapshot(
    publicCatalog: unknown,
    publicIndex: unknown,
    cases: CatalogFilters[],
    rawListing: unknown,
    workspaceEnabled: boolean,
  ) {
    const fetcher = Object.assign(async (input: Parameters<typeof fetch>[0]) => {
      if (new URL(String(input)).pathname.endsWith("/Me")) return Response.json({ id: "42" });
      return Response.json(rawListing);
    }, { preconnect: fetch.preconnect }) as typeof fetch;
    await using client = await createModelCatalogClient(parseModelCatalog(publicCatalog), {
      searchIndex: parseCatalogSearchIndex(publicIndex),
      ...(workspaceEnabled ? {
        modelServingClient: { host: "adb-123.4.azuredatabricks.net", headers: { Authorization: "Bearer example-token" } },
        workspaceCache: { store: createMemoryWorkspaceCacheStore() },
        fetch: fetcher,
      } : {}),
    });
    const feeds: SelectionFeed[] = [];
    const lists: string[][] = [];
    for (const filter of cases) {
      feeds.push(await client.selection(filter));
      lists.push((await client.list(filter)).map(record => record.id));
    }
    const status = await client.workspaceStatus();
    if (workspaceEnabled) for (const feed of feeds) {
      assert.equal(feed.selection?.evaluated_at, status.refreshed_at);
      // Each runtime fetches at a different instant; compare policy and results
      // after independently verifying the timestamp belongs to its inventory.
      feed.selection!.evaluated_at = parseModelCatalog(publicCatalog).updated_at;
    }
    const resolved: Record<string, string | null> = {};
    for (const identity of identities) resolved[identity] = (await client.resolve(identity))?.record.id ?? null;
    return { feeds, lists, resolved, workspace: (await client.workspaceStatus()).status };
  },
};

duet(
  "selectionContract",
  { javascript: selectionContract, python: pythonContract("selection_contract.py"), runtime: pythonRuntime },
  (implementation, language) => {
    describe(`selection feed (${language})`, () => {
      it("keeps measured public floors independent of available groups and order", async () => {
        const current = parseModelCatalog(published("catalog.json"));
        const nano = "system.ai.gpt-5-4-nano", astra = "system.ai.gpt-6-3-astra";
        const level = (feed: SelectionFeed, id: string) => feed.models[id]?.evidence?.find(
          item => item.usable !== false && item.metadata?.capability_revision === 1,
        )?.metadata?.capability_level;
        current.selection!.definitions!.reverse();
        const low = Object.keys(current.models).find(id => current.models[id]!.evidence?.some(
          item => item.metadata?.capability_level === 0,
        ))!;
        assert.ok(low);
        const { feeds } = await implementation.snapshot(current, published("search-index.json"), [
          {}, { id: [nano] }, { id: [astra, nano, astra] }, { id: [nano, astra] },
          { id: [low] }, { id: ["absent-model-id"] },
        ], null, false);
        sameAcrossLanguages(language, "public and scoped capability", plain(feeds));
        assert.equal(level(feeds[0]!, astra), 2);
        assert.equal(level(feeds[1]!, nano), undefined);
        assert.ok(feeds[1]!.models[nano]!.tiers?.some(item => item.basis === "fallback"));
        assert.ok(feeds[1]!.models[nano]!.tiers?.some(item => item.basis === "stale"));
        assert.equal(level(feeds[2]!, nano), undefined);
        assert.equal(level(feeds[2]!, astra), 2);
        assert.deepEqual(feeds[2], feeds[3]);
        assert.equal(level(feeds[4]!, low), 0);
        assert.deepEqual(feeds[5]!.selection!.candidate_ids, []);
      });

      it("keeps every tier populated with Google and OpenAI excluded", async () => {
        const current = parseModelCatalog(published("catalog.json"));
        const publisher = [...new Set(Object.values(current.models).flatMap(model =>
          model.publisher && !["Google", "OpenAI"].includes(model.publisher) ? [model.publisher] : [],
        ))].sort();
        const result = await implementation.snapshot(current, published("search-index.json"), [{ publisher }], null, false);
        sameAcrossLanguages(language, "excluded publisher selection", plain(result));
        const feed = result.feeds[0]!;
        assert.ok(Object.keys(feed.models).length);
        assert.ok(Object.values(feed.models).every(model => !["Google", "OpenAI"].includes(model.publisher ?? "")));
        const definitions = feed.selection?.definitions;
        const thresholds = feed.selection?.thresholds;
        assert.ok(definitions?.length);
        assert.ok(thresholds);
        assert.deepEqual(plain(definitions), plain(current.selection!.definitions));
        for (const definition of definitions) {
          assert.ok(definition.use_cases?.length, definition.id);
          assert.ok(Object.values(feed.models).some(model => model.tiers?.some(tier => tier.tier === definition.id)), definition.id);
        }
        const ids = new Set(Object.keys(feed.models));
        assert.ok(thresholds.every(threshold => threshold.cohort?.every(id => ids.has(id))));
      });

      it("preserves tiers, cloud prices, evidence, and lifecycle filters", async () => {
        const result = await implementation.snapshot(catalog, searchIndex, filters, null, false);
        sameAcrossLanguages(language, "selection public", plain(result));
        const [active, historical, frontier, value, azureValue, azureFrontier, retiredCloud] = result.feeds;
        assert.deepEqual(Object.keys(active!.models).sort(), [first, second].sort());
        assert.deepEqual(Object.keys(historical!.models), [retired]);
        assert.deepEqual(Object.keys(frontier!.models).sort(), [first, second].sort());
        assert.deepEqual(Object.keys(value!.models), [first]);
        assert.deepEqual(Object.keys(azureValue!.models), [first]);
        assert.deepEqual(Object.keys(azureFrontier!.models), [first]);
        assert.deepEqual(Object.keys(retiredCloud!.models), [first]);
        assert.deepEqual(plain(active!.selection), plain(catalog.selection));
        assert.deepEqual(plain(active!.models[first]!.price), plain(catalog.models[first]!.price));
        assert.deepEqual(plain(active!.models[first]!.evidence), plain(catalog.models[first]!.evidence));
        assert.equal(active!.models[first]!.accessible ?? null, null);
        assert.equal(result.resolved["system.ai.gpt-6-1-sol"], first);
        assert.equal(result.resolved["openai/gpt-6.1-sol"], first);
        assert.equal(result.workspace, "disabled");
      });

      it("recalculates the reachable cohort and keeps unknown endpoints unscored", async () => {
        const result = await implementation.snapshot(catalog, searchIndex, filters, listing, true);
        sameAcrossLanguages(language, "selection workspace", plain(result));
        const [active, , frontier, value] = result.feeds;
        assert.equal(active!.selection?.scope, "available");
        assert.deepEqual(active!.selection?.candidate_ids, [first]);
        assert.equal(active!.models[workspaceAlias]!.accessible, true);
        assert.equal(active!.models[workspaceAlias]!.public_id, first);
        assert.equal(active!.models[first], undefined);
        assert.equal(active!.models[privateEndpoint]!.accessible, true);
        assert.equal(active!.models[privateEndpoint]!.public_id ?? null, null);
        assert.deepEqual(active!.models[privateEndpoint]!.tiers ?? [], []);
        assert.deepEqual(Object.keys(frontier!.models), [workspaceAlias]);
        assert.deepEqual(Object.keys(value!.models), [workspaceAlias]);
        assert.equal(result.resolved[workspaceAlias], workspaceAlias);
        assert.equal(result.resolved[privateEndpoint], privateEndpoint);
        assert.equal(result.workspace, "current");
      });
    });
  },
);
