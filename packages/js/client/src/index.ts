import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { CatalogSearchIndexPayload } from "./_generated/schemas.js";
import { type LoadedCatalog, createCatalogClient, workspaceOverlay } from "./local-client.js";
import {
  type CatalogSourceOptions,
  type ModelCatalogSourceInput,
  isHttpUrl,
  isWebSocketUrl,
  loadBrowserSource,
  loadMemory,
  loadPublished,
} from "./sources.js";
import type { ModelCatalogClient } from "./types.js";
import { parseCatalogSearchIndex, parseModelCatalog } from "./validation.js";
import { type ModelServingClientOption, connectModelServing } from "./workspace-client.js";
import { createPersistentWorkspaceCatalogCache } from "./workspace-file-cache.js";
import type { CachedWorkspaceOverlay, WorkspaceCacheOptions } from "./workspace-overlay.js";

/** Options for the Node `createModelCatalogClient`, which also accepts SDK clients. */
export interface ModelCatalogClientOptions extends CatalogSourceOptions {
  /**
   * Workspace connection: a `@databricks/sdk-experimental` `WorkspaceClient`, a
   * `@databricks/sdk-modelserving` `ModelServingClient`, a `{ host, headers }` connection, or a sync
   * or async function returning one. Validated before any request.
   */
  modelServingClient?: ModelServingClientOption;
  /** Workspace overlay refresh and cache settings. */
  workspaceCache?: NodeWorkspaceCacheOptions;
}

/**
 * Node workspace cache settings. By default principal-scoped overlays persist to a `keyv-file`
 * store under the user cache directory; `persistent: false` keeps them in process memory.
 */
export interface NodeWorkspaceCacheOptions extends WorkspaceCacheOptions {
  /** Cache file for the default persistent store. */
  filename?: string;
}

/**
 * Create a catalog client from any source: the published catalog by default (or the files named by
 * `DBX_MODEL_CATALOG_PATH`), an `http(s)` catalog URL, a `ws(s)` URL of the Python catalog server
 * (needs the optional `pynect` and `@chanx-js/client` peers), a catalog file path or `file:` URL
 * (`search-index.json` beside it), or an in-memory catalog with `options.searchIndex`. With
 * `modelServingClient` every read serves the workspace-effective catalog, whatever the source.
 */
export async function createModelCatalogClient(
  source?: ModelCatalogSourceInput,
  options: ModelCatalogClientOptions = {},
): Promise<ModelCatalogClient> {
  // Validate the optional workspace connection before any request.
  const connector = options.modelServingClient === undefined
    ? undefined
    : connectModelServing(options.modelServingClient, { fetch: options.fetch });
  const loaded = await loadSource(source, options);
  return createCatalogClient(loaded, workspaceOverlay(connector, nodeWorkspaceCache(options.workspaceCache)));
}

function loadSource(source: ModelCatalogSourceInput | undefined, options: CatalogSourceOptions): Promise<LoadedCatalog> {
  if (source === undefined) {
    const configured = process.env.DBX_MODEL_CATALOG_PATH?.trim();
    return configured ? loadFiles(configured, options.searchIndex) : loadPublished(options);
  }
  if (typeof source !== "string" && !(source instanceof URL)) return Promise.resolve(loadMemory(source, options));
  const location = source.toString();
  if (isWebSocketUrl(location)) return loadNodeWebSocket(location);
  if (isHttpUrl(location)) return loadBrowserSource(location, options);
  return loadFiles(location.startsWith("file:") ? fileURLToPath(location) : location, options.searchIndex);
}

async function loadNodeWebSocket(url: string): Promise<LoadedCatalog> {
  let transport: typeof import("./pynect.js");
  try {
    transport = await import("./pynect.js");
  } catch (cause) {
    throw new Error(
      "WebSocket catalog sources need the optional peers pynect 1.2 or later and @chanx-js/client 201; "
        + "install them with `bun add pynect @chanx-js/client`",
      { cause },
    );
  }
  return { ...(await transport.downloadWebSocketCatalog(url)), source: { kind: "websocket", location: url } };
}

async function loadFiles(
  catalogPath: string,
  searchIndex: CatalogSearchIndexPayload | string | undefined,
): Promise<LoadedCatalog> {
  const location = resolve(catalogPath);
  const indexPath = typeof searchIndex === "string" ? resolve(searchIndex) : resolve(dirname(location), "search-index.json");
  const [catalog, index] = await Promise.all([
    readFile(location, "utf8").then(value => parseModelCatalog(JSON.parse(value))),
    typeof searchIndex === "object"
      ? searchIndex
      : readFile(indexPath, "utf8").then(value => parseCatalogSearchIndex(JSON.parse(value))),
  ]);
  return { catalog, searchIndex: index, source: { kind: "file", location } };
}

function nodeWorkspaceCache(options: NodeWorkspaceCacheOptions = {}): WorkspaceCacheOptions {
  const { filename, ...cache } = options;
  if (cache.cache !== undefined || cache.store !== undefined || cache.persistent === false) return cache;
  return {
    ...cache,
    persistent: true,
    cache: createPersistentWorkspaceCatalogCache<CachedWorkspaceOverlay>({
      ...(cache.refreshAfterMs === undefined ? {} : { refreshAfterMs: cache.refreshAfterMs }),
      ...(cache.staleOnErrorMs === undefined ? {} : { staleOnErrorMs: cache.staleOnErrorMs }),
      ...(cache.now === undefined ? {} : { now: cache.now }),
      ...(filename === undefined ? {} : { filename }),
    }),
  };
}

export { createPersistentWorkspaceCatalogCache } from "./workspace-file-cache.js";
export type {
  ModelServingClientOption,
  ModelServingSdkClientLike,
  WorkspaceClientLike,
  WorkspaceClientRequest,
} from "./workspace-client.js";
export type {
  Availability,
  AveragePrice,
  Benchmark,
  BrowserModelServingClientOption,
  BrowserWebSocketCatalogPayload,
  BrowserWebSocketCatalogTransport,
  CachedWorkspaceOverlay,
  Capabilities,
  CatalogFilters,
  CatalogIdentityMatch,
  CatalogModel,
  CatalogModelRecord,
  CatalogSearchIndexDocument,
  CatalogSearchIndexPayload,
  CatalogSearchMatch,
  CatalogSearchQualityScores,
  EffectiveEndpoint,
  EffectiveModelCatalog,
  EvidenceSourceStatus,
  EnrichedLiveModel,
  FieldOrigin,
  IdentityCandidate,
  Latency,
  Limits,
  MatchedPublicIdentity,
  Modalities,
  ModelCatalog,
  ModelEvidence,
  Tier,
  ModelCatalogClient,
  ModelCatalogSource,
  ModelCatalogSourceInput,
  ModelCatalogSourceKind,
  ModelIdentity,
  ModelIdentityKind,
  ModelServingConnection,
  ModelServingConnectionGenerator,
  Notice,
  Price,
  Rankings,
  RateLimits,
  Reasoning,
  Retirement,
  SelectionFeed,
  SelectionMetadata,
  SelectionModel,
  SourceLink,
  Status,
  Type,
  TierDefinition,
  TierMembership,
  TierThreshold,
  WorkspaceCacheOptions,
  WorkspaceCacheStore,
  WorkspaceCatalogCache,
  WorkspaceEndpointCapabilities,
  WorkspaceEndpointSource,
  WorkspaceModelProfile,
  WorkspaceRefresh,
  WorkspaceRefreshStatus,
  InvocationRoute,
  InvocationRouteOptions,
  InvocationVia,
} from "./browser.js";
export {
  CatalogIdentityIndex,
  ModelCatalogIndex,
  CatalogAveragePriceSchema,
  CatalogCapabilitiesSchema,
  CatalogLatencySchema,
  CatalogModelRecordSchema,
  CatalogModelSchema,
  CatalogPreferenceRankingSchema,
  CatalogPriceSchema,
  CatalogRankingSchema,
  CatalogRateLimitsSchema,
  CatalogScoreRankingSchema,
  CatalogSearchIndexSchema,
  CatalogStatusSchema,
  EFFECTIVE_CATALOG_CONTRACT_VERSION,
  EffectiveModelCatalogSchema,
  ModelCatalogSchema,
  TierSchema,
  TierDefinitionSchema,
  TierMembershipSchema,
  SelectionFeedSchema,
  PUBLISHED_CATALOG_DATABASE_URL,
  PUBLISHED_CATALOG_INDEX_URL,
  PUBLISHED_CATALOG_ROOT_URL,
  PUBLISHED_CATALOG_SCHEMA_URL,
  PUBLISHED_CATALOG_SCHEMA_VERSION,
  PUBLISHED_CATALOG_SEARCH_INDEX_URL,
  PUBLISHED_CATALOG_SELECTION_URL,
  PUBLISHED_CATALOG_URL,
  WorkspaceRefreshSchema,
  catalogRecords,
  buildSelectionFeed,
  createModelCatalogIndex,
  effectiveRoute,
  endpointRoute,
  recordRoute,
  enrichLiveModels,
  parseCatalogModelRecord,
  parseCatalogSearchIndex,
  parseEffectiveModelCatalog,
  parseModelCatalog,
  parseSelectionFeed,
} from "./browser.js";
