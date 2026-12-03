import { afterAll, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KeyvFile } from "keyv-file";
import { createPersistentWorkspaceCatalogCache } from "../src/index.js";
import {
  DEFAULT_WORKSPACE_REFRESH_AFTER_MS,
  DEFAULT_WORKSPACE_STALE_ON_ERROR_MS,
  createMemoryWorkspaceCacheStore,
  createWorkspaceCatalogCache,
  workspaceCacheKey,
} from "../src/workspace-cache.js";
import { resolveWorkspaceIdentity } from "../src/workspace-identity.js";
import { connectModelServing } from "../src/workspace-client.js";
import type { RawServingEndpointsListing } from "../src/workspace-connection.js";

const directory = await mkdtemp(join(tmpdir(), "dbx-model-catalog-cache-"));
afterAll(() => rm(directory, { force: true, recursive: true }));

const azure = resolveWorkspaceIdentity("adb-123.4.azuredatabricks.net");
const aws = resolveWorkspaceIdentity("https://fevm-x.cloud.databricks.com");

function clock(start = 1_000_000) {
  const state = { now: start };
  return { now: () => state.now, advance: (ms: number) => (state.now += ms) };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => (resolve = r));
  return { promise, resolve };
}

describe("cache keys", () => {
  test("two principals on one workspace get different keys", async () => {
    const a = await workspaceCacheKey({ workspace: azure, contractVersion: 1, principal: "user-a" });
    const b = await workspaceCacheKey({ workspace: azure, contractVersion: 1, principal: "user-b" });
    expect(a.id).not.toBe(b.id);
    expect(a.shared && b.shared).toBe(true);
  });

  test("one principal on two workspaces gets different keys", async () => {
    const a = await workspaceCacheKey({ workspace: azure, contractVersion: 1, principal: "user-a" });
    const b = await workspaceCacheKey({ workspace: aws, contractVersion: 1, principal: "user-a" });
    expect(a.id).not.toBe(b.id);
  });

  test("keys hash the principal and include the contract version", async () => {
    const key = await workspaceCacheKey({ workspace: azure, contractVersion: 7, principal: "user-a" });
    expect(key.id).not.toContain("user-a");
    expect(key.id).toMatch(/^workspace-catalog\/v7\/workspace_id:123\/[0-9a-f]{64}$/);
  });

  test("no principal produces a session-only key", async () => {
    const key = await workspaceCacheKey({ workspace: azure, contractVersion: 1 });
    expect(key).toEqual({ id: "workspace-catalog/v1/workspace_id:123/session", shared: false });
  });
});

describe("workspace catalog cache", () => {
  test("refreshes after write while serving the cached value", async () => {
    const time = clock();
    const cache = createWorkspaceCatalogCache<string>({ store: createMemoryWorkspaceCacheStore(), now: time.now });
    const key = await workspaceCacheKey({ workspace: azure, contractVersion: 1, principal: "p" });
    let version = 0;
    const load = async () => `v${++version}`;

    expect(await cache.get(key, load)).toMatchObject({ value: "v1", status: "fresh", ageMs: 0 });
    time.advance(DEFAULT_WORKSPACE_REFRESH_AFTER_MS - 1);
    expect((await cache.get(key, load)).value).toBe("v1");
    expect(version).toBe(1);

    time.advance(1);
    expect(await cache.get(key, load)).toMatchObject({ value: "v1", status: "refreshing" });
    await cache.settle();
    expect(await cache.get(key, load)).toMatchObject({ value: "v2", status: "fresh" });
  });

  test("returns bounded stale values with age and error, then stops after seven days", async () => {
    const time = clock();
    const cache = createWorkspaceCatalogCache<string>({ store: createMemoryWorkspaceCacheStore(), now: time.now });
    const key = await workspaceCacheKey({ workspace: azure, contractVersion: 1, principal: "p" });
    const failure = new Error("serving endpoints unavailable");
    await cache.get(key, async () => "good");
    const failing = async (): Promise<string> => {
      throw failure;
    };

    time.advance(DEFAULT_WORKSPACE_REFRESH_AFTER_MS);
    await cache.get(key, failing);
    await cache.settle();
    const stale = await cache.get(key, failing);
    expect(stale).toMatchObject({ value: "good", status: "stale", error: failure });
    expect(stale.ageMs).toBe(DEFAULT_WORKSPACE_REFRESH_AFTER_MS);

    expect(await cache.refresh(key, failing)).toMatchObject({ value: "good", status: "stale", error: failure });

    time.advance(DEFAULT_WORKSPACE_STALE_ON_ERROR_MS);
    await expect(cache.get(key, failing)).rejects.toBe(failure);
    await expect(cache.refresh(key, failing)).rejects.toBe(failure);
  });

  test("coalesces identical in-flight loads across caches sharing a store", async () => {
    const store = createMemoryWorkspaceCacheStore();
    const first = createWorkspaceCatalogCache<string>({ store });
    const second = createWorkspaceCatalogCache<string>({ store });
    const key = await workspaceCacheKey({ workspace: azure, contractVersion: 1, principal: "p" });
    const gate = deferred<string>();
    let calls = 0;
    const load = () => {
      calls += 1;
      return gate.promise;
    };
    const results = Promise.all([first.get(key, load), second.get(key, load), first.refresh(key, load)]);
    gate.resolve("shared");
    expect((await results).map(result => result.value)).toEqual(["shared", "shared", "shared"]);
    expect(calls).toBe(1);
  });

  test("evicts only the targeted workspace and principal", async () => {
    const cache = createWorkspaceCatalogCache<string>({ store: createMemoryWorkspaceCacheStore() });
    const a = await workspaceCacheKey({ workspace: azure, contractVersion: 1, principal: "a" });
    const b = await workspaceCacheKey({ workspace: azure, contractVersion: 1, principal: "b" });
    await cache.get(a, async () => "a1");
    await cache.get(b, async () => "b1");

    expect(await cache.evict(a)).toBe(true);
    expect((await cache.get(a, async () => "a2")).value).toBe("a2");
    expect((await cache.get(b, async () => "b2")).value).toBe("b1");

    await cache.clear();
    expect((await cache.get(b, async () => "b3")).value).toBe("b3");
  });

  test("keys without a principal stay in session memory, never the shared store", async () => {
    const store = createMemoryWorkspaceCacheStore();
    const writes: string[] = [];
    const spy = { ...store, set: (key: string, value: unknown, ttl?: number) => (writes.push(key), store.set(key, value, ttl)) };
    const cache = createWorkspaceCatalogCache<string>({ store: spy });
    const key = await workspaceCacheKey({ workspace: azure, contractVersion: 1 });

    expect(await cache.get(key, async () => "session")).toMatchObject({ value: "session", shared: false });
    expect(writes).toHaveLength(0);
    const other = createWorkspaceCatalogCache<string>({ store: spy });
    expect((await other.get(key, async () => "other session")).value).toBe("other session");
  });
});

describe("persistent cache isolation", () => {
  test("persists principal-scoped entries without tokens or headers", async () => {
    const filename = join(directory, "workspace-catalog.json");
    const token = "dapi-super-secret-token";
    const fetcher = Object.assign(
      async (input: Parameters<typeof fetch>[0]) =>
        Response.json(
          String(input).endsWith("/Me")
            ? { id: "user-1", userName: "a@example.com" }
            : { endpoints: [{ name: "private-endpoint" }] },
        ),
      { preconnect: fetch.preconnect },
    ) as typeof fetch;
    const snapshot = await connectModelServing(
      { host: "adb-123.4.azuredatabricks.net", headers: { Authorization: `Bearer ${token}` } },
      { fetch: fetcher },
    ).snapshot();
    const key = await workspaceCacheKey({
      workspace: snapshot.workspace,
      contractVersion: 1,
      principal: await snapshot.principal(),
    });
    const cache = createPersistentWorkspaceCatalogCache<RawServingEndpointsListing>({ filename });

    const loaded = await cache.get(key, () => snapshot.listServingEndpoints());
    expect(loaded).toMatchObject({ status: "fresh", shared: true });

    const persisted = await readFile(filename, "utf8");
    expect(persisted).toContain("private-endpoint");
    expect(persisted).toContain(key.id);
    for (const secret of [token, "Bearer", "Authorization", "authorization", "user-1", "a@example.com"]) {
      expect(persisted).not.toContain(secret);
      expect(key.id).not.toContain(secret);
    }
    const reopened = new KeyvFile({ filename });
    expect(await reopened.get(key.id)).toMatchObject({ value: { endpoints: [{ name: "private-endpoint" }] } });
  });
});
