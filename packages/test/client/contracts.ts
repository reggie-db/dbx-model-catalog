/**
 * TypeScript faces of the cross-language catalog contracts exercised by the polyglot tests.
 *
 * Each namespace has the same camelCase shape as its Python module (`./python/*.py` or a
 * `dbx_model_catalog` module, whose snake_case names the polyglot bridge maps to camelCase).
 * Inputs and outputs are plain JSON so one test body can run against both implementations.
 * Where the public names already match, the namespace re-exports the public function.
 */
import {
  type CatalogFilters,
  type CatalogSearchIndexPayload,
  type ModelCatalog,
  type ModelCatalogClient,
  type WorkspaceRefresh,
  createModelCatalogClient,
} from "../../js/client/src/index.js";
import { createModelCatalogIndex } from "../../js/client/src/catalog-index.js";
import { buildEffectiveCatalog, buildEffectiveSearchIndex } from "../../js/client/src/effective.js";
import { filterCatalogRecords } from "../../js/client/src/filter.js";
import { modelProviderFamily, normalizeModelIdentity } from "../../js/client/src/identity.js";
import { catalogSearchDocument } from "../../js/client/src/search.js";
import { endpointIdentityCandidates, normalizeServingEndpoints } from "../../js/client/src/serving-endpoints.js";
import { parseCatalogSearchIndex, parseModelCatalog } from "../../js/client/src/validation.js";
import { createMemoryWorkspaceCacheStore } from "../../js/client/src/workspace-cache.js";
import type { InvocationRoute } from "../../js/client/src/routes.js";
import {
  type WorkspaceHeaders,
  formatWorkspaceIdentity,
  principalIdentity,
  resolveWorkspaceIdentity,
} from "../../js/client/src/workspace-identity.js";

/** Queries a fixture case runs: search (limit 5), filters, and resolve. */
export interface QuerySpec {
  readonly search: readonly string[];
  readonly filters: readonly CatalogFilters[];
  readonly resolve: readonly string[];
  /** Identities, with an optional Unity Gateway API type, whose invocation routes to report. */
  readonly routes?: readonly { readonly identity: string; readonly api_type?: string }[];
}

/** Record ids each query returned, the sorted accessible ids, and the client's refresh status. */
export interface QueryResults {
  readonly search: Record<string, string[]>;
  readonly filters: { filters: CatalogFilters; ids: string[] }[];
  readonly resolve: Record<string, string | null>;
  readonly accessible: string[];
  readonly routes: { identity: string; api_type?: string; route: InvocationRoute | null }[];
  readonly status: WorkspaceRefresh["status"];
}

export const identity = { normalizeModelIdentity, modelProviderFamily };

export const workspace = {
  /** The `id:<workspace id>` or `host:<host[/path]>` cache identity. */
  workspaceIdentity: (host: string, headers?: WorkspaceHeaders | null): string =>
    formatWorkspaceIdentity(resolveWorkspaceIdentity(host, headers ?? undefined)),
  principalIdentity: (user: unknown): string | null => principalIdentity(user) ?? null,
};

export const servingEndpoints = { normalizeServingEndpoints, endpointIdentityCandidates };

const WORKSPACE_HOST = "https://adb-1234567890123456.7.azuredatabricks.net";

function endpoints(listing: unknown) {
  return listing == null ? [] : normalizeServingEndpoints(listing);
}

function effective(publicCatalog: unknown, listing: unknown, refresh?: WorkspaceRefresh | null) {
  return buildEffectiveCatalog(parseModelCatalog(publicCatalog), endpoints(listing), refresh ?? undefined);
}

export const overlay = {
  normalizeServingEndpoints,
  buildEffectiveCatalog: effective,
  buildEffectiveSearchIndex: (
    publicCatalog: unknown,
    publicIndex: unknown,
    listing: unknown,
    refresh?: WorkspaceRefresh | null,
  ): CatalogSearchIndexPayload =>
    buildEffectiveSearchIndex(effective(publicCatalog, listing, refresh), parseCatalogSearchIndex(publicIndex)),
  /** The public search index rebuilt from the catalog (quality scores are Python-owned and reused). */
  publicSearchIndex(publicCatalog: unknown, publicIndex: unknown): CatalogSearchIndexPayload {
    const catalog = parseModelCatalog(publicCatalog);
    const index = parseCatalogSearchIndex(publicIndex);
    const documents = Object.entries(catalog.models).map(([id, model]) =>
      catalogSearchDocument({ ...model, id }, index.documents.find(document => document.id === id)!));
    return { ...index, documents };
  },
  /**
   * Run `spec` through a catalog client enriched from `listing` (a failed listing when `null`),
   * or a public-only client when `refresh.status` is `disabled`.
   */
  async workspaceQueries(
    publicCatalog: unknown,
    publicIndex: unknown,
    listing: unknown,
    refresh: WorkspaceRefresh,
    spec: QuerySpec,
  ): Promise<QueryResults> {
    const catalog = parseModelCatalog(publicCatalog);
    const index = parseCatalogSearchIndex(publicIndex);
    const fetcher = Object.assign(
      async (input: Parameters<typeof fetch>[0]) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith("/Me")) return Response.json({ id: "42", userName: "someone@example.com" });
        return listing == null ? new Response("forbidden", { status: 403 }) : Response.json(listing);
      },
      { preconnect: fetch.preconnect },
    ) as typeof fetch;
    const client = refresh.status === "disabled"
      ? await createModelCatalogClient(catalog, { searchIndex: index })
      : await createModelCatalogClient(catalog, {
        searchIndex: index,
        modelServingClient: { host: WORKSPACE_HOST, headers: { Authorization: "Bearer example-token" } },
        fetch: fetcher,
        workspaceCache: { store: createMemoryWorkspaceCacheStore() },
      });
    try {
      const accessible: string[] = [];
      for (const record of await client.list({ limit: null })) {
        if (await client.isAccessible(record.id)) accessible.push(record.id);
      }
      const search: Record<string, string[]> = {};
      for (const query of spec.search) search[query] = (await client.search(query, 5)).map(match => match.record.id);
      const resolve: Record<string, string | null> = {};
      for (const value of spec.resolve) resolve[value] = (await client.resolve(value))?.record.id ?? null;
      const filters = [];
      for (const filter of spec.filters) {
        filters.push({ filters: filter, ids: (await client.list(filter)).map(record => record.id) });
      }
      const routes = [];
      for (const query of spec.routes ?? []) {
        const route = await client.invocationRoute(query.identity, query.api_type === undefined ? {} : { apiType: query.api_type });
        routes.push({ ...query, route: route ?? null });
      }
      return { search, filters, resolve, accessible: accessible.sort(), routes, status: (await client.workspaceStatus()).status };
    } finally {
      await client.close();
    }
  },
};

function index(catalog: unknown, searchIndex: unknown) {
  return createModelCatalogIndex(parseModelCatalog(catalog), parseCatalogSearchIndex(searchIndex));
}

export const catalogQueries = {
  /** Records each filter set returns, in order. */
  filter: (catalog: unknown, searchIndex: unknown, filters: readonly CatalogFilters[]) => {
    const { records, searchIndex: parsed } = index(catalog, searchIndex);
    return filters.map(filter => filterCatalogRecords(records, parsed, filter));
  },
  /** Ranked `{ id, score, relevance }` matches per query. */
  search: (catalog: unknown, searchIndex: unknown, queries: readonly string[], limit: number | null) => {
    const catalogIndex = index(catalog, searchIndex);
    return Object.fromEntries(queries.map(query => [
      query,
      catalogIndex.search(query, limit).map(match => ({
        id: match.record.id,
        score: match.score,
        relevance: match.relevance,
      })),
    ]));
  },
  /** The matched record id and identity kind per identity, or `null`. */
  resolve: (catalog: unknown, searchIndex: unknown, identities: readonly string[]) => {
    const catalogIndex = index(catalog, searchIndex);
    return Object.fromEntries(identities.map(value => {
      const match = catalogIndex.resolve(value);
      return [value, match ? { id: match.record.id, kind: match.identity.kind } : null];
    }));
  },
};


/** What a client built from one source reports: its source and each query's record ids. */
export interface SourceResults {
  readonly source: { kind: string; location?: string };
  readonly lists: string[][];
  readonly resolve: Record<string, string | null>;
}

async function describeClient(client: ModelCatalogClient, spec: Omit<QuerySpec, "search">): Promise<SourceResults> {
  try {
    const lists: string[][] = [];
    for (const filter of spec.filters) lists.push((await client.list(filter)).map(record => record.id));
    const resolve: Record<string, string | null> = {};
    for (const value of spec.resolve) resolve[value] = (await client.resolve(value))?.record.id ?? null;
    return { source: { ...client.source }, lists, resolve };
  } finally {
    await client.close();
  }
}

/** `createModelCatalogClient` over the sources both languages accept. */
export const clientSources = {
  fromPath: async (path: string, spec: Omit<QuerySpec, "search">) =>
    describeClient(await createModelCatalogClient(path), spec),
  fromCatalog: async (catalog: ModelCatalog, searchIndex: CatalogSearchIndexPayload, spec: Omit<QuerySpec, "search">) =>
    describeClient(await createModelCatalogClient(catalog, { searchIndex }), spec),
};

/** One live workspace endpoint as both languages summarize it. */
export interface LiveEndpoint {
  readonly name: string;
  readonly kind: string;
  readonly match: string | null;
  readonly function_calling: boolean | null;
  readonly tools: boolean | null;
}

/** Live workspace inventory summary: refresh state and every effective endpoint, sorted by name. */
export interface LiveInventory {
  readonly status: WorkspaceRefresh["status"];
  readonly error: string | null;
  readonly endpoints: LiveEndpoint[];
  readonly routes: Record<string, InvocationRoute | null>;
}

export const liveWorkspace = {
  /** Enrich `publicCatalog` from a real workspace through a `{ host, headers }` connection. */
  async inventory(
    publicCatalog: unknown,
    publicIndex: unknown,
    connection: { host: string; headers: Record<string, string> },
    identities: readonly string[] = [],
  ): Promise<LiveInventory> {
    const client = await createModelCatalogClient(parseModelCatalog(publicCatalog), {
      searchIndex: parseCatalogSearchIndex(publicIndex),
      modelServingClient: connection,
      workspaceCache: { store: createMemoryWorkspaceCacheStore() },
    });
    try {
      const effective = await client.effectiveCatalog();
      const endpoints = Object.values(effective.endpoints)
        .map(endpoint => ({
          name: endpoint.name,
          kind: endpoint.kind,
          match: endpoint.match?.id ?? null,
          function_calling: endpoint.capabilities.function_calling ?? null,
          tools: effective.catalog.models[endpoint.name]?.capabilities.tools ?? null,
        }))
        .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
      const routes: Record<string, InvocationRoute | null> = {};
      for (const identity of identities) routes[identity] = (await client.invocationRoute(identity)) ?? null;
      return { status: effective.workspace.status, error: effective.workspace.error ?? null, endpoints, routes };
    } finally {
      await client.close();
    }
  },
};
