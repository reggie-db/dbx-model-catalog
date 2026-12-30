import { afterAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = fileURLToPath(new URL("..", import.meta.url));
const workspaceRoot = resolve(root, "../../..");

/** Names exported by both entry points. Adding to the public API means adding here, deliberately. */
const sharedApi = [
  "Availability",
  "AveragePrice",
  "Benchmark",
  "BrowserModelServingClientOption",
  "BrowserWebSocketCatalogPayload",
  "BrowserWebSocketCatalogTransport",
  "CachedWorkspaceOverlay",
  "Capabilities",
  "CatalogAveragePriceSchema",
  "CatalogCapabilitiesSchema",
  "CatalogFilters",
  "CatalogIdentityIndex",
  "CatalogIdentityMatch",
  "CatalogLatencySchema",
  "CatalogModel",
  "CatalogModelRecord",
  "CatalogModelRecordSchema",
  "CatalogModelSchema",
  "CatalogPreferenceRankingSchema",
  "CatalogPriceSchema",
  "CatalogRankingSchema",
  "CatalogRateLimitsSchema",
  "CatalogScoreRankingSchema",
  "CatalogSearchIndexDocument",
  "CatalogSearchIndexPayload",
  "CatalogSearchIndexSchema",
  "CatalogSearchMatch",
  "CatalogSearchQualityScores",
  "CatalogStatusSchema",
  "EFFECTIVE_CATALOG_CONTRACT_VERSION",
  "EffectiveEndpoint",
  "EffectiveModelCatalog",
  "EffectiveModelCatalogSchema",
  "EvidenceSourceStatus",
  "EnrichedLiveModel",
  "FieldOrigin",
  "IdentityCandidate",
  "Latency",
  "Limits",
  "MatchedPublicIdentity",
  "Modalities",
  "ModelCatalog",
  "ModelCatalogClient",
  "ModelCatalogClientOptions",
  "ModelCatalogIndex",
  "ModelCatalogSchema",
  "ModelCatalogSource",
  "ModelCatalogSourceInput",
  "ModelCatalogSourceKind",
  "ModelEvidence",
  "Tier",
  "TierSchema",
  "TierDefinitionSchema",
  "TierMembershipSchema",
  "ModelIdentity",
  "ModelIdentityKind",
  "ModelServingConnection",
  "ModelServingConnectionGenerator",
  "InvocationRoute",
  "InvocationRouteOptions",
  "InvocationVia",
  "effectiveRoute",
  "endpointRoute",
  "recordRoute",
  "Notice",
  "PUBLISHED_CATALOG_DATABASE_URL",
  "PUBLISHED_CATALOG_INDEX_URL",
  "PUBLISHED_CATALOG_ROOT_URL",
  "PUBLISHED_CATALOG_SCHEMA_URL",
  "PUBLISHED_CATALOG_SCHEMA_VERSION",
  "PUBLISHED_CATALOG_SEARCH_INDEX_URL",
  "PUBLISHED_CATALOG_SELECTION_URL",
  "PUBLISHED_CATALOG_URL",
  "Price",
  "Rankings",
  "RateLimits",
  "Reasoning",
  "Retirement",
  "SelectionFeed",
  "SelectionFeedSchema",
  "SelectionMetadata",
  "SelectionModel",
  "SourceLink",
  "Status",
  "Type",
  "TierDefinition",
  "TierMembership",
  "TierThreshold",
  "WorkspaceCacheOptions",
  "WorkspaceCacheStore",
  "WorkspaceCatalogCache",
  "WorkspaceEndpointCapabilities",
  "WorkspaceEndpointSource",
  "WorkspaceModelProfile",
  "WorkspaceRefresh",
  "WorkspaceRefreshSchema",
  "WorkspaceRefreshStatus",
  "catalogRecords",
  "buildSelectionFeed",
  "createModelCatalogIndex",
  "createModelCatalogClient",
  "enrichLiveModels",
  "parseCatalogModelRecord",
  "parseCatalogSearchIndex",
  "parseEffectiveModelCatalog",
  "parseModelCatalog",
  "parseSelectionFeed",
];

/** Node-only additions: SDK client shapes and the file-backed workspace cache. */
const nodeOnlyApi = [
  "ModelServingClientOption",
  "ModelServingSdkClientLike",
  "NodeWorkspaceCacheOptions",
  "WorkspaceClientLike",
  "WorkspaceClientRequest",
  "createPersistentWorkspaceCatalogCache",
];

function exportedNames(...entries: string[]): string[][] {
  const program = ts.createProgram(entries, {
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    target: ts.ScriptTarget.ES2023,
    noEmit: true,
    skipLibCheck: true,
    types: ["bun", "node"],
  });
  const checker = program.getTypeChecker();
  return entries.map(entry => {
    const module = checker.getSymbolAtLocation(program.getSourceFile(entry)!)!;
    return checker.getExportsOfModule(module).map(symbol => symbol.name).sort();
  });
}

describe("public API", () => {
  test("each entry point exports exactly the documented names", () => {
    const [browser, main] = exportedNames(join(root, "src/browser.ts"), join(root, "src/index.ts"));
    expect(browser).toEqual([...sharedApi].sort());
    expect(main).toEqual([...sharedApi, ...nodeOnlyApi].sort());
  }, 30_000);

  test("the Node entry point widens createModelCatalogClient to SDK clients and file paths", async () => {
    const [browser, main] = await Promise.all([import("../src/browser.js"), import("../src/index.js")]);
    expect(main.createModelCatalogClient).not.toBe(browser.createModelCatalogClient);
    expect(main.parseModelCatalog).toBe(browser.parseModelCatalog);
  });

  test("package exports map only the Node and browser entry points", async () => {
    const manifest = await Bun.file(join(root, "package.json")).json();
    expect(Object.keys(manifest.exports)).toEqual([".", "./browser", "./package.json"]);
    expect(manifest.exports["."]).toMatchObject({ types: "./dist/index.d.ts", import: "./dist/index.js" });
    expect(manifest.exports["./browser"]).toMatchObject({ types: "./dist/browser.d.ts", import: "./dist/browser.js" });
    const dependencies = Object.keys(manifest.dependencies);
    expect(dependencies).not.toContain("@databricks/sdk-experimental");
    expect(dependencies).not.toContain("@databricks/sdk-modelserving");
    expect(dependencies.some((name: string) => name.startsWith("@dbx-tools/"))).toBe(false);
    // The WebSocket transport's packages are optional peers only.
    for (const name of ["pynect", "@chanx-js/client"]) {
      expect(dependencies).not.toContain(name);
      expect(manifest.peerDependenciesMeta[name]).toEqual({ optional: true });
    }
  });
});

// Pyduet and its runtime are test-only: no published artifact may mention them.
describe("polyglot test dependencies stay dev-only", () => {
  const forbidden = /pyduet|pyfig|@dbx-model-catalog\/test-client/;
  type Manifest = Partial<Record<"dependencies" | "peerDependencies" | "optionalDependencies", Record<string, string>>>;
  const runtimeDependencies = (manifest: Manifest) =>
    JSON.stringify([manifest.dependencies, manifest.peerDependencies, manifest.optionalDependencies]);

  test("the client manifest, its packed tarball, and the test package's own manifest", async () => {
    expect(runtimeDependencies(await Bun.file(join(root, "package.json")).json())).not.toMatch(forbidden);

    const scratch = await mkdtemp(join(tmpdir(), "dbx-model-catalog-pack-"));
    try {
      const pack = Bun.spawn(
        [process.execPath, "pm", "pack", "--ignore-scripts", "--quiet", "--destination", scratch],
        { cwd: root, stdout: "pipe", stderr: "pipe" },
      );
      expect(await pack.exited).toBe(0);
      const [tarball] = (await readdir(scratch)).filter(name => name.endsWith(".tgz"));
      expect(tarball).toBeDefined();
      expect(await Bun.spawn(["tar", "-xzf", join(scratch, tarball!), "-C", scratch]).exited).toBe(0);
      const packed = join(scratch, "package");
      for await (const file of new Bun.Glob("**/*.{js,ts,json}").scan({ cwd: packed })) {
        expect({ file, mentions: forbidden.test(await Bun.file(join(packed, file)).text()) })
          .toEqual({ file, mentions: false });
      }
    } finally {
      await rm(scratch, { force: true, recursive: true });
    }

    // Private with no version: neither scripts/release.ts nor `npm publish` can ship them.
    for (const name of ["client"]) {
      const manifest = await Bun.file(join(workspaceRoot, "packages/test", name, "package.json")).json();
      expect({ name, private: manifest.private, version: manifest.version })
        .toEqual({ name, private: true, version: undefined });
    }
  }, 30_000);
});

const examples = join(root, "tmp", `readme-examples-${process.pid}`);
afterAll(() => rm(examples, { force: true, recursive: true }));

test("every README and migration-guide TypeScript example typechecks against the exported APIs", async () => {
  const documents = [
    join(root, "README.md"),
    join(workspaceRoot, "README.md"),
    join(workspaceRoot, "docs/dbx-tools-migration.md"),
  ];
  const blocks = (await Promise.all(documents.map(path => Bun.file(path).text())))
    .flatMap(text => [...text.matchAll(/```(?:ts|typescript)\n([\s\S]*?)```/g)].map(match => match[1]!));
  expect(blocks.length).toBeGreaterThanOrEqual(8);
  await mkdir(examples, { recursive: true });
  await Promise.all(blocks.map((source, index) =>
    Bun.write(join(examples, `example-${index}.ts`), `${source}\nexport {};\n`)));
  await Bun.write(join(examples, "tsconfig.json"), JSON.stringify({
    extends: "../../tsconfig.json",
    compilerOptions: {
      noUnusedLocals: false,
      paths: {
        "@dbx-tools/dbx-model-catalog": [join(root, "src/index.ts")],
        "@dbx-tools/dbx-model-catalog/browser": [join(root, "src/browser.ts")],
      },
    },
    include: ["*.ts"],
  }));
  const tsc = Bun.spawn([process.execPath, "run", "tsc", "--noEmit", "-p", join(examples, "tsconfig.json")], {
    cwd: workspaceRoot,
    stderr: "pipe",
    stdout: "pipe",
  });
  const output = await new Response(tsc.stdout).text();
  expect(output).toBe("");
  expect(await tsc.exited).toBe(0);
}, 60_000);
