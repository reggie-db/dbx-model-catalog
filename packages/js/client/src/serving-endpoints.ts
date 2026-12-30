import type {
  EffectiveEndpoint,
  IdentityCandidate,
  ModelService,
  ServingEndpoint,
  ServingEndpointsResponse,
  WorkspaceModelProfile,
} from "./_generated/schemas.js";
import { WORKSPACE_OVERLAY_RULES } from "./_generated/workspace-rules.js";
import { parseModelService, parseServingEndpoint, parseServingEndpointsResponse } from "./validation.js";

/** Catalog-owned normalized Serving Endpoints record; absent values stay absent (unknown). */
export type WorkspaceEndpoint = Omit<EffectiveEndpoint, "match" | "fields" | "model_service">;

const RULES = WORKSPACE_OVERLAY_RULES;
const MODEL_SERVICE_KINDS: ReadonlySet<string> = new Set(["served_entity", "foundation_model"]);

/**
 * Validate a raw workspace inventory (a `GET /api/2.0/serving-endpoints` body plus `model_services`
 * from `GET /api/2.1/unity-catalog/model-services`) and normalize every named endpoint and model
 * service, sorted by name. Entries without a name are skipped; a repeated name keeps its first
 * entry, serving endpoints before model services.
 */
export function normalizeServingEndpoints(response: ServingEndpointsResponse | unknown): WorkspaceEndpoint[] {
  const parsed = parseServingEndpointsResponse(response);
  const endpoints = new Map<string, WorkspaceEndpoint>();
  for (const endpoint of parsed.endpoints ?? []) {
    const name = text(endpoint.name);
    if (name && !endpoints.has(name)) endpoints.set(name, normalizeEndpoint(endpoint));
  }
  for (const service of parsed.model_services ?? []) {
    const name = modelServiceName(service.name);
    if (name && !endpoints.has(name)) endpoints.set(name, normalizeService(service));
  }
  return [...endpoints.keys()].sort(compareCodePoints).map(name => endpoints.get(name)!);
}

/** Validate a raw `GET /api/2.1/unity-catalog/model-services` listing and normalize every named service. */
export function normalizeModelServices(response: { model_services?: readonly unknown[] } | unknown): WorkspaceEndpoint[] {
  const services = isObject(response) && Array.isArray(response.model_services) ? response.model_services : [];
  return normalizeServingEndpoints({ model_services: services });
}

/** Normalize one raw Unity Gateway model service through the shared `WORKSPACE_OVERLAY_RULES` table. */
export function normalizeModelService(service: ModelService | unknown): WorkspaceEndpoint {
  return normalizeService(parseModelService(service));
}

/** Three-part model service name from a `model-services/<catalog>.<schema>.<service>` resource name. */
export function modelServiceName(value: unknown): string | undefined {
  const name = text(value);
  const prefix = RULES.model_services.name_prefix;
  return name?.startsWith(prefix) ? text(name.slice(prefix.length)) : name;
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
    kind: "serving_endpoint",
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

function normalizeService(service: ModelService): WorkspaceEndpoint {
  const rules = RULES.model_services;
  const name = modelServiceName(service.name) ?? "";
  const apiTypes = [...new Set((service.supported_api_types ?? []).map(text).filter(value => value !== undefined))];
  const task = rules.api_type_tasks.find(rule => apiTypes.includes(rule.api_type))?.task;
  const taskType = task === undefined ? undefined : (RULES.task_types as unknown as Record<string, TaskType>)[task];
  const destinations = new Set(
    (service.config?.routing?.destinations ?? []).map(item => item.destination_type).filter(Boolean) as string[],
  );
  const parent = name.includes(".") ? `schemas/${name.slice(0, name.lastIndexOf("."))}` : "";
  const capabilities: Record<string, boolean> = {};
  for (const [key, path] of Object.entries(RULES.capability_fields)) {
    const value = values(service, path).find(item => typeof item === "boolean");
    if (value !== undefined) capabilities[key] = value as boolean;
  }
  const external: readonly string[] = rules.external_destination_types;
  const foundation: readonly string[] = rules.foundation_destination_types;
  const foundationParents: readonly string[] = rules.foundation_parents;
  return compact({
    name,
    kind: "model_service",
    description: firstText(service, rules.description_fields),
    type: taskType?.type,
    modalities: taskType ? structuredClone(taskType.modalities) : undefined,
    source: [...destinations].some(type => external.includes(type))
      ? "external"
      : [...destinations].some(type => foundation.includes(type)) || foundationParents.includes(parent)
        ? "foundation"
        : "custom",
    capabilities,
    identities: serviceIdentities(name, service),
    api_types: apiTypes.length ? apiTypes : undefined,
  }) as WorkspaceEndpoint;
}

/** The service name, then routing destination identities in rule order, deduplicated by value. */
function serviceIdentities(name: string, service: ModelService): IdentityCandidate[] {
  const candidates: IdentityCandidate[] = name ? [{ kind: "model_service", value: name }] : [];
  const seen = new Set([name]);
  for (const rule of RULES.model_services.identity_fields) {
    const strip = "strip_prefix" in rule ? rule.strip_prefix : undefined;
    for (const node of values(service, rule.path)) {
      let value = text(node);
      if (value && strip && value.startsWith(strip)) value = text(value.slice(strip.length));
      if (!value || seen.has(value)) continue;
      seen.add(value);
      const isService = MODEL_SERVICE_KINDS.has(rule.kind)
        && RULES.model_service_prefixes.some(prefix => value!.startsWith(prefix));
      candidates.push({ kind: isService ? "model_service" : rule.kind, value });
    }
  }
  return candidates;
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
