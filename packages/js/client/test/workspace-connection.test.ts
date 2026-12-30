import { describe, expect, test } from "bun:test";
import type { WorkspaceClient } from "@databricks/sdk-experimental";
import { ModelServingClient as SdkModelServingClient } from "@databricks/sdk-modelserving/v1";
import {
  type ModelCatalogClientOptions,
  type ModelServingClientOption,
  type ModelServingSdkClientLike,
  PUBLISHED_CATALOG_SEARCH_INDEX_URL,
  PUBLISHED_CATALOG_URL,
  type WorkspaceClientLike,
  type WorkspaceClientRequest,
  createModelCatalogClient,
  parseCatalogSearchIndex,
  parseModelCatalog,
} from "../src/index.js";
import {
  type ModelCatalogClientOptions as BrowserModelCatalogClientOptions,
  createModelCatalogClient as createBrowserModelCatalogClient,
} from "../src/browser.js";
import { normalizeServingEndpoints } from "../src/serving-endpoints.js";
import { WorkspaceConnectionError } from "../src/workspace-identity.js";
import { connectModelServing, toServingEndpointsWire } from "../src/workspace-client.js";
import { connectBrowserModelServing } from "../src/workspace-connection.js";

// Compile-time proof that real SDK clients satisfy the structural types and the option union.
export const sdkClientIsWorkspaceClientLike = (client: WorkspaceClient): WorkspaceClientLike => client;
export const sdkClientIsModelServingSdkClientLike = (client: SdkModelServingClient): ModelServingSdkClientLike =>
  client;
export const sdkClientsAreModelServingClientOptions = (
  workspace: WorkspaceClient,
  serving: SdkModelServingClient,
): ModelServingClientOption[] => [workspace, serving];
export const nodeOptionsAcceptSdkClients = (
  workspace: WorkspaceClient,
  serving: SdkModelServingClient,
): ModelCatalogClientOptions[] => [
  { modelServingClient: workspace },
  { modelServingClient: serving },
];
export const browserOptionsRejectSdkClients = (workspace: WorkspaceClient): BrowserModelCatalogClientOptions => ({
  // @ts-expect-error The browser-safe entry point accepts only connection values and generators.
  modelServingClient: workspace,
});

type Fetch = typeof globalThis.fetch;

function recordingFetch(respond: (url: URL, headers: Headers) => unknown) {
  const calls: Array<{ url: URL; headers: Headers }> = [];
  const fetcher = Object.assign(
    async (input: Parameters<Fetch>[0], init?: RequestInit) => {
      const url = new URL(String(input));
      const headers = new Headers(init?.headers);
      calls.push({ url, headers });
      return Response.json(respond(url, headers));
    },
    { preconnect: fetch.preconnect },
  ) as Fetch;
  return { calls, fetcher };
}

const pagedEndpoints = (url: URL) => {
  if (url.pathname.endsWith("/Me")) return { id: "user-1", userName: "a@example.com" };
  if (url.pathname.endsWith("/model-services")) {
    return url.searchParams.get("page_token") === "s2"
      ? { model_services: [{ name: "model-services/system.ai.b" }] }
      : { model_services: [{ name: "model-services/system.ai.a" }], next_page_token: "s2" };
  }
  return url.searchParams.get("page_token") === "p2"
    ? { endpoints: [{ name: "b" }] }
    : { endpoints: [{ name: "a" }], next_page_token: "p2" };
};

function fakeWorkspaceClient(onRequest?: (options: WorkspaceClientRequest) => unknown) {
  const requests: WorkspaceClientRequest[] = [];
  const client: WorkspaceClientLike = {
    config: {
      async getHost() {
        return new URL("https://adb-123.4.azuredatabricks.net");
      },
      async authenticate(headers) {
        headers.set("Authorization", "Bearer sdk-token");
      },
    },
    apiClient: {
      async request(options) {
        requests.push(options);
        if (!onRequest) throw new Error("unexpected workspace request");
        return onRequest(options);
      },
    },
  };
  return { client, requests };
}

/** What `@databricks/sdk-modelserving` returns after unmarshalling: camelCase keys, bigint timestamps. */
const unmarshalled = {
  endpoints: [
    {
      name: "databricks-claude-sonnet-4-5",
      creator: undefined,
      creationTimestamp: 1_764_000_000_000n,
      state: { ready: "READY", configUpdate: "NOT_UPDATING" },
      config: {
        servedEntities: [
          {
            name: "claude",
            entityName: "system.ai.claude-sonnet-4-5",
            foundationModel: { name: "claude-sonnet-4-5", displayName: "Claude Sonnet 4.5", docs: undefined },
          },
        ],
        servedModels: undefined,
      },
      tags: [{ key: "displayName", value: "Team Claude" }],
      task: "llm/v1/chat",
    },
  ],
};

describe("modelServingClient normalization", () => {
  test("each supported form normalizes to one internal connector", () => {
    const { client } = fakeWorkspaceClient();
    const sdk = new SdkModelServingClient({ host: "https://example.cloud.databricks.com" });
    const forms = {
      workspace_client: client,
      model_serving_client: sdk,
      connection: { host: "h.example.com", headers: { Authorization: "Bearer t" } },
      generator: async () => ({ host: "h.example.com" }),
    } satisfies Record<string, ModelServingClientOption>;
    for (const [kind, form] of Object.entries(forms)) expect(connectModelServing(form).kind).toBe(kind as never);
    expect(connectModelServing(() => ({ host: "h.example.com" })).kind).toBe("generator");
  });

  test("an unsupported value fails listing the supported forms", async () => {
    for (const source of [42, {}, { apiClient: {} }, null, "h.example.com"]) {
      expect(() => connectModelServing(source as never)).toThrow(WorkspaceConnectionError);
      await expect(createModelCatalogClient({} as never, { modelServingClient: source as never }))
        .rejects.toThrow(
          /expected a @databricks\/sdk-experimental WorkspaceClient, a @databricks\/sdk-modelserving ModelServingClient, a \{ host, headers \} connection, or a function returning one$/,
        );
    }
  });

  test("the browser entry point accepts only connection values and generators", async () => {
    const { client } = fakeWorkspaceClient();
    expect(() => connectBrowserModelServing(client as never)).toThrow(
      /expected a \{ host, headers \} connection or a function returning one$/,
    );
    await expect(createBrowserModelCatalogClient({} as never, { modelServingClient: client as never }))
      .rejects.toThrow(WorkspaceConnectionError);
    await expect(createBrowserModelCatalogClient({} as never, { modelServingClient: 1 as never }))
      .rejects.toThrow(WorkspaceConnectionError);
    expect(connectBrowserModelServing({ host: "h.example.com" }).kind).toBe("connection");
  });

  test("static connection without host fails at construction before any request", async () => {
    const { calls, fetcher } = recordingFetch(() => ({}));
    expect(() => connectModelServing({ host: " " })).toThrow("requires a host");
    expect(() => connectModelServing({ headers: { Authorization: "Bearer t" } } as never)).toThrow("requires a host");
    await expect(createModelCatalogClient({} as never, { modelServingClient: { host: "" } }))
      .rejects.toThrow("requires a host");
    await expect(
      createModelCatalogClient(undefined, { fetch: fetcher, modelServingClient: { host: " ", headers: {} } }),
    ).rejects.toThrow(WorkspaceConnectionError);
    await expect(createBrowserModelCatalogClient(undefined, { fetch: fetcher, modelServingClient: { host: "" } })).rejects.toThrow(
      "requires a host",
    );
    expect(calls).toHaveLength(0);
  });

  test("generator without host fails that snapshot with a validation error", async () => {
    const connector = connectModelServing(async () => ({ host: "" }));
    await expect(connector.snapshot()).rejects.toThrow(WorkspaceConnectionError);
  });
});

describe("transport", () => {
  test("connection form sends its headers to the workspace origin and follows pages", async () => {
    const { calls, fetcher } = recordingFetch(pagedEndpoints);
    const connector = connectModelServing(
      { host: "https://adb-1.2.azuredatabricks.net/?o=1", headers: { Authorization: "Bearer t" } },
      { fetch: fetcher },
    );
    const snapshot = await connector.snapshot();
    expect(snapshot.workspace).toEqual({ kind: "workspace_id", value: "1" });
    expect(await snapshot.listServingEndpoints()).toEqual({
      endpoints: [{ name: "a" }, { name: "b" }],
      model_services: [{ name: "model-services/system.ai.a" }, { name: "model-services/system.ai.b" }],
    });
    expect(await snapshot.principal()).toBe("user-1");
    expect(calls.map(call => call.url.toString())).toEqual([
      "https://adb-1.2.azuredatabricks.net/api/2.0/serving-endpoints",
      "https://adb-1.2.azuredatabricks.net/api/2.0/serving-endpoints?page_token=p2",
      "https://adb-1.2.azuredatabricks.net/api/2.1/unity-catalog/model-services?parent=schemas%2Fsystem.ai&view=FULL",
      "https://adb-1.2.azuredatabricks.net/api/2.1/unity-catalog/model-services?parent=schemas%2Fsystem.ai&view=FULL&page_token=s2",
      "https://adb-1.2.azuredatabricks.net/api/2.0/preview/scim/v2/Me",
    ]);
    expect(calls.every(call => call.headers.get("authorization") === "Bearer t")).toBe(true);
    expect(calls[0]?.headers.get("accept")).toBe("application/json");
  });

  test("generator is called once per snapshot so refreshed credentials apply", async () => {
    const { calls, fetcher } = recordingFetch(pagedEndpoints);
    let generation = 0;
    const connector = connectModelServing(
      async () => ({ host: "fevm-x.cloud.databricks.com", headers: { Authorization: `Bearer t${++generation}` } }),
      { fetch: fetcher },
    );
    const first = await connector.snapshot();
    await first.listServingEndpoints();
    expect(await first.principal()).toBe("user-1");
    await (await connector.snapshot()).listServingEndpoints();
    expect(generation).toBe(2);
    expect(calls.map(call => call.headers.get("authorization"))).toEqual([
      ...Array(5).fill("Bearer t1"),
      ...Array(4).fill("Bearer t2"),
    ]);
    expect(calls[4]?.url.toString()).toBe("https://fevm-x.cloud.databricks.com/api/2.0/preview/scim/v2/Me");
  });

  test("workspace client form uses the SDK transport and authenticated headers", async () => {
    const { client, requests } = fakeWorkspaceClient(options => {
      if (options.path.endsWith("/Me")) return { id: "sp-1" };
      if (options.path.endsWith("/model-services")) throw new Error("Unity Gateway unavailable");
      return { endpoints: [{ name: "x" }] };
    });
    const snapshot = await connectModelServing(client).snapshot();
    // A failed model services listing contributes no services; Serving Endpoints still apply.
    expect(await snapshot.listServingEndpoints()).toEqual({ endpoints: [{ name: "x" }], model_services: [] });
    expect(await snapshot.principal()).toBe("sp-1");
    expect(requests.map(request => [request.method, request.path, request.raw, request.query])).toEqual([
      ["GET", "/api/2.0/serving-endpoints", false, undefined],
      ["GET", "/api/2.1/unity-catalog/model-services", false, { parent: "schemas/system.ai", view: "FULL" }],
      ["GET", "/api/2.0/preview/scim/v2/Me", false, undefined],
    ]);
    expect(snapshot.workspace).toEqual({ kind: "workspace_id", value: "123" });
  });

  test("modern SDK form lists inference endpoints and converts them to the snake_case wire shape", async () => {
    const requests: unknown[] = [];
    const sdk: ModelServingSdkClientLike = {
      async listInferenceEndpoints(request) {
        requests.push(request);
        return unmarshalled;
      },
    };
    const snapshot = await connectModelServing(sdk).snapshot();
    expect(snapshot.workspace).toBeUndefined();
    expect(await snapshot.principal()).toBeUndefined();
    const listing = await snapshot.listServingEndpoints();
    expect(requests).toEqual([{}]);
    expect(listing).toEqual({
      endpoints: [
        {
          name: "databricks-claude-sonnet-4-5",
          creation_timestamp: 1_764_000_000_000,
          state: { ready: "READY", config_update: "NOT_UPDATING" },
          config: {
            served_entities: [
              {
                name: "claude",
                entity_name: "system.ai.claude-sonnet-4-5",
                foundation_model: { name: "claude-sonnet-4-5", display_name: "Claude Sonnet 4.5" },
              },
            ],
          },
          tags: [{ key: "displayName", value: "Team Claude" }],
          task: "llm/v1/chat",
        },
      ],
    });
    const [endpoint] = normalizeServingEndpoints(listing);
    expect(endpoint).toMatchObject({
      name: "databricks-claude-sonnet-4-5",
      display_name: "Claude Sonnet 4.5",
      state: "READY",
      source: "foundation",
      type: "chat",
    });
    expect(endpoint?.identities.map(identity => identity.value)).toContain("system.ai.claude-sonnet-4-5");
  });

  test("modern SDK form follows a page token when the response carries one", async () => {
    const requests: unknown[] = [];
    const sdk: ModelServingSdkClientLike = {
      async listInferenceEndpoints(request) {
        requests.push(request);
        return request.pageToken === "p2"
          ? { endpoints: [{ name: "b" }] }
          : { endpoints: [{ name: "a" }], nextPageToken: "p2" };
      },
    };
    const listing = await (await connectModelServing(sdk).snapshot()).listServingEndpoints();
    expect(listing).toEqual({ endpoints: [{ name: "a" }, { name: "b" }] });
    expect(requests).toEqual([{}, { pageToken: "p2" }]);
  });

  test("wire conversion handles nested arrays, bigint, and non-plain values", () => {
    const at = new Date(0);
    expect(toServingEndpointsWire({ aB: [{ cD: 1n, eF: undefined }], at, x: null })).toEqual({
      a_b: [{ c_d: 1 }],
      at,
      x: null,
    });
  });
});

describe("modern SDK client in a catalog client", () => {
  test("the overlay is session-only and carries no workspace identity", async () => {
    const fixtures = new URL("../../../../fixtures/workspace-overlay/", import.meta.url);
    const publicCatalog = parseModelCatalog(await Bun.file(new URL("public-catalog.json", fixtures)).json());
    const publicIndex = parseCatalogSearchIndex(await Bun.file(new URL("public-search-index.json", fixtures)).json());
    let calls = 0;
    const sdk: ModelServingSdkClientLike = {
      async listInferenceEndpoints() {
        calls += 1;
        return unmarshalled;
      },
    };
    await using catalog = await createModelCatalogClient(publicCatalog, { searchIndex: publicIndex, modelServingClient: sdk });
    const status = await catalog.workspaceStatus();
    expect(status).toMatchObject({ status: "current", persistent: false });
    expect(status.workspace).toBeUndefined();
    expect(await catalog.isAccessible("databricks-claude-sonnet-4-5")).toBe(true);
    expect((await catalog.get("databricks-claude-sonnet-4-5"))?.name).toBe("Claude Sonnet 4.5");
    expect(calls).toBe(1);
  });
});

test("browser bundle imports nothing Node-only", async () => {
  const build = await Bun.build({
    entrypoints: [new URL("../src/browser.ts", import.meta.url).pathname],
    external: ["zod"],
    target: "browser",
  });
  expect(build.success).toBe(true);
  const source = await build.outputs[0]!.text();
  expect(source).not.toMatch(/from\s*["'](node:|fs|path|os|buffer|keyv|keyv-file|env-paths)/);
  expect(source).not.toContain("KeyvFile");
});

describe("public-only default", () => {
  async function catalogFetch() {
    const catalog = await Bun.file(new URL("../../web/catalog.json", import.meta.url)).json();
    const searchIndex = await Bun.file(new URL("../../web/search-index.json", import.meta.url)).json();
    return recordingFetch(url => (url.toString() === PUBLISHED_CATALOG_URL ? catalog : searchIndex));
  }

  test("connecting without workspace options makes no workspace request", async () => {
    const previous = process.env.DBX_MODEL_CATALOG_PATH;
    delete process.env.DBX_MODEL_CATALOG_PATH;
    try {
      const { calls, fetcher } = await catalogFetch();
      await using client = await createModelCatalogClient(undefined, { fetch: fetcher });
      expect(client.source).toEqual({ kind: "published", location: PUBLISHED_CATALOG_URL });
      expect(calls.map(call => call.url.toString())).toEqual([
        PUBLISHED_CATALOG_URL,
        PUBLISHED_CATALOG_SEARCH_INDEX_URL,
      ]);

      const { client: workspaceClient, requests } = fakeWorkspaceClient();
      let authenticated = false;
      workspaceClient.config.authenticate = async () => {
        authenticated = true;
      };
      await using withClient = await createModelCatalogClient(undefined, {
        fetch: fetcher,
        modelServingClient: workspaceClient,
      });
      expect(withClient.source.kind).toBe("published");
      expect(requests).toHaveLength(0);
      expect(authenticated).toBe(false);
      expect(calls.every(call => call.url.hostname === new URL(PUBLISHED_CATALOG_URL).hostname)).toBe(true);
    } finally {
      if (previous !== undefined) process.env.DBX_MODEL_CATALOG_PATH = previous;
    }
  }, 30_000);
});
