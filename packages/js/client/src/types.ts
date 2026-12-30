import type {
  CatalogFilters,
  CatalogModelRecord,
  CatalogSearchIndexPayload,
  EffectiveModelCatalog,
  ModelCatalog,
  SelectionFeed,
  WorkspaceRefresh,
} from "./_generated/schemas.js";
import type { CatalogIdentityMatch } from "./catalog-index.js";
import type { InvocationRoute, InvocationRouteOptions } from "./routes.js";
import type { CatalogSearchMatch } from "./search.js";

/** Where a client's public catalog came from. */
export type ModelCatalogSourceKind = "published" | "url" | "websocket" | "file" | "memory";

export interface ModelCatalogSource {
  readonly kind: ModelCatalogSourceKind;
  /** Catalog URL, WebSocket server URL, or resolved file path; absent for an in-memory catalog. */
  readonly location?: string;
}

/**
 * Catalog client over the effective catalog: the public records plus, when a workspace connection
 * is configured, the caller's accessible Serving Endpoints. `catalog`, `searchIndex`, `list`, `get`,
 * `resolve`, `search`, `selection`, and `stream` all read the effective records. Without a workspace connection
 * the status is `disabled` and no workspace request is ever made.
 */
export interface ModelCatalogClient extends AsyncDisposable {
  /** Where the public catalog was loaded from. */
  readonly source: ModelCatalogSource;
  catalog(): Promise<ModelCatalog>;
  searchIndex(): Promise<CatalogSearchIndexPayload>;
  list(filters?: CatalogFilters): Promise<CatalogModelRecord[]>;
  /** Active candidates and tier evidence; defaults to all matching records without a limit. */
  selection(filters?: CatalogFilters): Promise<SelectionFeed>;
  get(identity: string): Promise<CatalogModelRecord | undefined>;
  resolve(identity: string): Promise<CatalogIdentityMatch | undefined>;
  search(query: string, limit?: number | null): Promise<CatalogSearchMatch[]>;
  stream(filters?: CatalogFilters): AsyncGenerator<CatalogModelRecord>;
  /** Merged records with workspace refresh state, endpoint access, and field provenance. */
  effectiveCatalog(): Promise<EffectiveModelCatalog>;
  /** Workspace refresh state of the served effective catalog. */
  workspaceStatus(): Promise<WorkspaceRefresh>;
  /** True when the connected workspace listed `id` as an invocable endpoint. */
  isAccessible(id: string): Promise<boolean>;
  /**
   * Where to send a request for the model `identity` resolves to: the workspace's endpoints for it
   * (Unity Gateway model services first) when a workspace inventory applies, else published
   * availability (Unity Gateway `service_name` first, then `endpoint_name`).
   */
  invocationRoute(identity: string, options?: InvocationRouteOptions): Promise<InvocationRoute | undefined>;
  /** Refresh this workspace and principal's overlay now; failures are reported, not thrown. */
  refreshWorkspace(): Promise<WorkspaceRefresh>;
  /** Drop this workspace and principal's cached overlay, or every cached overlay with `all`. */
  evictWorkspace(options?: { all?: boolean }): Promise<void>;
  /** Wait for in-flight and background workspace refreshes. */
  close(): Promise<void>;
}
