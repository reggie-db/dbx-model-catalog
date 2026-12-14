import type { WorkspaceRefresh } from "./_generated/schemas.js";
import { EFFECTIVE_CATALOG_CONTRACT_VERSION } from "./effective.js";
import { normalizeServingEndpoints, type WorkspaceEndpoint } from "./serving-endpoints.js";
import {
  DEFAULT_WORKSPACE_REFRESH_AFTER_MS,
  DEFAULT_WORKSPACE_STALE_ON_ERROR_MS,
  type WorkspaceCacheKey,
  type WorkspaceCacheResult,
  type WorkspaceCacheStore,
  type WorkspaceCatalogCache,
  createWorkspaceCatalogCache,
  workspaceCacheKey,
} from "./workspace-cache.js";
import type { ModelServingConnector, ModelServingSnapshot } from "./workspace-connection.js";
import { formatWorkspaceIdentity } from "./workspace-identity.js";

/** Cached overlay payload: the normalized endpoint inventory only, never headers or principals. */
export interface CachedWorkspaceOverlay {
  readonly endpoints: WorkspaceEndpoint[];
}

/** Workspace overlay refresh and persistence settings. */
export interface WorkspaceCacheOptions {
  /** Minimum time between refresh attempts. Defaults to five minutes. */
  refreshAfterMs?: number;
  /** Maximum age of an overlay served after a failed refresh. Defaults to seven days. */
  staleOnErrorMs?: number;
  /** Keyv-compatible store for principal-scoped overlays. Defaults to process memory. */
  store?: WorkspaceCacheStore;
  /** Whether `store` keeps entries across processes; reported as `WorkspaceRefresh.persistent`. */
  persistent?: boolean;
  /**
   * A prepared overlay cache, such as `createPersistentWorkspaceCatalogCache()`; replaces the cache
   * built from `store`, `refreshAfterMs`, and `staleOnErrorMs`.
   */
  cache?: WorkspaceCatalogCache<CachedWorkspaceOverlay>;
  now?: () => number;
}

/** The served endpoints (absent when enrichment is unavailable) and their refresh state. */
export interface WorkspaceOverlayState {
  readonly endpoints?: readonly WorkspaceEndpoint[];
  readonly refresh: WorkspaceRefresh;
}

interface Entry {
  readonly endpoints: WorkspaceEndpoint[];
  readonly writtenAt: number;
}

/**
 * One client's workspace overlay: refresh schedule, cache use, and failure state.
 *
 * A refresh is attempted when none was attempted within the refresh interval, or on
 * `load({ force: true })`. Each attempt takes one connector snapshot (a generator is called once) and
 * uses it for both the principal and Serving Endpoints requests. When the connection exposes no
 * workspace host or principal the overlay stays in session memory. A fresh cache entry
 * written by another client is reused; otherwise the inventory is fetched, coalesced per cache key.
 * A failed refresh serves the newest entry at most `staleOnErrorMs` old as `stale`, or reports the
 * workspace `unavailable` with no endpoints. Failures are reported in the state, never thrown.
 * Internal: catalog clients build it from their `modelServingClient` option.
 */
export class WorkspaceOverlaySession {
  private readonly cache: WorkspaceCatalogCache<CachedWorkspaceOverlay>;
  private readonly now: () => number;
  private readonly persistent: boolean;
  private readonly refreshAfterMs: number;
  private readonly staleOnErrorMs: number;
  private attemptedAt: number | undefined;
  private entry: Entry | undefined;
  private inflight: Promise<WorkspaceOverlayState> | undefined;
  private key: WorkspaceCacheKey | undefined;
  private state: WorkspaceOverlayState | undefined;
  private workspace: string | undefined;

  constructor(
    private readonly modelServing: ModelServingConnector,
    options: WorkspaceCacheOptions = {},
  ) {
    this.now = options.now ?? Date.now;
    this.refreshAfterMs = options.refreshAfterMs ?? DEFAULT_WORKSPACE_REFRESH_AFTER_MS;
    this.staleOnErrorMs = options.staleOnErrorMs ?? DEFAULT_WORKSPACE_STALE_ON_ERROR_MS;
    this.persistent = options.persistent ?? false;
    this.cache = options.cache ?? createWorkspaceCatalogCache<CachedWorkspaceOverlay>({
      refreshAfterMs: this.refreshAfterMs,
      staleOnErrorMs: this.staleOnErrorMs,
      now: this.now,
      ...(options.store === undefined ? {} : { store: options.store }),
    });
  }

  /** Return the current overlay, refreshing it when due (or when `force` is set). */
  load(options: { force?: boolean } = {}): Promise<WorkspaceOverlayState> {
    if (this.inflight) return this.inflight;
    const now = this.now();
    if (
      !options.force && this.state && this.attemptedAt !== undefined
      && now - this.attemptedAt < this.refreshAfterMs
    ) {
      return Promise.resolve(this.state);
    }
    const attempt = this.attempt(Boolean(options.force), now)
      .catch(error => this.failed(error, now, this.workspace));
    this.inflight = attempt.finally(() => {
      this.inflight = undefined;
    });
    return this.inflight;
  }

  /** Forget this session's overlay and delete its cache entry, or every entry when `all`. */
  async evict(options: { all?: boolean } = {}): Promise<void> {
    await this.inflight;
    if (options.all) await this.cache.clear();
    else if (this.key) await this.cache.evict(this.key);
    this.attemptedAt = this.entry = this.key = this.state = undefined;
  }

  /** Wait for the in-flight attempt and any background cache refreshes. */
  async settle(): Promise<void> {
    await this.inflight;
    await this.cache.settle();
  }

  private async attempt(force: boolean, now: number): Promise<WorkspaceOverlayState> {
    this.attemptedAt = now;
    let snapshot: ModelServingSnapshot;
    try {
      snapshot = await this.modelServing.snapshot();
    } catch (error) {
      return this.failed(error, now, this.workspace);
    }
    const scoped = snapshot;
    const workspace = scoped.workspace && formatWorkspaceIdentity(scoped.workspace);
    const lookup = await Promise.resolve()
      .then(() => scoped.principal())
      .then(principal => ({ principal, failed: false }), () => ({ principal: undefined, failed: true }));
    // A failed principal lookup (for example a network drop that also fails the listing) keeps the
    // previous key for the same workspace, so the stale entry stays available instead of the
    // overlay switching to an empty session-scoped key.
    const key = lookup.failed && this.key && workspace === this.workspace
      ? this.key
      : await workspaceCacheKey({
        workspace: scoped.workspace,
        contractVersion: EFFECTIVE_CATALOG_CONTRACT_VERSION,
        principal: lookup.principal,
      });
    if (workspace !== this.workspace || key.id !== this.key?.id) this.entry = undefined;
    this.workspace = workspace;
    this.key = key;
    const loader = async (): Promise<CachedWorkspaceOverlay> => ({
      endpoints: normalizeServingEndpoints(await scoped.listServingEndpoints()),
    });
    try {
      let result = force ? await this.cache.refresh(key, loader) : await this.cache.get(key, loader);
      // An entry past the refresh interval is refreshed now; the cache coalesces the request.
      if (result.status !== "fresh") result = await this.cache.refresh(key, loader);
      return this.succeeded(result, now);
    } catch (error) {
      return this.failed(error, now, workspace);
    }
  }

  private succeeded(result: WorkspaceCacheResult<CachedWorkspaceOverlay>, now: number): WorkspaceOverlayState {
    this.entry = { endpoints: result.value.endpoints, writtenAt: result.writtenAt };
    const stale = result.status === "stale";
    return this.serve(this.entry, now, {
      status: stale ? "stale" : "current",
      persistent: this.persistent && result.shared,
      ...(stale ? { error: describeError(result.error) } : {}),
    });
  }

  private failed(error: unknown, now: number, workspace: string | undefined): WorkspaceOverlayState {
    const fallback = this.entry && now - this.entry.writtenAt <= this.staleOnErrorMs ? this.entry : undefined;
    this.entry = fallback;
    this.workspace = workspace;
    return this.serve(fallback, now, {
      status: fallback ? "stale" : "unavailable",
      persistent: Boolean(fallback) && this.persistent && Boolean(this.key?.shared),
      error: describeError(error),
    });
  }

  private serve(
    entry: Entry | undefined,
    now: number,
    refresh: Pick<WorkspaceRefresh, "status" | "persistent" | "error">,
  ): WorkspaceOverlayState {
    this.state = {
      ...(entry && refresh.status !== "unavailable" ? { endpoints: entry.endpoints } : {}),
      refresh: {
        status: refresh.status,
        ...(this.workspace === undefined ? {} : { workspace: this.workspace }),
        persistent: refresh.persistent ?? false,
        ...(entry ? { refreshed_at: new Date(entry.writtenAt).toISOString() } : {}),
        attempted_at: new Date(now).toISOString(),
        ...(entry ? { age_seconds: Math.max(0, (now - entry.writtenAt) / 1000) } : {}),
        ...(refresh.error ? { error: refresh.error } : {}),
      },
    };
    return this.state;
  }
}

function describeError(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}
