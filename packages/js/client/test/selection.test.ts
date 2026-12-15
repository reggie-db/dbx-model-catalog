import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createModelCatalogClient as createNodeClient } from "../src/index.js";
import { createModelCatalogClient as createBrowserClient } from "../src/browser.js";
import { createModelCatalogIndex } from "../src/catalog-index.js";
import { buildEffectiveCatalog } from "../src/effective.js";
import { buildSelectionFeed } from "../src/selection.js";
import { parseCatalogSearchIndex, parseModelCatalog, parseSelectionFeed } from "../src/validation.js";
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
    policy_version: 1,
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
    { tier: "value", reason: "Pareto frontier", evidence: [], reference_cost_usd: 0.016 },
  ];
  catalog.models[second]!.tiers = [
    { tier: "frontier", reason: "score cutoff", evidence: [] },
    { tier: "budget", reason: "average cutoff", evidence: [], reference_cost_usd: 0.003 },
  ];
  catalog.models[first]!.availability = {
    aws: { status: "active", serving_modes: ["pay_per_token"] },
    azure: { status: "active", serving_modes: ["pay_per_token"] },
  };
  catalog.models[second]!.availability = {
    aws: { status: "active", serving_modes: ["pay_per_token"] },
    azure: { status: "retired", serving_modes: [] },
  };
  catalog.models[retired]!.status = "retired";
  return catalog;
}

test("global tier filters overlap and cloud filters only constrain availability", () => {
  const index = createModelCatalogIndex(tierCatalog(), searchIndex);
  expect(index.list({ tier: ["frontier"], limit: null }).map(model => model.id).sort())
    .toEqual([first, second].sort());
  expect(index.list({ tier: ["frontier", "value"], cloud: "aws" }).map(model => model.id)).toEqual([first]);
  expect(index.list({ tier: ["value"], cloud: "azure" }).map(model => model.id)).toEqual([first]);
  expect(index.list({ tier: ["budget"], cloud: "azure" })).toEqual([]);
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
    expect(Object.keys((await client.selection({ tier: ["value"], cloud: "aws" })).models)).toEqual([first]);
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

test("workspace selection retains tier policy and annotates matched endpoint identities", () => {
  const catalog = tierCatalog();
  const endpoint: WorkspaceEndpoint = {
    name: "my-sol-endpoint",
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
  expect(feed.selection).toEqual(catalog.selection);
  expect(feed.models[endpoint.name]?.public_id).toBe(first);
  expect(feed.models[endpoint.name]?.accessible).toBe(true);
  expect(feed.models[first]?.accessible).toBe(false);
  expect(feed.models[endpoint.name]?.tiers).toEqual(catalog.models[first]!.tiers);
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
      "selection", "--tier", "value", "--cloud", "aws", "--url", catalogPath,
    ], { stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
    expect(await child.exited).toBe(0);
    expect(stderr).toContain("Using file catalog");
    expect(Object.keys(parseSelectionFeed(JSON.parse(stdout)).models)).toEqual([first]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
