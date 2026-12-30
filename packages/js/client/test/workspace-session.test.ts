import { afterAll, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type ModelServingConnectionGenerator,
  type WorkspaceClientLike,
  createModelCatalogClient,
  parseCatalogSearchIndex,
  parseModelCatalog,
} from "../src/index.js";
import { createModelCatalogClient as createBrowserModelCatalogClient } from "../src/browser.js";
import { createMemoryWorkspaceCacheStore } from "../src/workspace-cache.js";

const fixtures = new URL("../../../../fixtures/workspace-overlay/", import.meta.url);
const catalogPath = fileURLToPath(new URL("public-catalog.json", fixtures));
const searchIndexPath = fileURLToPath(new URL("public-search-index.json", fixtures));
const publicCatalog = parseModelCatalog(await Bun.file(catalogPath).json());
const publicIndex = parseCatalogSearchIndex(await Bun.file(searchIndexPath).json());
const unpublished = await Bun.file(new URL("cases/unpublished/serving-endpoints.json", fixtures)).json();
const directory = await mkdtemp(join(tmpdir(), "dbx-model-catalog-session-"));
afterAll(() => rm(directory, { force: true, recursive: true }));

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

function clock(start = Date.parse("2026-12-03T18:00:00Z")) {
  const state = { now: start };
  return { now: () => state.now, advance: (ms: number) => void (state.now += ms) };
}

/** Workspace fetch stub: counts requests per path and fails listings while `fail` is set. */
function workspace(listing: unknown = unpublished) {
  const state = { fail: false, me: true, listings: 0, users: 0, paths: [] as string[] };
  const fetcher = Object.assign(
    async (input: Parameters<typeof fetch>[0]) => {
      const url = new URL(String(input));
      state.paths.push(url.pathname);
      if (url.pathname.endsWith("/Me")) {
        state.users += 1;
        return state.me ? Response.json({ id: "42" }) : new Response("no", { status: 403 });
      }
      if (url.pathname.endsWith("/model-services")) return Response.json({ model_services: [] });
      state.listings += 1;
      return state.fail ? new Response("down", { status: 503 }) : Response.json(listing);
    },
    { preconnect: fetch.preconnect },
  ) as typeof fetch;
  return { state, fetcher };
}

async function client(options: { generator?: ModelServingConnectionGenerator; now?: () => number } = {}) {
  const stub = workspace();
  const catalog = await createModelCatalogClient(publicCatalog, {
    searchIndex: publicIndex,
    fetch: stub.fetcher,
    modelServingClient: options.generator ?? { host: "adb-1234567890123456.7.azuredatabricks.net", headers: { Authorization: "Bearer t" } },
    workspaceCache: { store: createMemoryWorkspaceCacheStore(), ...(options.now ? { now: options.now } : {}) },
  });
  return { ...stub, catalog };
}

describe("public-only regression", () => {
  test("a client without workspace options is disabled and never requests the workspace", async () => {
    const requested: string[] = [];
    const fetcher = Object.assign(
      async (input: Parameters<typeof fetch>[0]) => {
        requested.push(String(input));
        return Response.json(String(input).endsWith("catalog.json") ? publicCatalog : publicIndex);
      },
      { preconnect: fetch.preconnect },
    ) as typeof fetch;
    const clients = [
      await createBrowserModelCatalogClient("https://example.com/catalog.json", { fetch: fetcher }),
      await createModelCatalogClient("https://example.com/catalog.json", { fetch: fetcher }),
      await createModelCatalogClient(publicCatalog, { searchIndex: publicIndex }),
    ];
    for (const catalog of clients) {
      expect(await catalog.catalog()).toEqual(publicCatalog);
      expect(await catalog.searchIndex()).toEqual(publicIndex);
      expect((await catalog.list({ query: "gpt", limit: 5 })).map(record => record.id)).toEqual([
        "databricks-gpt-6-1-sol",
        "databricks-gpt-5-2",
      ]);
      expect(await catalog.workspaceStatus()).toEqual({ status: "disabled", persistent: false });
      expect(await catalog.refreshWorkspace()).toEqual({ status: "disabled", persistent: false });
      expect(await catalog.isAccessible("databricks-gpt-5-2")).toBe(false);
      await catalog.evictWorkspace({ all: true });
      await catalog.close();
    }
    expect(requested).toEqual([
      "https://example.com/catalog.json",
      "https://example.com/search-index.json",
      "https://example.com/catalog.json",
      "https://example.com/search-index.json",
    ]);
  });
});

describe("runtime search over accessible private models", () => {
  test("get, resolve, search, list, and stream include the private endpoint", async () => {
    const { catalog } = await client();
    expect((await catalog.get("system.ai.gpt-6-3"))?.id).toBe("databricks-gpt-6-3");
    expect((await catalog.resolve("gpt-6.3"))?.record.id).toBe("databricks-gpt-6-3");
    expect((await catalog.search("gpt 6.3", 1))[0]?.record.id).toBe("databricks-gpt-6-3");
    expect((await catalog.list({ capability: ["tools"], limit: null })).map(record => record.id))
      .toContain("databricks-gpt-6-3");
    const streamed: string[] = [];
    for await (const record of catalog.stream({ query: "gpt", limit: null })) streamed.push(record.id);
    expect(streamed).toContain("databricks-gpt-6-3");
    expect(await catalog.isAccessible("databricks-gpt-6-3")).toBe(true);
    expect(await catalog.isAccessible("databricks-gpt-6-1-sol")).toBe(false);
    expect((await catalog.effectiveCatalog()).endpoints["databricks-gpt-6-3"]?.fields.name).toBe("workspace");
  });
});

describe("refresh schedule", () => {
  test("concurrent reads share one attempt and reads within five minutes make no request", async () => {
    const time = clock();
    const { catalog, state } = await client({ now: time.now });
    await Promise.all([catalog.list(), catalog.search("gpt"), catalog.workspaceStatus(), catalog.catalog()]);
    expect([state.users, state.listings]).toEqual([1, 1]);
    time.advance(4 * MINUTE);
    await catalog.list();
    expect([state.users, state.listings]).toEqual([1, 1]);
    time.advance(MINUTE);
    expect((await catalog.workspaceStatus()).status).toBe("current");
    expect([state.users, state.listings]).toEqual([2, 2]);
  });

  test("a generator is called once per attempt and serves both requests", async () => {
    let calls = 0;
    const { catalog, state } = await client({
      generator: async () => {
        calls += 1;
        return { host: "https://dbc-a1b2c3d4-e5f6.cloud.databricks.com/?o=987", headers: { Authorization: `Bearer t${calls}` } };
      },
    });
    const status = await catalog.workspaceStatus();
    expect(status).toMatchObject({ status: "current", workspace: "id:987", persistent: false });
    expect(calls).toBe(1);
    expect(state.paths).toEqual(["/api/2.0/preview/scim/v2/Me", "/api/2.0/serving-endpoints", "/api/2.1/unity-catalog/model-services"]);
    await catalog.refreshWorkspace();
    expect(calls).toBe(2);
  });

  test("a generator without a host fails that refresh with a validation error, not a throw", async () => {
    let host = "";
    const { catalog, state } = await client({ generator: () => ({ host }) });
    expect(await catalog.refreshWorkspace()).toMatchObject({
      status: "unavailable",
      error: expect.stringContaining("WorkspaceConnectionError"),
    });
    expect(state.paths).toHaveLength(0);
    expect((await catalog.list({ limit: null })).length).toBe(Object.keys(publicCatalog.models).length);
    host = "adb-1234567890123456.7.azuredatabricks.net";
    expect((await catalog.refreshWorkspace()).status).toBe("current");
  });

  test("initial failure keeps the public catalog and claims no access", async () => {
    const time = clock();
    const { catalog, state } = await client({ now: time.now });
    state.fail = true;
    const status = await catalog.workspaceStatus();
    expect(status).toMatchObject({ status: "unavailable", workspace: "id:1234567890123456" });
    expect(status.error).toContain("503");
    expect(status.refreshed_at).toBeUndefined();
    expect(await catalog.catalog()).toEqual(publicCatalog);
    expect(Object.keys((await catalog.effectiveCatalog()).endpoints)).toEqual([]);
    expect(await catalog.isAccessible("databricks-gpt-5-2")).toBe(false);
  });

  test("a failed refresh serves the overlay as stale for at most seven days", async () => {
    const time = clock();
    const { catalog, state } = await client({ now: time.now });
    expect((await catalog.workspaceStatus()).status).toBe("current");
    state.fail = true;
    time.advance(DAY);
    const stale = await catalog.refreshWorkspace();
    expect(stale).toMatchObject({ status: "stale", age_seconds: DAY / 1000 });
    expect(stale.error).toContain("503");
    expect(await catalog.isAccessible("databricks-gpt-6-3")).toBe(true);
    time.advance(7 * DAY);
    expect((await catalog.refreshWorkspace()).status).toBe("unavailable");
    expect(await catalog.isAccessible("databricks-gpt-6-3")).toBe(false);
  });

  test("a network drop that fails both the principal and the listing still serves stale", async () => {
    const time = clock();
    const { catalog, state } = await client({ now: time.now });
    expect((await catalog.workspaceStatus()).status).toBe("current");
    state.fail = true;
    state.me = false;
    time.advance(6 * MINUTE);
    const stale = await catalog.refreshWorkspace();
    expect(stale.status).toBe("stale");
    expect(stale.error).toContain("503");
    expect(await catalog.isAccessible("databricks-gpt-6-3")).toBe(true);
    state.fail = false;
    state.me = true;
    time.advance(6 * MINUTE);
    expect((await catalog.refreshWorkspace()).status).toBe("current");
    expect(await catalog.isAccessible("databricks-gpt-6-3")).toBe(true);
  });

  test("eviction drops the overlay so the next read lists endpoints again", async () => {
    const { catalog, state } = await client();
    await catalog.list();
    await catalog.evictWorkspace();
    await catalog.list();
    expect(state.listings).toBe(2);
    await catalog.evictWorkspace({ all: true });
    await catalog.list();
    expect(state.listings).toBe(3);
  });

  test("without a principal the overlay stays in the session and is not persistent", async () => {
    const { catalog, state } = await client();
    state.me = false;
    expect(await catalog.workspaceStatus()).toMatchObject({ status: "current", persistent: false });
    expect(await catalog.isAccessible("databricks-gpt-6-3")).toBe(true);
  });
});

describe("Node workspace client with the persistent cache", () => {
  function sdkClient(token: string) {
    const requests: string[] = [];
    const workspaceClient: WorkspaceClientLike = {
      config: {
        async getHost() {
          return new URL("https://adb-1234567890123456.7.azuredatabricks.net");
        },
        async authenticate(headers) {
          headers.set("Authorization", `Bearer ${token}`);
        },
      },
      apiClient: {
        async request(options) {
          requests.push(options.path);
          return options.path.endsWith("/Me") ? { id: "sp-1", userName: "robot@example.com" } : unpublished;
        },
      },
    };
    return { requests, workspaceClient };
  }

  test("persists only the normalized inventory and shares it across sessions", async () => {
    const filename = join(directory, "workspace-catalog.json");
    const token = "dapi-super-secret-token";
    const first = sdkClient(token);
    const options = { searchIndex: searchIndexPath, workspaceCache: { filename } };
    {
      await using catalog = await createModelCatalogClient(catalogPath, { ...options, modelServingClient: first.workspaceClient });
      expect(catalog.source).toEqual({ kind: "file", location: catalogPath });
      expect(await catalog.workspaceStatus()).toMatchObject({ status: "current", persistent: true });
      expect((await catalog.get("databricks-gpt-6-3"))?.name).toBe("GPT 6.3");
    }
    const persisted = await readFile(filename, "utf8");
    expect(persisted).toContain("databricks-gpt-6-3");
    for (const secret of [token, "Bearer", "Authorization", "sp-1", "robot@example.com"]) {
      expect(persisted).not.toContain(secret);
    }

    const second = sdkClient(token);
    await using catalog = await createModelCatalogClient(catalogPath, { ...options, modelServingClient: second.workspaceClient });
    expect(await catalog.isAccessible("databricks-gpt-6-3")).toBe(true);
    expect(second.requests).toEqual(["/api/2.0/preview/scim/v2/Me"]);
    await catalog.evictWorkspace();
    expect(await readFile(filename, "utf8").catch(() => "")).not.toContain("databricks-gpt-6-3");
  });
});
