import {
  type BrowserModelServingClientOption,
  type ModelServingConnector,
  type ModelServingConnectorOptions,
  type RawServingEndpointsListing,
  collectPages,
  connectBrowserModelServing,
  requesterSnapshot,
} from "./workspace-connection.js";
import { resolveWorkspaceIdentity } from "./workspace-identity.js";

/** Request accepted by the Databricks SDK `ApiClient.request` for a raw-JSON GET. */
export interface WorkspaceClientRequest {
  path: string;
  method: "GET";
  headers: Headers;
  raw: false;
  query?: Record<string, string>;
}

/**
 * The `@databricks/sdk-experimental` `WorkspaceClient` surface the catalog uses. The SDK client
 * stays the only authentication owner; the catalog never constructs one or resolves profiles.
 */
export interface WorkspaceClientLike {
  readonly config: {
    getHost(): Promise<URL>;
    authenticate(headers: Headers): Promise<void>;
  };
  readonly apiClient: {
    request(options: WorkspaceClientRequest): Promise<unknown>;
  };
}

/**
 * The `@databricks/sdk-modelserving/v1` `ModelServingClient` surface the catalog uses. Its host,
 * configuration, and credentials are private and it has no current-user lookup, so overlays from
 * it stay in session memory.
 */
export interface ModelServingSdkClientLike {
  listInferenceEndpoints(
    request: { readonly pageToken?: string },
    options?: unknown,
  ): Promise<{ readonly endpoints?: readonly object[] | undefined; readonly nextPageToken?: string | undefined }>;
}

/**
 * The Node `modelServingClient` option: an existing `@databricks/sdk-experimental` `WorkspaceClient`
 * or `@databricks/sdk-modelserving` `ModelServingClient` (reusing its authentication), a
 * `{ host, headers }` connection, or a sync or async function returning one.
 */
export type ModelServingClientOption =
  | WorkspaceClientLike
  | ModelServingSdkClientLike
  | BrowserModelServingClientOption;

const NODE_MODEL_SERVING_FORMS =
  "a @databricks/sdk-experimental WorkspaceClient, a @databricks/sdk-modelserving ModelServingClient, "
  + "a { host, headers } connection, or a function returning one";

/**
 * Normalize a Node `modelServingClient` option once. A `WorkspaceClient` lends its host,
 * authentication, and transport (including SCIM `Me`) and lists both Serving Endpoints and Unity
 * Gateway model services; a modular `ModelServingClient` lists only through
 * `listInferenceEndpoints` (it has no generic request for model services) and, exposing no host
 * or principal, stays session-only.
 */
export function connectModelServing(
  source: ModelServingClientOption,
  options: ModelServingConnectorOptions = {},
): ModelServingConnector {
  if (isWorkspaceClient(source)) return workspaceClientConnector(source);
  if (isModelServingSdkClient(source)) {
    return {
      kind: "model_serving_client",
      snapshot: async () => ({
        listServingEndpoints: () => listInferenceEndpoints(source),
        principal: async () => undefined,
      }),
    };
  }
  return connectBrowserModelServing(source as BrowserModelServingClientOption, options, NODE_MODEL_SERVING_FORMS);
}

function workspaceClientConnector(client: WorkspaceClientLike): ModelServingConnector {
  return {
    kind: "workspace_client",
    snapshot: async () => {
      const headers = new Headers();
      await client.config.authenticate(headers);
      const host = (await client.config.getHost()).toString();
      return requesterSnapshot(resolveWorkspaceIdentity(host, headers), (path, query) =>
        client.apiClient.request({
          path,
          method: "GET",
          headers: new Headers({ accept: "application/json" }),
          raw: false,
          ...(query === undefined ? {} : { query: { ...query } }),
        }));
    },
  };
}

/** Deep-convert SDK output to wire JSON: camelCase keys to snake_case, `bigint` to number, `undefined` members dropped. */
export function toServingEndpointsWire(value: unknown): unknown {
  if (typeof value === "bigint") return Number(value);
  if (Array.isArray(value)) return value.map(toServingEndpointsWire);
  if (!value || typeof value !== "object") return value;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .map(([key, item]) => [key.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`), toServingEndpointsWire(item)]),
  );
}

function listInferenceEndpoints(client: ModelServingSdkClientLike): Promise<RawServingEndpointsListing> {
  return collectPages(async pageToken => {
    const page = await client.listInferenceEndpoints(pageToken === undefined ? {} : { pageToken });
    return { endpoints: (page.endpoints ?? []).map(toServingEndpointsWire), next: page.nextPageToken };
  });
}

function isWorkspaceClient(source: unknown): source is WorkspaceClientLike {
  const candidate = source as Partial<WorkspaceClientLike> | null | undefined;
  return typeof candidate === "object" && candidate !== null
    && typeof candidate.apiClient?.request === "function"
    && typeof candidate.config?.authenticate === "function"
    && typeof candidate.config.getHost === "function";
}

function isModelServingSdkClient(source: unknown): source is ModelServingSdkClientLike {
  return typeof source === "object" && source !== null
    && typeof (source as Partial<ModelServingSdkClientLike>).listInferenceEndpoints === "function";
}
