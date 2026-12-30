import { createCatalogClient, workspaceOverlay } from "./local-client.js";
import {
  type BrowserCatalogSourceOptions,
  type ModelCatalogSourceInput,
  loadBrowserSource,
} from "./sources.js";
import type { ModelCatalogClient } from "./types.js";
import { type BrowserModelServingClientOption, connectBrowserModelServing } from "./workspace-connection.js";
import type { WorkspaceCacheOptions } from "./workspace-overlay.js";

/** Options for the browser `createModelCatalogClient`. */
interface BrowserModelCatalogClientOptions extends BrowserCatalogSourceOptions {
  /**
   * Workspace connection: a `{ host, headers }` connection or a sync or async function returning
   * one. SDK clients need the Node entry point.
   */
  modelServingClient?: BrowserModelServingClientOption;
  /** Workspace overlay refresh and cache settings. Defaults to process memory. */
  workspaceCache?: WorkspaceCacheOptions;
}

/**
 * Create a catalog client from any source: the published catalog by default, an `http(s)` catalog
 * URL (its `search-index.json` is read from the same directory), a `ws(s)` URL of the Python
 * catalog server (with an explicit browser-safe `options.webSocketTransport` adapter), or an
 * in-memory catalog with `options.searchIndex`. With `modelServingClient` every read serves the
 * workspace-effective catalog, whatever the source.
 */
export async function createModelCatalogClient(
  source?: ModelCatalogSourceInput,
  options: BrowserModelCatalogClientOptions = {},
): Promise<ModelCatalogClient> {
  // Validate the optional workspace connection before any request.
  const connector = options.modelServingClient === undefined
    ? undefined
    : connectBrowserModelServing(options.modelServingClient, { fetch: options.fetch });
  const loaded = await loadBrowserSource(source, options);
  return createCatalogClient(loaded, workspaceOverlay(connector, options.workspaceCache));
}

export type { BrowserModelCatalogClientOptions as ModelCatalogClientOptions };
export type { ModelCatalogSourceInput } from "./sources.js";
export type {
  BrowserWebSocketCatalogPayload,
  BrowserWebSocketCatalogTransport,
} from "./sources.js";
export type { ModelCatalogClient, ModelCatalogSource, ModelCatalogSourceKind } from "./types.js";
export type {
  Availability,
  AveragePrice,
  Benchmark,
  Capabilities,
  CatalogFilters,
  CatalogModel,
  CatalogModelRecord,
  CatalogSearchIndexDocument,
  CatalogSearchIndexPayload,
  CatalogSearchQualityScores,
  EffectiveEndpoint,
  EffectiveModelCatalog,
  EvidenceSourceStatus,
  FieldOrigin,
  IdentityCandidate,
  Latency,
  Limits,
  MatchedPublicIdentity,
  Modalities,
  ModelCatalog,
  ModelEvidence,
  Tier,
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
  WorkspaceEndpointCapabilities,
  WorkspaceEndpointSource,
  WorkspaceModelProfile,
  WorkspaceRefresh,
  WorkspaceRefreshStatus,
} from "./_generated/schemas.js";
export type {
  CatalogIdentityMatch,
  EnrichedLiveModel,
} from "./catalog-index.js";
export type { ModelIdentity, ModelIdentityKind } from "./identity.js";
export type { CatalogSearchMatch } from "./search.js";
export type { CachedWorkspaceOverlay, WorkspaceCacheOptions } from "./workspace-overlay.js";
export type { WorkspaceCacheStore, WorkspaceCatalogCache } from "./workspace-cache.js";
export type {
  BrowserModelServingClientOption,
  ModelServingConnection,
  ModelServingConnectionGenerator,
} from "./workspace-connection.js";
export { EFFECTIVE_CATALOG_CONTRACT_VERSION } from "./effective.js";
export { buildSelectionFeed } from "./selection.js";
export { effectiveRoute, endpointRoute, recordRoute } from "./routes.js";
export type { InvocationRoute, InvocationRouteOptions, InvocationVia } from "./routes.js";
export {
  CatalogIdentityIndex,
  ModelCatalogIndex,
  catalogRecords,
  createModelCatalogIndex,
  enrichLiveModels,
} from "./catalog-index.js";
export {
  PUBLISHED_CATALOG_DATABASE_URL,
  PUBLISHED_CATALOG_INDEX_URL,
  PUBLISHED_CATALOG_ROOT_URL,
  PUBLISHED_CATALOG_SCHEMA_URL,
  PUBLISHED_CATALOG_SCHEMA_VERSION,
  PUBLISHED_CATALOG_SEARCH_INDEX_URL,
  PUBLISHED_CATALOG_SELECTION_URL,
  PUBLISHED_CATALOG_URL,
} from "./_generated/published.js";
export {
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
  EffectiveModelCatalogSchema,
  ModelCatalogSchema,
  TierSchema,
  TierDefinitionSchema,
  TierMembershipSchema,
  SelectionFeedSchema,
  WorkspaceRefreshSchema,
  parseCatalogModelRecord,
  parseCatalogSearchIndex,
  parseEffectiveModelCatalog,
  parseModelCatalog,
  parseSelectionFeed,
} from "./validation.js";
