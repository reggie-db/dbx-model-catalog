import { effectiveRoute, type InvocationRoute, type InvocationRouteOptions } from "./routes.js";
import type {
  CatalogFilters,
  CatalogModelRecord,
  CatalogSearchIndexPayload,
  EffectiveModelCatalog,
  ModelCatalog,
  SelectionFeed,
  WorkspaceRefresh,
} from "./_generated/schemas.js";
import type { ModelCatalogClient, ModelCatalogSource } from "./types.js";
import { ModelCatalogIndex } from "./catalog-index.js";
import { buildEffectiveCatalog, buildEffectiveSearchIndex, isEffectiveModelAccessible } from "./effective.js";
import type { ModelServingConnector } from "./workspace-connection.js";
import {
  type WorkspaceCacheOptions,
  type WorkspaceOverlayState,
  WorkspaceOverlaySession,
} from "./workspace-overlay.js";

interface CatalogView {
  readonly effective: EffectiveModelCatalog;
  readonly index: ModelCatalogIndex;
}

/** Overlay session for a normalized connector, or `undefined` for a public-only client. Internal. */
export function workspaceOverlay(
  connector: ModelServingConnector | undefined,
  cache?: WorkspaceCacheOptions,
): WorkspaceOverlaySession | undefined {
  return connector && new WorkspaceOverlaySession(connector, cache);
}

/** A loaded public catalog, its search index, and where they came from. */
export interface LoadedCatalog {
  readonly catalog: ModelCatalog;
  readonly searchIndex: CatalogSearchIndexPayload;
  readonly source: ModelCatalogSource;
}

/**
 * The effective catalog client over a loaded public catalog and an optional overlay session. Every
 * source builds this same client, so workspace enrichment works the same for each. Internal.
 */
export function createCatalogClient(
  { catalog, searchIndex, source }: LoadedCatalog,
  overlay: WorkspaceOverlaySession | undefined,
): ModelCatalogClient {
  const publicView = catalogView(buildEffectiveCatalog(catalog), searchIndex);
  let view = publicView;
  let state: WorkspaceOverlayState | undefined;

  const current = async (force = false): Promise<CatalogView> => {
    if (!overlay) return publicView;
    const next = await overlay.load({ force });
    if (next !== state) {
      state = next;
      view = catalogView(buildEffectiveCatalog(catalog, next.endpoints ?? [], next.refresh), searchIndex);
    }
    return view;
  };

  const close = async (): Promise<void> => {
    await overlay?.settle();
  };

  return {
    source,

    async catalog(): Promise<ModelCatalog> {
      return (await current()).effective.catalog;
    },

    async searchIndex(): Promise<CatalogSearchIndexPayload> {
      return (await current()).index.searchIndex;
    },

    async list(filters: CatalogFilters = {}): Promise<CatalogModelRecord[]> {
      return (await current()).index.list(filters);
    },

    async selection(filters: CatalogFilters = {}): Promise<SelectionFeed> {
      const { effective, index } = await current();
      const accessible = effective.workspace.status === "disabled" ? undefined : new Map(
        Object.entries(effective.endpoints)
          .filter(([, endpoint]) => endpoint.state !== "NOT_READY")
          .map(([id, endpoint]) => [id, endpoint.match?.id ?? null]),
      );
      return index.selection(filters, accessible, effective.workspace.refreshed_at ?? effective.catalog.updated_at, catalog);
    },

    async get(identity: string): Promise<CatalogModelRecord | undefined> {
      return (await current()).index.resolve(identity)?.record;
    },

    async resolve(identity: string) {
      return (await current()).index.resolve(identity);
    },

    async search(query: string, limit: number | null = 50) {
      return (await current()).index.search(query, limit);
    },

    async *stream(filters: CatalogFilters = {}): AsyncGenerator<CatalogModelRecord> {
      for (const record of (await current()).index.list(filters)) yield record;
    },

    async effectiveCatalog(): Promise<EffectiveModelCatalog> {
      return (await current()).effective;
    },

    async workspaceStatus(): Promise<WorkspaceRefresh> {
      return (await current()).effective.workspace;
    },

    async isAccessible(id: string): Promise<boolean> {
      return isEffectiveModelAccessible((await current()).effective, id);
    },

    async invocationRoute(identity: string, options: InvocationRouteOptions = {}): Promise<InvocationRoute | undefined> {
      const view = await current();
      const match = view.index.resolve(identity);
      return match ? effectiveRoute(view.effective, match.record.id, options) : undefined;
    },

    async refreshWorkspace(): Promise<WorkspaceRefresh> {
      return (await current(true)).effective.workspace;
    },

    async evictWorkspace(evict: { all?: boolean } = {}): Promise<void> {
      await overlay?.evict(evict);
    },

    close,

    [Symbol.asyncDispose]: close,
  };
}

function catalogView(effective: EffectiveModelCatalog, publicIndex: CatalogSearchIndexPayload): CatalogView {
  const searchIndex = Object.keys(effective.endpoints).length
    ? buildEffectiveSearchIndex(effective, publicIndex)
    : publicIndex;
  return { effective, index: new ModelCatalogIndex(effective.catalog, searchIndex) };
}
