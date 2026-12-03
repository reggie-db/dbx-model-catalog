import {
  type WorkspaceHeaders,
  type WorkspaceIdentity,
  WorkspaceConnectionError,
  parseWorkspaceUrl,
  principalIdentity,
  resolveWorkspaceIdentity,
} from "./workspace-identity.js";
import { WORKSPACE_OVERLAY_RULES } from "./_generated/workspace-rules.js";

export const SERVING_ENDPOINTS_PATH: string = WORKSPACE_OVERLAY_RULES.serving_endpoints_path;
export const CURRENT_USER_PATH: string = WORKSPACE_OVERLAY_RULES.principal.path;

/** Workspace host (bare host or workspace URL) and the headers sent on its API requests. */
export interface ModelServingConnection {
  readonly host: string;
  readonly headers?: WorkspaceHeaders;
}

/** Called before every refresh so refreshed credentials or targets take effect. */
export type ModelServingConnectionGenerator = () => ModelServingConnection | Promise<ModelServingConnection>;

/** `modelServingClient` forms the browser-safe entry point accepts: a connection value or a connection generator. */
export type BrowserModelServingClientOption = ModelServingConnection | ModelServingConnectionGenerator;

/** Raw, unvalidated snake_case `GET /api/2.0/serving-endpoints` listing with all pages concatenated. */
export interface RawServingEndpointsListing {
  readonly endpoints: unknown[];
}

/**
 * One refresh attempt, resolved once (a generator is called once): the workspace identity plus the
 * Serving Endpoints and principal lookups bound to that host and those credentials.
 */
export interface ModelServingSnapshot {
  /** Workspace cache identity; absent when the source exposes no host. */
  readonly workspace?: WorkspaceIdentity;
  /** Every Serving Endpoints page in the snake_case wire shape. */
  listServingEndpoints(): Promise<RawServingEndpointsListing>;
  /** Non-secret principal identity (SCIM `Me` id, else userName); `undefined` when unavailable. */
  principal(): Promise<string | undefined>;
}

/** Which `modelServingClient` form a connector was normalized from. */
export type ModelServingConnectorKind = "workspace_client" | "model_serving_client" | "connection" | "generator";

/**
 * Internal normalization of one `modelServingClient` option. Not exported from the entry points:
 * catalog clients build it once and take one snapshot per refresh attempt.
 */
export interface ModelServingConnector {
  readonly kind: ModelServingConnectorKind;
  /** Resolve the workspace and transport for one refresh attempt. */
  snapshot(): Promise<ModelServingSnapshot>;
}

export interface ModelServingConnectorOptions {
  /** Transport for connection and generator requests. Defaults to `globalThis.fetch`. */
  fetch?: typeof globalThis.fetch | undefined;
}

/** Raised when a workspace request returns a non-success status. */
export class WorkspaceRequestError extends Error {
  override readonly name = "WorkspaceRequestError";
  constructor(
    readonly path: string,
    readonly status: number,
  ) {
    super(`Workspace request ${path} failed with ${status}`);
  }
}

/** Raw-JSON GET for a workspace REST path. */
export type WorkspaceGet = (path: string, query?: Readonly<Record<string, string>>) => Promise<unknown>;

/** Supported forms the browser-safe entry point names in its unsupported-value error. */
export const BROWSER_MODEL_SERVING_FORMS = "a { host, headers } connection or a function returning one";

/**
 * Normalize a browser-safe `modelServingClient`: a static connection (a missing or invalid host
 * fails here, before any request) or a generator (a returned value without a host fails that
 * refresh). Anything else fails with an error naming `supportedForms`.
 */
export function connectBrowserModelServing(
  source: BrowserModelServingClientOption,
  options: ModelServingConnectorOptions = {},
  supportedForms: string = BROWSER_MODEL_SERVING_FORMS,
): ModelServingConnector {
  if (typeof source === "function") {
    return {
      kind: "generator",
      snapshot: async () =>
        restSnapshot(
          validateConnection(await source(), "Model serving connection generator returned no host"),
          options.fetch,
        ),
    };
  }
  if (source && typeof source === "object" && ("host" in source || "headers" in source)) {
    const resolved = validateConnection(source, "Model serving connection requires a host");
    return { kind: "connection", snapshot: async () => restSnapshot(resolved, options.fetch) };
  }
  throw new WorkspaceConnectionError(`Unsupported modelServingClient; expected ${supportedForms}`);
}

/** Snapshot over a raw-JSON GET transport: paged Serving Endpoints and SCIM `Me`. */
export function requesterSnapshot(workspace: WorkspaceIdentity | undefined, get: WorkspaceGet): ModelServingSnapshot {
  return {
    ...(workspace === undefined ? {} : { workspace }),
    listServingEndpoints: () =>
      collectPages(async pageToken => {
        const page = await get(SERVING_ENDPOINTS_PATH, pageToken === undefined ? undefined : { page_token: pageToken });
        if (!page || typeof page !== "object") throw new TypeError("Serving Endpoints response is not a JSON object");
        const { endpoints, next_page_token: next } = page as Record<string, unknown>;
        return { endpoints: Array.isArray(endpoints) ? endpoints : [], next };
      }),
    principal: async () => principalIdentity(await get(CURRENT_USER_PATH)),
  };
}

/** Concatenate every page, following a non-empty page token until it is absent or repeats. */
export async function collectPages(
  page: (pageToken: string | undefined) => Promise<{ endpoints: readonly unknown[]; next: unknown }>,
): Promise<RawServingEndpointsListing> {
  const endpoints: unknown[] = [];
  const seen = new Set<string>();
  let pageToken: string | undefined;
  do {
    const { endpoints: items, next } = await page(pageToken);
    endpoints.push(...items);
    pageToken = typeof next === "string" && next && !seen.has(next) ? next : undefined;
    if (pageToken) seen.add(pageToken);
  } while (pageToken);
  return { endpoints };
}

interface ResolvedConnection {
  readonly host: string;
  readonly headers: Headers;
}

function restSnapshot({ host, headers }: ResolvedConnection, fetcher?: typeof globalThis.fetch): ModelServingSnapshot {
  const origin = parseWorkspaceUrl(host).origin;
  return requesterSnapshot(resolveWorkspaceIdentity(host, headers), async (path, query) => {
    const url = new URL(path, origin);
    for (const [name, value] of Object.entries(query ?? {})) url.searchParams.set(name, value);
    const requestHeaders = new Headers(headers);
    if (!requestHeaders.has("accept")) requestHeaders.set("accept", "application/json");
    const response = await (fetcher ?? globalThis.fetch)(url, { headers: requestHeaders });
    if (!response.ok) throw new WorkspaceRequestError(path, response.status);
    return response.json();
  });
}

function validateConnection(value: ModelServingConnection | undefined, message: string): ResolvedConnection {
  const host = value && typeof value === "object" && typeof value.host === "string" ? value.host.trim() : "";
  if (!host) throw new WorkspaceConnectionError(message);
  parseWorkspaceUrl(host);
  return { host, headers: new Headers(value?.headers) };
}
