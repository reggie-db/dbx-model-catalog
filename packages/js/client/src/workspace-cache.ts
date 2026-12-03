import { WORKSPACE_OVERLAY_RULES } from "./_generated/workspace-rules.js";
import type { WorkspaceIdentity } from "./workspace-identity.js";

/** Five minutes, from the shared `cache.refresh_interval_seconds` rule. */
export const DEFAULT_WORKSPACE_REFRESH_AFTER_MS: number =
  WORKSPACE_OVERLAY_RULES.cache.refresh_interval_seconds * 1000;
/** Seven days, from the shared `cache.stale_ttl_seconds` rule. */
export const DEFAULT_WORKSPACE_STALE_ON_ERROR_MS: number =
  WORKSPACE_OVERLAY_RULES.cache.stale_ttl_seconds * 1000;

/** Keyv-store-compatible persistence (for example `keyv-file`'s `KeyvFile`). `ttl` is milliseconds. */
export interface WorkspaceCacheStore {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown, ttl?: number): Promise<unknown>;
  delete(key: string): Promise<boolean>;
  clear(): Promise<unknown>;
}

/**
 * Cache key for one workspace, contract version, and principal. `shared` is false when no
 * principal identity is available; such entries stay in the cache instance's session memory.
 */
export interface WorkspaceCacheKey {
  readonly id: string;
  readonly shared: boolean;
}

export interface WorkspaceCacheKeyInput {
  /** Workspace identity; absent when the source exposes no host, which keeps the key session-only. */
  readonly workspace?: WorkspaceIdentity | undefined;
  readonly contractVersion: string | number;
  /** Non-secret principal identity, such as the SCIM `Me` id. Stored only as a SHA-256 hash. */
  readonly principal?: string | undefined;
}

export interface WorkspaceCatalogCacheOptions {
  /** Shared store for keys with a principal. Defaults to process-wide memory. */
  store?: WorkspaceCacheStore;
  /** Age after which a hit is returned while one background refresh runs. Defaults to 5 minutes. */
  refreshAfterMs?: number;
  /** Maximum age of an entry served while refreshing or after a refresh error. Defaults to 7 days. */
  staleOnErrorMs?: number;
  now?: () => number;
}

/** `fresh`: within the refresh interval; `refreshing`: served while a refresh runs; `stale`: the last refresh failed. */
export type WorkspaceCacheStatus = "fresh" | "refreshing" | "stale";

export interface WorkspaceCacheResult<T> {
  readonly value: T;
  readonly status: WorkspaceCacheStatus;
  readonly writtenAt: number;
  readonly ageMs: number;
  readonly shared: boolean;
  /** The most recent refresh error when `status` is `stale`. */
  readonly error?: unknown;
}

export interface WorkspaceCatalogCache<T> {
  /** Return a cached value, refreshing in the background after the refresh interval, or load it. */
  get(key: WorkspaceCacheKey, load: () => Promise<T>): Promise<WorkspaceCacheResult<T>>;
  /** Reload now, returning a bounded stale entry with its error if the load fails. */
  refresh(key: WorkspaceCacheKey, load: () => Promise<T>): Promise<WorkspaceCacheResult<T>>;
  /** Remove only the matching workspace and principal entry. */
  evict(key: WorkspaceCacheKey): Promise<boolean>;
  /** Remove every entry in the shared store and this instance's session memory. */
  clear(): Promise<void>;
  /** Wait for background refreshes started by this instance. */
  settle(): Promise<void>;
}

interface Entry<T> {
  readonly value: T;
  readonly writtenAt: number;
}

interface StoreState {
  readonly inflight: Map<string, Promise<Entry<unknown>>>;
  readonly failures: Map<string, { readonly error: unknown; readonly at: number }>;
}

const sharedMemoryStore = createMemoryWorkspaceCacheStore();
const storeStates = new WeakMap<WorkspaceCacheStore, StoreState>();

/**
 * Build a key from workspace identity, contract version, and SHA-256 of the principal identity.
 * The key is shared only when both the workspace and the principal are known.
 */
export async function workspaceCacheKey(input: WorkspaceCacheKeyInput): Promise<WorkspaceCacheKey> {
  const principal = input.workspace ? input.principal?.trim() : undefined;
  const scope = principal ? await sha256(principal) : "session";
  const workspace = input.workspace
    ? `${input.workspace.kind}:${encodeURIComponent(input.workspace.value)}`
    : "unknown";
  return {
    id: `workspace-catalog/v${input.contractVersion}/${workspace}/${scope}`,
    shared: Boolean(principal),
  };
}

/** In-memory store with millisecond TTLs. */
export function createMemoryWorkspaceCacheStore(now: () => number = Date.now): WorkspaceCacheStore {
  const entries = new Map<string, { value: unknown; expires?: number }>();
  return {
    async get(key) {
      const entry = entries.get(key);
      if (entry?.expires !== undefined && entry.expires <= now()) entries.delete(key);
      return entries.get(key)?.value;
    },
    async set(key, value, ttl) {
      entries.set(key, ttl ? { value, expires: now() + ttl } : { value });
      return true;
    },
    async delete(key) {
      return entries.delete(key);
    },
    async clear() {
      entries.clear();
    },
  };
}

/** Workspace-scoped cache with refresh-after-write, in-flight coalescing, and bounded stale-on-error. */
export function createWorkspaceCatalogCache<T>(
  options: WorkspaceCatalogCacheOptions = {},
): WorkspaceCatalogCache<T> {
  const now = options.now ?? Date.now;
  const refreshAfterMs = options.refreshAfterMs ?? DEFAULT_WORKSPACE_REFRESH_AFTER_MS;
  const staleOnErrorMs = options.staleOnErrorMs ?? DEFAULT_WORKSPACE_STALE_ON_ERROR_MS;
  const shared = options.store ?? sharedMemoryStore;
  const session = createMemoryWorkspaceCacheStore(now);
  const background = new Set<Promise<unknown>>();

  const storeFor = (key: WorkspaceCacheKey) => (key.shared ? shared : session);

  const read = async (key: WorkspaceCacheKey): Promise<Entry<T> | undefined> => {
    const entry = (await storeFor(key).get(key.id)) as Entry<T> | undefined;
    if (!entry || typeof entry.writtenAt !== "number") return undefined;
    return now() - entry.writtenAt < staleOnErrorMs ? entry : undefined;
  };

  const load = (key: WorkspaceCacheKey, loader: () => Promise<T>): Promise<Entry<T>> => {
    const store = storeFor(key);
    const state = stateFor(store);
    const existing = state.inflight.get(key.id);
    if (existing) return existing as Promise<Entry<T>>;
    const pending = (async () => {
      try {
        const entry: Entry<T> = { value: await loader(), writtenAt: now() };
        await store.set(key.id, entry, staleOnErrorMs);
        state.failures.delete(key.id);
        return entry;
      } catch (error) {
        state.failures.set(key.id, { error, at: now() });
        throw error;
      } finally {
        state.inflight.delete(key.id);
      }
    })();
    state.inflight.set(key.id, pending);
    return pending;
  };

  const result = (
    key: WorkspaceCacheKey,
    entry: Entry<T>,
    status: WorkspaceCacheStatus,
    error?: unknown,
  ): WorkspaceCacheResult<T> => ({
    value: entry.value,
    status,
    writtenAt: entry.writtenAt,
    ageMs: Math.max(0, now() - entry.writtenAt),
    shared: key.shared,
    ...(status === "stale" ? { error } : {}),
  });

  return {
    async get(key, loader) {
      const entry = await read(key);
      if (!entry) return result(key, await load(key, loader), "fresh");
      if (now() - entry.writtenAt < refreshAfterMs) return result(key, entry, "fresh");
      const failure = stateFor(storeFor(key)).failures.get(key.id);
      const failed = failure !== undefined && failure.at >= entry.writtenAt;
      // After a failed refresh, retry at most once per refresh interval.
      if (!failed || now() - failure.at >= refreshAfterMs) {
        const refresh = load(key, loader).catch(() => undefined);
        background.add(refresh);
        void refresh.finally(() => background.delete(refresh));
      }
      return failed ? result(key, entry, "stale", failure.error) : result(key, entry, "refreshing");
    },

    async refresh(key, loader) {
      try {
        return result(key, await load(key, loader), "fresh");
      } catch (error) {
        const entry = await read(key);
        if (!entry) throw error;
        return result(key, entry, "stale", error);
      }
    },

    async evict(key) {
      const store = storeFor(key);
      stateFor(store).failures.delete(key.id);
      return store.delete(key.id);
    },

    async clear() {
      stateFor(shared).failures.clear();
      stateFor(session).failures.clear();
      await Promise.all([shared.clear(), session.clear()]);
    },

    async settle() {
      while (background.size > 0) await Promise.all([...background]);
    },
  };
}

function stateFor(store: WorkspaceCacheStore): StoreState {
  let state = storeStates.get(store);
  if (!state) {
    state = { inflight: new Map(), failures: new Map() };
    storeStates.set(store, state);
  }
  return state;
}

async function sha256(value: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}
