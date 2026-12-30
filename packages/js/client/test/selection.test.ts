import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createModelCatalogClient as createNodeClient } from "../src/index.js";
import { createModelCatalogClient as createBrowserClient } from "../src/browser.js";
import { createModelCatalogIndex } from "../src/catalog-index.js";
import { buildEffectiveCatalog } from "../src/effective.js";
import { classifyTiers } from "../src/tiers.js";
import { buildSelectionFeed } from "../src/selection.js";
import { createMemoryWorkspaceCacheStore } from "../src/workspace-cache.js";
import { parseCatalogSearchIndex, parseModelCatalog, parseSelectionFeed, SelectionMetadataSchema } from "../src/validation.js";
import type { ModelCatalog } from "../src/_generated/schemas.js";
import type { WorkspaceEndpoint } from "../src/serving-endpoints.js";

const fixtures = new URL("../../../../fixtures/workspace-overlay/", import.meta.url);
const publicCatalog = parseModelCatalog(await Bun.file(new URL("public-catalog.json", fixtures)).json());
const searchIndex = parseCatalogSearchIndex(await Bun.file(new URL("public-search-index.json", fixtures)).json());
const first = "databricks-gpt-6-1-sol";
const retired = "databricks-gpt-5-2";
const second = "databricks-claude-sonnet-4-5";

function tierCatalog(): ModelCatalog {
  const catalog = structuredClone(publicCatalog);
  catalog.models = Object.fromEntries([first, retired, second].map(id => [id, catalog.models[id]!]));
  catalog.selection = {
    ...SelectionMetadataSchema.parse({}),
    policy_version: 2,
    price_aggregation: "arithmetic_mean",
    reference_input_tokens: 3000,
    reference_output_tokens: 1000,
    maximum_speed_age_days: 90,
    definitions: [],
    thresholds: [],
    sources: [],
  };
  catalog.models[first]!.tiers = [
    { tier: "frontier", reason: "score cutoff", evidence: [] },
    { tier: "advanced", reason: "Pareto frontier", evidence: [], reference_cost_usd: 0.016 },
  ];
  catalog.models[second]!.tiers = [
    { tier: "frontier", reason: "score cutoff", evidence: [] },
    { tier: "economy", reason: "average cutoff", evidence: [], reference_cost_usd: 0.003 },
  ];
  catalog.models[first]!.availability = {
    aws: { status: "active", serving_modes: ["pay_per_token"], service_name: "system.ai.gpt-6-1-sol", endpoint_name: first },
    azure: { status: "active", serving_modes: ["pay_per_token"], service_name: "system.ai.gpt-6-1-sol", endpoint_name: first },
  };
  catalog.models[second]!.availability = {
    aws: { status: "active", serving_modes: ["pay_per_token"], service_name: "system.ai.claude-sonnet-4-5", endpoint_name: second },
    azure: { status: "retired", serving_modes: [] },
  };
  catalog.models[first]!.price = {
    aws: { USD: { unit: "per_million_tokens", rates: { input: 0.5, output: 1.5 } } },
    azure: { USD: { unit: "per_million_tokens", rates: { input: 1.5, output: 4.5 } } },
  };
  catalog.models[second]!.price = {
    aws: { USD: { unit: "per_million_tokens", rates: { input: 2, output: 6 } } },
  };
  for (const [id, score] of [[first, 90], [second, 80]] as const) {
    catalog.models[id]!.evidence = [{
      id: `aa:${id}`, source: "Artificial Analysis", dataset: "artificial-analysis",
      name: "intelligence_index", source_model: id, score, direction: "higher",
      published_at: "2026-11-30", fetched_at: catalog.updated_at, sources: [],
    }];
  }
  catalog.models[retired]!.status = "retired";
  return catalog;
}

test("global tier filters overlap and cloud filters only constrain availability", () => {
  const index = createModelCatalogIndex(tierCatalog(), searchIndex);
  expect(index.list({ tier: ["frontier"], limit: null }).map(model => model.id).sort())
    .toEqual([first, second].sort());
  expect(index.list({ tier: ["frontier", "advanced"], cloud: "aws" }).map(model => model.id)).toEqual([first]);
  expect(index.list({ tier: ["advanced"], cloud: "azure" }).map(model => model.id)).toEqual([first]);
  expect(index.list({ tier: ["economy"], cloud: "azure" })).toEqual([]);
  expect(index.list({ tier: ["frontier"], cloud: "azure" }).map(model => model.id)).toEqual([first]);
});

test("selection defaults to active candidates and derives its projection from the shared contract", () => {
  const catalog = tierCatalog();
  const feed = buildSelectionFeed(catalog);
  expect(Object.keys(feed.models).sort()).toEqual([first, second].sort());
  expect(feed.selection).toEqual(catalog.selection);
  expect(feed.models[first]!.tiers).toEqual(catalog.models[first]!.tiers);
  expect(feed.models[first]).not.toHaveProperty("rankings");
  expect(feed.models[first]).not.toHaveProperty("accessible");
  expect(parseSelectionFeed(feed)).toEqual(feed);
});

test("Node and browser clients expose identical selection filters and explicit lifecycle overrides", async () => {
  for (const createClient of [createNodeClient, createBrowserClient]) {
    await using client = await createClient(tierCatalog(), { searchIndex });
    expect(Object.keys((await client.selection()).models).sort()).toEqual([first, second].sort());
    expect(Object.keys((await client.selection({ tier: ["advanced"], cloud: "aws" })).models)).toEqual([first]);
    expect(Object.keys((await client.selection({ status: ["retired"] })).models)).toEqual([retired]);
    expect(Object.keys((await client.selection({ limit: 1 })).models)).toHaveLength(1);
  }
});

test("selection returns more than the ordinary list limit by default", () => {
  const catalog = tierCatalog();
  catalog.models = Object.fromEntries(Array.from({ length: 55 }, (_, index) => [
    `candidate-${index}`, structuredClone(catalog.models[first]!),
  ]));
  const index = createModelCatalogIndex(catalog, searchIndex);
  expect(index.list()).toHaveLength(50);
  expect(Object.keys(index.selection().models)).toHaveLength(55);
});

test("workspace selection recomputes tiers for accessible endpoint identities", () => {
  const catalog = tierCatalog();
  const endpoint: WorkspaceEndpoint = {
    name: "my-sol-endpoint",
    kind: "serving_endpoint",
    source: "foundation",
    capabilities: {},
    type: "chat",
    identities: [{ kind: "model_service", value: "system.ai.gpt-6-1-sol" }],
  };
  const effective = buildEffectiveCatalog(catalog, [endpoint], { status: "current" });
  const feed = createModelCatalogIndex(effective.catalog, searchIndex).selection(
    { tier: ["frontier"] },
    new Map([[endpoint.name, first]]),
  );
  expect(effective.catalog.selection).toEqual(catalog.selection);
  expect(feed.selection?.scope).toBe("available");
  expect(feed.selection?.candidate_ids).toEqual([first]);
  expect(feed.models[endpoint.name]?.public_id).toBe(first);
  expect(feed.models[endpoint.name]?.accessible).toBe(true);
  expect(feed.models).not.toHaveProperty(first);
  expect(feed.models[endpoint.name]?.tiers?.filter(member => member.basis !== "fallback").map(member => member.tier)).toEqual(["frontier", "advanced", "economy"]);
});

test("candidate restrictions recalculate every bucket before tier and limit output filters", () => {
  const catalog = tierCatalog();
  const before = structuredClone(catalog);
  const index = createModelCatalogIndex(catalog, searchIndex);
  const full = index.selection({ publisher: ["OpenAI", "Anthropic"] });
  const limited = index.selection({ publisher: ["OpenAI", "Anthropic"], limit: 1 });
  const tier = index.selection({ publisher: ["OpenAI", "Anthropic"], tier: ["frontier"] });
  expect(limited.selection).toEqual(full.selection);
  expect(tier.selection).toEqual(full.selection);
  expect(Object.keys(tier.models)).toEqual([first]);
  expect(full.models[first]!.tiers?.find(member => member.tier === "economy")?.reference_cost_usd).toBe(0.006);
  const anthropic = index.selection({ family: [catalog.models[second]!.family!] });
  expect(Object.keys(anthropic.models)).toEqual([second]);
  expect(anthropic.selection?.candidate_ids).toEqual([second]);
  expect(anthropic.models[second]!.tiers?.filter(member => member.basis !== "fallback").map(member => member.tier)).toEqual(["frontier", "advanced", "economy"]);
  expect(catalog).toEqual(before);
});

test("live aliases, duplicate routes, and undocumented endpoints preserve invocable identities", () => {
  const catalog = tierCatalog();
  const endpoints: WorkspaceEndpoint[] = ["route-a", "route-b"].map(name => ({
    name, kind: "serving_endpoint", source: "foundation", type: "chat", capabilities: {},
    identities: [{ kind: "model_service", value: "system.ai.gpt-6-1-sol" }],
  }));
  endpoints.push({ name: "custom", kind: "serving_endpoint", source: "custom", type: "chat", capabilities: {}, identities: [] });
  const effective = buildEffectiveCatalog(catalog, endpoints, { status: "current" });
  const access = new Map([["route-a", first], ["route-b", first], ["custom", null]]);
  const index = createModelCatalogIndex(effective.catalog, searchIndex);
  const feed = index.selection({}, access);
  expect(Object.keys(feed.models).sort()).toEqual(["custom", "route-a", "route-b"]);
  expect(feed.selection?.candidate_ids).toEqual([first]);
  expect(feed.selection?.thresholds?.every(threshold => threshold.sample_count === 1)).toBe(true);
  expect(feed.models.custom!.tiers).toEqual([]);
  expect(feed.models["route-a"]!.tiers).toEqual(feed.models["route-b"]!.tiers);
  const aliases = index.selection({ id: ["SYSTEM.AI.GPT-6-1-SOL"] }, access);
  expect(Object.keys(aliases.models).sort()).toEqual(["route-a", "route-b"]);
  expect(aliases.models["route-a"]!.aliases).toEqual(effective.catalog.models["route-a"]!.aliases);
});

test("empty live discovery never falls back to public buckets", () => {
  const index = createModelCatalogIndex(tierCatalog(), searchIndex);
  const feed = index.selection({}, new Map());
  expect(feed.models).toEqual({});
  expect(feed.selection?.candidate_ids).toEqual([]);
  expect(feed.selection?.thresholds).toEqual([]);
});

test("live scoring uses public evidence even when the route replaces the public record", () => {
  const catalog = tierCatalog();
  const effective = structuredClone(catalog);
  effective.models[first]!.evidence = [];
  effective.models[first]!.availability = {};
  effective.models[first]!.price = {};
  effective.models[first]!.capabilities.tools = false;
  const feed = createModelCatalogIndex(effective, searchIndex).selection(
    {}, new Map([[first, first]]), undefined, catalog,
  );
  expect(feed.models[first]!.tiers?.filter(member => member.basis !== "fallback").map(member => member.tier)).toEqual(["frontier", "advanced", "economy"]);
  expect(feed.models[first]!.capabilities.tools).toBe(false);
  expect(feed.models[first]!.availability).toEqual({});
  expect(effective.models[first]!.evidence).toEqual([]);
});

test("a route with no unambiguous public identity cannot inherit published buckets", () => {
  const feed = createModelCatalogIndex(tierCatalog(), searchIndex).selection({}, new Map([[first, null]]));
  expect(Object.keys(feed.models)).toEqual([first]);
  expect(feed.models[first]!.tiers).toEqual([]);
  expect(feed.models[first]!.evidence).toEqual([]);
  expect(feed.selection?.candidate_ids).toEqual([]);
});

test("connected selection excludes routes explicitly marked not ready", async () => {
  for (const createClient of [createNodeClient, createBrowserClient]) {
    let listings = 0;
    const fetcher = Object.assign(async (input: Parameters<typeof fetch>[0]) => {
      if (new URL(String(input)).pathname.endsWith("/Me")) return Response.json({ id: "selection-test" });
      if (new URL(String(input)).pathname.endsWith("/model-services")) return Response.json({ model_services: [] });
      listings++;
      return Response.json({ endpoints: [
        { name: first, task: "llm/v1/chat", state: { ready: "NOT_READY" } },
        { name: second, task: "llm/v1/chat", state: { ready: "READY" } },
      ] });
    }, { preconnect: fetch.preconnect }) as typeof fetch;
    await using client = await createClient(tierCatalog(), {
      searchIndex,
      fetch: fetcher,
      modelServingClient: { host: "https://selection-test.cloud.databricks.com" },
      workspaceCache: { store: createMemoryWorkspaceCacheStore() },
    });
    const feed = await client.selection();
    expect(Object.keys(feed.models)).toEqual([second]);
    expect(feed.selection?.candidate_ids).toEqual([second]);
    expect(listings).toBe(1);
    expect(await client.isAccessible(first)).toBe(true);
  }
});

test("scoped speed freshness uses the supplied snapshot time", () => {
  const catalog = tierCatalog();
  catalog.models[first]!.evidence!.push({
    id: "latency:sol", source: "Databricks", dataset: "latency", name: "latency_score",
    source_model: first, score: 25, direction: "lower", published_at: "2026-11-30",
    fetched_at: catalog.updated_at, sources: [],
  });
  const index = createModelCatalogIndex(catalog, searchIndex);
  expect(index.selection({ id: [first] }).models[first]!.tiers?.some(member => member.tier === "fast")).toBe(true);
  const stale = index.selection({ id: [first] }, undefined, "2027-04-01T00:00:00Z");
  expect(stale.models[first]!.tiers?.find(member => member.tier === "fast")?.basis).toBe("stale");
  expect(stale.models[first]!.evidence?.find(evidence => evidence.id === "latency:sol")?.usable).toBe(true);
});

test("all defined tiers have explicitly unverified fallback candidates when eligible evidence is absent", () => {
  const catalog = tierCatalog();
  for (const model of Object.values(catalog.models)) {
    model.evidence = [];
    model.price = {};
  }
  const feed = createModelCatalogIndex(catalog, searchIndex).selection({ publisher: ["OpenAI", "Anthropic"] });
  for (const definition of feed.selection!.definitions!) {
    const members = Object.values(feed.models).flatMap(model => model.tiers ?? []).filter(member => member.tier === definition.id);
    expect(members).toHaveLength(2);
    expect(members.every(member => member.basis === "fallback" && member.evidence.length === 0)).toBe(true);
    expect(definition.fallback_rule).toBe(members[0]!.reason);
  }
  expect(feed.selection!.thresholds).toEqual([]);
  expect(feed.models).not.toHaveProperty(retired);
});

test("missing latency evidence inherits Economy candidates with an explicit fallback", () => {
  const feed = createModelCatalogIndex(tierCatalog(), searchIndex).selection({ publisher: ["OpenAI", "Anthropic"] });
  const economy = Object.entries(feed.models).filter(([, model]) => model.tiers?.some(member => member.tier === "economy")).map(([id]) => id);
  const fast = Object.entries(feed.models).filter(([, model]) => model.tiers?.some(member => member.tier === "fast")).map(([id]) => id);
  expect(fast).toEqual(economy);
  expect(feed.models[first]!.tiers?.find(member => member.tier === "fast")?.basis).toBe("fallback");
  expect(feed.models[first]!.tiers?.find(member => member.tier === "economy")?.basis).toBe("measured");
  expect(feed.selection?.thresholds?.some(threshold => threshold.tier === "fast")).toBe(false);
});

test("historical speed uses the latest valid row per metric only when the pool has no recent measurement", () => {
  const catalog = tierCatalog();
  const latency = (id: string, date: string, score: number) => ({
    id, source: "Databricks", dataset: "latency", name: "latency_score", source_model: first,
    score, direction: "lower" as const, published_at: date, fetched_at: catalog.updated_at, sources: [],
  });
  catalog.models[first]!.evidence!.push(
    latency("oldest", "2026-10-01", 1),
    latency("latest", "2026-11-30", 25),
    latency("pre-release", "2026-01-01", 0.1),
    latency("future", "2028-01-01", 0.1),
    { ...latency("identity-mismatch", "2026-12-01", 0.1), usable: false, issue: "Wrong evaluated variant." },
  );
  const index = createModelCatalogIndex(catalog, searchIndex);
  const stale = index.selection({ id: [first] }, undefined, "2027-04-01T00:00:00Z");
  const member = stale.models[first]!.tiers?.find(membership => membership.tier === "fast");
  expect(member?.basis).toBe("stale");
  expect(member?.evidence).toEqual(["latest"]);
  expect(stale.models[first]!.evidence?.find(evidence => evidence.id === "oldest")?.usable).toBe(false);
  expect(stale.models[first]!.evidence?.find(evidence => evidence.id === "identity-mismatch")?.issue).toBe("Wrong evaluated variant.");
  expect(stale.models[first]!.evidence?.find(evidence => evidence.id === "pre-release")?.usable).toBe(false);
  expect(stale.models[first]!.evidence?.find(evidence => evidence.id === "future")?.usable).toBe(false);
  catalog.models[second]!.evidence!.push({ ...latency("recent", "2027-03-15", 100), source_model: second });
  const freshPool = createModelCatalogIndex(catalog, searchIndex).selection({ publisher: ["OpenAI", "Anthropic"] }, undefined, "2027-04-01T00:00:00Z");
  expect(freshPool.models[first]!.tiers?.some(membership => membership.tier === "fast")).toBe(false);
  expect(freshPool.models[second]!.tiers?.find(membership => membership.tier === "fast")?.basis).toBe("measured");
});

test("Advanced remains a capability tier when strong models cost more", () => {
  const catalog = tierCatalog();
  catalog.models[first]!.price = { aws: { USD: { unit: "per_million_tokens", rates: { input: 10, output: 30 } } } };
  catalog.models[second]!.price = { aws: { USD: { unit: "per_million_tokens", rates: { input: 0.1, output: 0.3 } } } };
  const feed = createModelCatalogIndex(catalog, searchIndex).selection({ publisher: ["OpenAI", "Anthropic"] });
  expect(feed.models[first]!.tiers?.find(member => member.tier === "advanced")?.basis).toBe("measured");
  expect(feed.models[second]!.tiers?.some(member => member.tier === "advanced")).toBe(false);
  expect(feed.models[second]!.tiers?.find(member => member.tier === "economy")?.basis).toBe("measured");
});

test("workload evidence stays available without adding workload tiers", () => {
  const catalog = tierCatalog();
  for (const id of [first, second]) catalog.models[id]!.evidence!.push({
    id: `coding:${id}`, source: "LiveBench", dataset: "livebench", name: "Coding",
    source_model: id, score: 90, published_at: "2026-11-30",
    fetched_at: catalog.updated_at, sources: [],
  });
  const index = createModelCatalogIndex(catalog, searchIndex);
  const all = index.selection({ publisher: ["OpenAI", "Anthropic"] });
  expect(Object.keys(all.models).sort()).toEqual([first, second].sort());
  expect(all.models[first]!.evidence?.some(evidence => evidence.id === `coding:${first}`)).toBe(true);
  expect(all.selection?.definitions?.map(definition => definition.id)).toEqual(["frontier", "advanced", "fast", "economy"]);
  expect(all.selection?.thresholds?.some(threshold => threshold.dataset.startsWith("livebench/"))).toBe(false);
});

test("Node and browser clients retain published and scoped tier use cases", async () => {
  const catalog = parseModelCatalog(await Bun.file(new URL("../../web/catalog.json", import.meta.url)).json());
  const publishedIndex = parseCatalogSearchIndex(await Bun.file(new URL("../../web/search-index.json", import.meta.url)).json());
  const expected = structuredClone(catalog.selection!.definitions);
  for (const createClient of [createNodeClient, createBrowserClient]) {
    await using client = await createClient(catalog, { searchIndex: publishedIndex });
    expect((await client.selection()).selection?.definitions).toEqual(expected);
    const scoped = await client.selection({ id: [first] });
    expect(scoped.selection?.definitions).toEqual(expected);
    scoped.selection!.definitions![0]!.use_cases!.push("Caller mutation");
    expect((await client.selection({ id: [first] })).selection?.definitions).toEqual(expected);
    expect(catalog.selection!.definitions).toEqual(expected);
  }
});

test("older v18 catalogs default tier use cases", async () => {
  const older = parseModelCatalog(await Bun.file(new URL("../../web/catalog/v18/catalog.json", import.meta.url)).json());
  expect(older.selection?.definitions).toHaveLength(4);
  expect(older.selection?.definitions?.every(definition => definition.use_cases?.length === 0)).toBe(true);
});

test("CLI selection outputs filtered JSON", async () => {
  const directory = await mkdtemp(join(tmpdir(), "dbx-catalog-selection-"));
  try {
    const catalogPath = join(directory, "catalog.json");
    await Promise.all([
      writeFile(catalogPath, JSON.stringify(tierCatalog())),
      writeFile(join(directory, "search-index.json"), JSON.stringify(searchIndex)),
    ]);
    const child = Bun.spawn([
      process.execPath, fileURLToPath(new URL("../src/cli.ts", import.meta.url)),
      "selection", "--tier", "advanced", "--cloud", "aws", "--url", catalogPath,
    ], { stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
    expect(await child.exited).toBe(0);
    expect(stderr).toContain("Using file catalog");
    expect(Object.keys(parseSelectionFeed(JSON.parse(stdout)).models)).toEqual([first]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});


test("public level assignment agrees with Python and ties never create a promotion", async () => {
  const published = parseModelCatalog(await Bun.file(new URL("../../web/catalog.json", import.meta.url)).json());
  const levels = (catalog: ModelCatalog) => Object.entries(catalog.models).flatMap(([id, model]) =>
    (model.evidence ?? []).filter(e => e.metadata?.capability_revision === 1).map(e => [id, e.metadata?.capability_level]),
  );
  const expected = levels(published);
  expect(expected.length).toBeGreaterThan(0);
  classifyTiers(published, published.selection!);
  expect(levels(published)).toEqual(expected);
  const tied = tierCatalog();
  tied.models[second]!.evidence![0]!.score = tied.models[first]!.evidence![0]!.score!;
  classifyTiers(tied, tied.selection!);
  expect(levels(tied)).toEqual([[first, 2], [second, 2]]);
  tied.models[first]!.evidence![0]!.usable = false;
  classifyTiers(tied, tied.selection!);
  expect(levels(tied)).toEqual([[second, 2]]);
});
