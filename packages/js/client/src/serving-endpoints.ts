import type {
  EffectiveEndpoint,
  IdentityCandidate,
  ServingEndpoint,
  ServingEndpointsResponse,
  WorkspaceModelProfile,
} from "./_generated/schemas.js";
import { WORKSPACE_OVERLAY_RULES } from "./_generated/workspace-rules.js";
import { parseServingEndpoint, parseServingEndpointsResponse } from "./validation.js";

/** Catalog-owned normalized Serving Endpoints record; absent values stay absent (unknown). */
export type WorkspaceEndpoint = Omit<EffectiveEndpoint, "match" | "fields">;

const RULES = WORKSPACE_OVERLAY_RULES;
const MODEL_SERVICE_KINDS: ReadonlySet<string> = new Set(["served_entity", "foundation_model"]);

/**
 * Validate a raw `GET /api/2.0/serving-endpoints` listing and normalize every named endpoint,
 * sorted by name. Endpoints without a name are skipped; a repeated name keeps its first entry.
 */
export function normalizeServingEndpoints(response: ServingEndpointsResponse | unknown): WorkspaceEndpoint[] {
  const endpoints = new Map<string, WorkspaceEndpoint>();
  for (const endpoint of parseServingEndpointsResponse(response).endpoints ?? []) {
    const name = text(endpoint.name);
    if (name && !endpoints.has(name)) endpoints.set(name, normalizeEndpoint(endpoint));
  }
  return [...endpoints.keys()].sort(compareCodePoints).map(name => endpoints.get(name)!);
}

/** Normalize one raw endpoint through the shared `WORKSPACE_OVERLAY_RULES` table. */
export function normalizeServingEndpoint(endpoint: ServingEndpoint | unknown): WorkspaceEndpoint {
  return normalizeEndpoint(parseServingEndpoint(endpoint));
}

/** Exact identities in rule order, deduplicated by value; `system.ai.` entities are model services. */
export function endpointIdentityCandidates(endpoint: ServingEndpoint | unknown): IdentityCandidate[] {
  return identityCandidates(parseServingEndpoint(endpoint));
}

/** Lowercase slug matching published catalog family values. */
export function normalizeFamily(value: string): string | undefined {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || undefined;
}

function normalizeEndpoint(endpoint: ServingEndpoint): WorkspaceEndpoint {
  const entities = endpoint.config?.served_entities ?? [];
  const task = text(endpoint.task);
  const taskType = task === undefined ? undefined : (RULES.task_types as unknown as Record<string, TaskType>)[task];
  const family = firstText(endpoint, RULES.family_fields);
  const capabilities: Record<string, boolean> = {};
  for (const [name, path] of Object.entries(RULES.capability_fields)) {
    const value = values(endpoint, path).find(item => typeof item === "boolean");
    if (value !== undefined) capabilities[name] = value as boolean;
  }
  return compact({
    name: text(endpoint.name) ?? "",
    display_name: firstText(endpoint, RULES.display_name_fields) ?? tagDisplayName(endpoint),
    description: firstText(endpoint, RULES.description_fields),
    task,
    type: taskType?.type,
    modalities: taskType ? structuredClone(taskType.modalities) : undefined,
    state: text(endpoint.state?.ready),
    source: entities.some(entity => entity.foundation_model != null)
      ? "foundation"
      : entities.some(entity => entity.external_model != null) ? "external" : "custom",
    family: family === undefined ? undefined : normalizeFamily(family),
    capabilities,
    profile: profile(endpoint),
    identities: identityCandidates(endpoint),
  }) as WorkspaceEndpoint;
}

interface TaskType {
  readonly type: NonNullable<WorkspaceEndpoint["type"]>;
  readonly modalities: NonNullable<WorkspaceEndpoint["modalities"]>;
}

function identityCandidates(endpoint: ServingEndpoint): IdentityCandidate[] {
  const seen = new Set<string>();
  const candidates: IdentityCandidate[] = [];
  for (const rule of RULES.identity_fields) {
    const join = "join" in rule ? rule.join : undefined;
    for (const node of values(endpoint, rule.path)) {
      let value: string | undefined;
      if (join) {
        const parts = isObject(node) ? join.map(key => text(node[key])) : [undefined];
        value = parts.every(Boolean) ? parts.join("/") : undefined;
      } else {
        value = text(node);
      }
      if (!value || seen.has(value)) continue;
      seen.add(value);
      const service = MODEL_SERVICE_KINDS.has(rule.kind)
        && RULES.model_service_prefixes.some(prefix => value.startsWith(prefix));
      candidates.push({ kind: service ? "model_service" : rule.kind, value });
    }
  }
  return candidates;
}

function profile(endpoint: ServingEndpoint): WorkspaceModelProfile | undefined {
  for (const path of RULES.profile_fields) {
    for (const node of values(endpoint, path)) {
      if (!isObject(node)) continue;
      const scores: Record<string, number> = {};
      for (const key of RULES.profile_keys) {
        const value = node[key];
        if (typeof value === "number" && Number.isFinite(value)) scores[key] = value;
      }
      if (Object.keys(scores).length) return scores;
    }
  }
  return undefined;
}

function tagDisplayName(endpoint: ServingEndpoint): string | undefined {
  const keys: readonly string[] = RULES.display_name_tag_keys;
  for (const tag of endpoint.tags ?? []) {
    const value = keys.includes(tag.key) ? text(tag.value) : undefined;
    if (value) return value;
  }
  return undefined;
}

function firstText(node: unknown, paths: readonly (readonly string[])[]): string | undefined {
  for (const path of paths) {
    for (const value of values(node, path)) {
      const result = text(value);
      if (result) return result;
    }
  }
  return undefined;
}

/** Walk a rule path; `*` expands every array element in order. */
function values(node: unknown, path: readonly string[]): unknown[] {
  if (!path.length) return [node];
  const [head, ...rest] = path;
  if (head === "*") return Array.isArray(node) ? node.flatMap(item => values(item, rest)) : [];
  return isObject(node) && head! in node ? values(node[head!], rest) : [];
}

function text(value: unknown): string | undefined {
  return typeof value === "string" ? value.trim() || undefined : undefined;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function compact<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;
}

export function compareCodePoints(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
