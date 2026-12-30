import type {
  CatalogModel,
  CatalogSearchIndexDocument,
  CatalogSearchIndexPayload,
  EffectiveEndpoint,
  EffectiveModelCatalog,
  FieldOrigin,
  MatchedPublicIdentity,
  ModelCatalog,
  WorkspaceRefresh,
} from "./_generated/schemas.js";
import { WORKSPACE_OVERLAY_RULES } from "./_generated/workspace-rules.js";
import { CatalogIdentityIndex, catalogRecords } from "./catalog-index.js";
import { catalogSearchDocument, catalogSearchQuality, type CatalogSearchQuality } from "./search.js";
import { compareCodePoints, type WorkspaceEndpoint } from "./serving-endpoints.js";
import { CatalogModelSchema } from "./validation.js";

/** Version of the effective-catalog contract; part of every workspace cache key. */
export const EFFECTIVE_CATALOG_CONTRACT_VERSION: number = WORKSPACE_OVERLAY_RULES.contract_version;

const RULES = WORKSPACE_OVERLAY_RULES;
type Json = Record<string, unknown>;

/**
 * Merge normalized endpoints over `publicCatalog` with live-over-public precedence, following
 * the Python reference (`build_effective_catalog`) and the shared `WORKSPACE_OVERLAY_RULES`:
 *
 * - A repeated endpoint name keeps its first entry.
 * - The documentation wins for gateway-only models: a serving endpoint named like its matched
 *   record's documented name is dropped when the record publishes that name as no cloud's
 *   `endpoint_name` and documents an active deployment reachable only through Unity Gateway (a
 *   `service_name` without an `endpoint_name`). The model service is the invocable entry.
 * - An endpoint matches the first identity candidate the public index resolves exactly
 *   (case-insensitive) or by normalized identity; never fuzzy.
 * - Endpoints for the same model are peers: those matching the same public record, or, when
 *   unmatched, sharing an identity value. Each overlay field takes the first value in
 *   `endpoint_kind_precedence` order (a Unity Gateway model service, then a serving endpoint, by
 *   name within a kind). Peers of the same kind are separate deployments and never fill each
 *   other's fields.
 * - Each merged overlay field replaces the public value (origin `workspace`) and drops
 *   `sources[target]`; omitted fields keep the public value and sources (origin `public`).
 *   Unmatched endpoints start from schema-required placeholders (origin `placeholder`).
 * - An unmatched endpoint whose task maps to no type gets no record or search document: it is
 *   listed in `endpoints` only, with no field origins, because any type would be invented.
 * - The record id is the endpoint name. Public order is kept, an endpoint named like a public id
 *   replaces it in place, and other endpoint records follow sorted by name.
 * - A matched serving endpoint links `model_service` to the listed model service matched to the
 *   same public record: one named like the record (its id or an alias) first, then by name.
 *   Linking never uses names alone.
 * - Endpoint identities other than the name become aliases only when the public index does not
 *   resolve them and no public record or earlier endpoint already claims them.
 */
export function buildEffectiveCatalog(
  publicCatalog: ModelCatalog,
  endpoints: Iterable<WorkspaceEndpoint> = [],
  workspace: WorkspaceRefresh = { status: "disabled" },
): EffectiveModelCatalog {
  const index = new CatalogIdentityIndex(catalogRecords(publicCatalog));
  const unique = new Map<string, WorkspaceEndpoint>();
  for (const endpoint of endpoints) if (!unique.has(endpoint.name)) unique.set(endpoint.name, endpoint);
  for (const [name, endpoint] of [...unique]) if (gatewayOnly(endpoint, publicCatalog, index)) unique.delete(name);
  const claimed = new Set<string>([
    ...Object.entries(publicCatalog.models).flatMap(([id, model]) => [id, ...model.aliases]),
    ...unique.keys(),
  ].map(value => value.toLowerCase()));

  const matches = new Map([...unique].map(([name, endpoint]) => [name, matchEndpoint(endpoint, index)]));
  const chains = peerChains(unique, matches);
  const overlays: Record<string, EffectiveEndpoint> = {};
  const endpointModels = new Map<string, CatalogModel>();
  for (const name of [...unique.keys()].sort(compareCodePoints)) {
    const endpoint = unique.get(name)!;
    const match = matches.get(name);
    const peers = chains.get(name)!;
    if (!match && merged(peers, "type") == null) {
      overlays[name] = { ...structuredClone(endpoint), fields: {} };
      continue;
    }
    const matched = match ? publicCatalog.models[match.id] : undefined;
    const { data, fields } = overlay(endpoint, peers, matched);
    const extra: string[] = [];
    for (const candidate of endpoint.identities) {
      const key = candidate.value.toLowerCase();
      if (candidate.value !== name && !claimed.has(key) && !index.resolve(candidate.value)) {
        claimed.add(key);
        extra.push(candidate.value);
      }
    }
    data.aliases = [...(match?.id === name ? (data.aliases as string[]) : []), ...extra];
    endpointModels.set(name, CatalogModelSchema.parse(data));
    overlays[name] = { ...structuredClone(endpoint), ...(match ? { match } : {}), fields };
  }

  linkModelServices(overlays, publicCatalog);
  if (!endpointModels.size) {
    return { contract_version: EFFECTIVE_CATALOG_CONTRACT_VERSION, catalog: publicCatalog, workspace: refreshState(workspace), endpoints: overlays };
  }
  const models: Record<string, CatalogModel> = {};
  for (const [id, model] of Object.entries(publicCatalog.models)) models[id] = endpointModels.get(id) ?? model;
  for (const name of [...endpointModels.keys()].sort(compareCodePoints)) models[name] ??= endpointModels.get(name)!;
  return {
    contract_version: EFFECTIVE_CATALOG_CONTRACT_VERSION,
    catalog: { ...publicCatalog, models },
    workspace: refreshState(workspace),
    endpoints: overlays,
  };
}

/** True when the workspace listed `id` as an invocable endpoint. */
export function isEffectiveModelAccessible(effective: EffectiveModelCatalog, id: string): boolean {
  return Object.hasOwn(effective.endpoints, id);
}

/**
 * Search documents for every effective record. Text fields come from the effective record;
 * quality comes from the public search index: an unchanged public record reuses its own document,
 * an endpoint record inherits its matched public record's quality, and an unmatched endpoint uses
 * `runtime_search_quality`.
 */
export function buildEffectiveSearchIndex(
  effective: EffectiveModelCatalog,
  publicIndex: CatalogSearchIndexPayload,
): CatalogSearchIndexPayload {
  const publicDocuments = new Map(publicIndex.documents.map(document => [document.id, document]));
  const runtime = catalogSearchQuality(RULES.runtime_search_quality, publicIndex.weights);
  const documents: CatalogSearchIndexDocument[] = catalogRecords(effective.catalog).map(record => {
    const endpoint = effective.endpoints[record.id];
    const own = endpoint ? undefined : publicDocuments.get(record.id);
    if (own) return own;
    const source = endpoint?.match ? publicDocuments.get(endpoint.match.id) : undefined;
    const quality: CatalogSearchQuality = source ?? runtime;
    return catalogSearchDocument(record, quality);
  });
  return {
    schema_version: publicIndex.schema_version,
    catalog_schema_version: effective.catalog.schema_version,
    updated_at: effective.catalog.updated_at,
    weights: publicIndex.weights,
    documents,
  };
}

function refreshState(workspace: WorkspaceRefresh): WorkspaceRefresh {
  return { persistent: false, ...workspace };
}

function matchEndpoint(endpoint: WorkspaceEndpoint, index: CatalogIdentityIndex): MatchedPublicIdentity | undefined {
  let match: MatchedPublicIdentity | undefined;
  for (const candidate of endpoint.identities) {
    const resolved = index.resolve(candidate.value);
    if (resolved) {
      if (match && match.id !== resolved.record.id) return undefined;
      match ??= { id: resolved.record.id, kind: candidate.kind, value: candidate.value };
    }
  }
  return match;
}

/** Set `model_service` on each matched serving endpoint; see `buildEffectiveCatalog`. */
function linkModelServices(overlays: Record<string, EffectiveEndpoint>, publicCatalog: ModelCatalog): void {
  const services = new Map<string, EffectiveEndpoint[]>();
  for (const endpoint of Object.values(overlays)) {
    if (endpoint.kind !== "model_service" || !endpoint.match) continue;
    if (!services.has(endpoint.match.id)) services.set(endpoint.match.id, []);
    services.get(endpoint.match.id)!.push(endpoint);
  }
  for (const endpoint of Object.values(overlays)) {
    if (endpoint.kind !== "serving_endpoint" || !endpoint.match) continue;
    const candidates = services.get(endpoint.match.id);
    if (!candidates?.length) continue;
    const record = publicCatalog.models[endpoint.match.id]!;
    const names = new Set([endpoint.match.id, ...record.aliases].map(value => value.toLowerCase()));
    const rank = (item: EffectiveEndpoint) => (names.has(item.name.toLowerCase()) ? 0 : 1);
    const [service] = [...candidates].sort((left, right) => rank(left) - rank(right) || compareCodePoints(left.name, right.name));
    endpoint.model_service = { name: service!.name, ...(service!.api_types ? { api_types: [...service!.api_types] } : {}) };
  }
}

/** True for a serving endpoint the documentation makes unusable; see `buildEffectiveCatalog`. */
function gatewayOnly(endpoint: WorkspaceEndpoint, publicCatalog: ModelCatalog, index: CatalogIdentityIndex): boolean {
  if (endpoint.kind !== "serving_endpoint") return false;
  const match = matchEndpoint(endpoint, index);
  if (!match) return false;
  const record = publicCatalog.models[match.id]!;
  const name = endpoint.name.toLowerCase();
  if (![match.id, ...record.aliases].some(value => value.toLowerCase() === name)) return false;
  const deployments = Object.values(record.availability);
  if (deployments.some(item => item.endpoint_name?.toLowerCase() === name)) return false;
  return deployments.some(item => item.service_name && !item.endpoint_name && item.status !== "retired");
}

/**
 * Each endpoint's merge chain: peers of higher-precedence kinds, itself, then lower-precedence
 * kinds. Matched endpoints are peers when they match the same public record; unmatched endpoints
 * when they share any identity value (case-insensitive), transitively.
 */
function peerChains(
  unique: ReadonlyMap<string, WorkspaceEndpoint>,
  matches: ReadonlyMap<string, MatchedPublicIdentity | undefined>,
): Map<string, WorkspaceEndpoint[]> {
  const parent = new Map([...unique.keys()].map(name => [name, name]));
  const find = (name: string): string => {
    while (parent.get(name) !== name) {
      parent.set(name, parent.get(parent.get(name)!)!);
      name = parent.get(name)!;
    }
    return name;
  };
  const owners = new Map<string, string>();
  const names = [...unique.keys()].sort(compareCodePoints);
  for (const name of names) {
    const match = matches.get(name);
    const keys = match
      ? [`public:${match.id}`]
      : [name, ...unique.get(name)!.identities.map(item => item.value)].map(value => `identity:${value.toLowerCase()}`);
    for (const key of keys) {
      const owner = owners.get(key);
      if (owner !== undefined) parent.set(find(name), find(owner));
      else owners.set(key, name);
    }
  }
  const precedence = new Map<string, number>(RULES.endpoint_kind_precedence.map((kind, position) => [kind, position]));
  const rank = (endpoint: WorkspaceEndpoint) => precedence.get(endpoint.kind) ?? precedence.size;
  const members = new Map<string, WorkspaceEndpoint[]>();
  for (const name of names) {
    const root = find(name);
    if (!members.has(root)) members.set(root, []);
    members.get(root)!.push(unique.get(name)!);
  }
  const chains = new Map<string, WorkspaceEndpoint[]>();
  for (const [name, endpoint] of unique) {
    const others = members.get(find(name))!
      .filter(peer => peer.kind !== endpoint.kind)
      .sort((left, right) => rank(left) - rank(right) || compareCodePoints(left.name, right.name));
    chains.set(name, [
      ...others.filter(peer => rank(peer) < rank(endpoint)),
      endpoint,
      ...others.filter(peer => rank(peer) > rank(endpoint)),
    ]);
  }
  return chains;
}

/** First non-null value at `path` across peers in chain order. */
function merged(peers: readonly WorkspaceEndpoint[], path: string): unknown {
  for (const peer of peers) {
    const value = getPath(peer, path);
    if (value != null) return value;
  }
  return undefined;
}

function overlay(
  endpoint: WorkspaceEndpoint,
  peers: readonly WorkspaceEndpoint[],
  matched: CatalogModel | undefined,
): { data: Json; fields: Record<string, FieldOrigin> } {
  const fields: Record<string, FieldOrigin> = {};
  let data: Json;
  if (matched) {
    data = structuredClone(matched) as unknown as Json;
  } else {
    data = {
      name: endpoint.name,
      aliases: [],
      capabilities: {},
      tasks: [],
      use_cases: [],
      availability: {},
      price: {},
      average_price: {},
      sources: {},
      notices: [],
      rankings: [],
      benchmarks: [],
    };
    fields.name = "workspace";
    for (const [target, value] of Object.entries(RULES.placeholders)) {
      setPath(data, target, structuredClone(value));
      fields[target] = "placeholder";
    }
  }
  const sources = data.sources as Json;
  for (const rule of RULES.overlay_fields) {
    if ("unmatched_only" in rule && rule.unmatched_only && matched) continue;
    const value = merged(peers, rule.source);
    if (value != null) {
      setPath(data, rule.target, structuredClone(value));
      delete sources[rule.target];
      fields[rule.target] = "workspace";
    } else if (matched && getPath(data, rule.target) != null) {
      fields[rule.target] = "public";
    }
  }
  return {
    data,
    fields: Object.fromEntries(Object.entries(fields).sort(([left], [right]) => compareCodePoints(left, right))),
  };
}

function getPath(data: unknown, path: string): unknown {
  let node = data;
  for (const part of path.split(".")) {
    if (typeof node !== "object" || node === null || Array.isArray(node)) return undefined;
    node = (node as Json)[part];
  }
  return node;
}

function setPath(data: Json, path: string, value: unknown): void {
  const parts = path.split(".");
  const leaf = parts.pop()!;
  let node = data;
  for (const part of parts) node = (node[part] ??= {}) as Json;
  node[leaf] = value;
}
