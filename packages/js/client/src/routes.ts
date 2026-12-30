import type { CatalogModel, EffectiveModelCatalog } from "./_generated/schemas.js";
import { WORKSPACE_OVERLAY_RULES } from "./_generated/workspace-rules.js";
import { compareCodePoints, type WorkspaceEndpoint } from "./serving-endpoints.js";

const RULES = WORKSPACE_OVERLAY_RULES.invocation;

/** How a route is invoked: `unity_gateway` sends `name` as the request model; `serving_endpoint` calls the endpoint. */
export type InvocationVia = "unity_gateway" | "serving_endpoint";

/** Where to send a request for one model, following the Python reference (`dbx_model_catalog.routes`). */
export interface InvocationRoute {
  readonly via: InvocationVia;
  /** Unity Gateway model service name, or serving endpoint name. */
  readonly name: string;
  /** Request path on the workspace host. */
  readonly path: string;
  /** Unity Gateway API type the path targets, such as `mlflow/v1/chat/completions`. */
  readonly api_type?: string;
}

export interface InvocationRouteOptions {
  /** Unity Gateway API type to target, such as `mlflow/v1/responses` or `anthropic/v1/messages`. */
  readonly apiType?: string;
  /** Published availability cloud to read when no workspace inventory applies. */
  readonly cloud?: string;
}

/**
 * Route for a normalized workspace endpoint. A serving endpoint routes to its invocations path. A
 * model service routes through Unity Gateway with `apiType` when supported, else the first
 * supported default for its catalog type, else its first supported API type; `undefined` when none applies.
 */
export function endpointRoute(endpoint: WorkspaceEndpoint, options: Pick<InvocationRouteOptions, "apiType"> = {}): InvocationRoute | undefined {
  if (endpoint.kind === "serving_endpoint") return serving(endpoint.name);
  const api = gatewayApi(endpoint.api_types ?? [], endpoint.type ?? undefined, options.apiType);
  return api ? gateway(endpoint.name, api) : undefined;
}

/**
 * Route from published availability alone, preferring Unity Gateway: a `service_name` routes
 * through Unity Gateway when `apiType` is given or the record's type has a default API type;
 * otherwise an `endpoint_name` routes to its serving endpoint. Reads `cloud`'s deployment, or every
 * non-retired deployment in cloud order.
 */
export function recordRoute(record: CatalogModel, options: InvocationRouteOptions = {}): InvocationRoute | undefined {
  const clouds = options.cloud === undefined ? Object.keys(record.availability).sort(compareCodePoints) : [options.cloud];
  const deployments = clouds
    .map(cloud => record.availability[cloud])
    .filter(deployment => deployment !== undefined && deployment.status !== "retired");
  const api = gatewayApi([], record.type, options.apiType);
  for (const deployment of deployments) if (deployment!.service_name && api) return gateway(deployment!.service_name, api);
  for (const deployment of deployments) if (deployment!.endpoint_name) return serving(deployment!.endpoint_name);
  return undefined;
}

/**
 * The route for `recordId` (an effective record id) in `effective`. With a workspace inventory
 * (`current` or `stale`), it comes from the workspace's endpoints for that model: Unity Gateway
 * model services first, then serving endpoints, each by name; `undefined` when none fits. Without one
 * (`disabled` or `unavailable`), it comes from published availability.
 */
export function effectiveRoute(
  effective: EffectiveModelCatalog,
  recordId: string,
  options: InvocationRouteOptions = {},
): InvocationRoute | undefined {
  const own = effective.endpoints[recordId];
  const modelId = own?.match?.id ?? recordId;
  if (effective.workspace.status === "current" || effective.workspace.status === "stale") {
    const precedence = new Map<string, number>(WORKSPACE_OVERLAY_RULES.endpoint_kind_precedence.map((kind, position) => [kind, position]));
    const rank = (endpoint: WorkspaceEndpoint) => precedence.get(endpoint.kind) ?? precedence.size;
    const candidates = Object.values(effective.endpoints)
      .filter(endpoint => endpoint.name === recordId || endpoint.match?.id === modelId)
      .sort((left, right) => rank(left) - rank(right) || compareCodePoints(left.name, right.name));
    for (const endpoint of candidates) {
      const route = endpointRoute(endpoint, options);
      if (route) return route;
    }
    return undefined;
  }
  const record = effective.catalog.models[modelId] ?? effective.catalog.models[recordId];
  return record ? recordRoute(record, options) : undefined;
}

function gatewayApi(supported: readonly string[], type: string | undefined, requested: string | undefined): string | undefined {
  if (requested) return !supported.length || supported.includes(requested) ? requested : undefined;
  const defaults = (RULES.default_api_types as Readonly<Record<string, readonly string[]>>)[type ?? ""] ?? [];
  for (const candidate of defaults) if (!supported.length || supported.includes(candidate)) return candidate;
  return supported[0];
}

function serving(name: string): InvocationRoute {
  return { via: "serving_endpoint", name, path: RULES.serving_endpoint_path.replace("{name}", encodeURIComponent(name)) };
}

function gateway(name: string, apiType: string): InvocationRoute {
  return { via: "unity_gateway", name, path: RULES.unity_gateway_path.replace("{api_type}", apiType.replace(/^\/+|\/+$/g, "")), api_type: apiType };
}
