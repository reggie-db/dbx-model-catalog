# @dbx-tools/dbx-model-catalog

Node and browser client for the published Databricks model catalog. By default
it loads the public catalog JSON and search index and never contacts a
Databricks workspace. Give it a workspace connection and it also lists your
Serving Endpoints, merges them over the public records, and serves that
effective catalog through the same `list`, `get`, `resolve`, `search`, and
`stream` calls, including private models the public catalog does not know.

The Python package `dbx-model-catalog` has the same client. Each example below
has a line-for-line Python counterpart in
[its README](../../py/core/README.md), differing only in casing and async
style. The default client does not install or start Python, uv, or Pyfig, and
the package has no Databricks SDK runtime dependency.

## Create a client

`createModelCatalogClient(source?, options?)` is the one entry point, exported
from both `@dbx-tools/dbx-model-catalog` (Node) and
`@dbx-tools/dbx-model-catalog/browser`:

```ts
import { createModelCatalogClient } from "@dbx-tools/dbx-model-catalog";

await using client = await createModelCatalogClient();
const matches = await client.list({ query: "gpt", limit: 10 });
const model = await client.get("system.ai.gpt-6-1-sol");
const ranked = await client.search("claude reasoning", 5);
```

The first argument selects where the public catalog comes from, and every
source builds the same client:

| Source | Loads |
| --- | --- |
| none | The published catalog, or the files named by `DBX_MODEL_CATALOG_PATH` (Node) |
| `https://.../catalog.json` | That catalog and the `search-index.json` beside it |
| `ws://` or `wss://` server URL | The catalog and search index from the Python catalog server; Node uses the optional peers, while browsers require `options.webSocketTransport` |
| file path or `file:` URL (Node) | That file and the `search-index.json` beside it |
| a `ModelCatalog` value | That catalog, with its index as `options.searchIndex` |

`options.searchIndex` overrides the search index with a payload, a URL, or (in
Node) a file path. `client.source` reports `{ kind, location }`. Without
workspace options the client makes no workspace request and
`workspaceStatus()` reports `{ status: "disabled" }`.

```ts
import { createModelCatalogClient } from "@dbx-tools/dbx-model-catalog";

await using local = await createModelCatalogClient("catalog.json");
await using remote = await createModelCatalogClient("https://example.com/catalog.json");
console.log(local.source.kind, remote.source.location);
```

`close()` waits for in-flight workspace refreshes; `await using` calls it.

### The Python catalog server

In Node, a `ws://` or `wss://` URL downloads the catalog and search index from
the Python catalog server once, then serves them from the same local client, so
`modelServingClient` enrichment works the same way. This transport needs the
optional peers `pynect` and `@chanx-js/client`; without them the Node client
fails with an error telling you to install them. They are not runtime
dependencies of the default client.

```ts
import { createModelCatalogClient } from "@dbx-tools/dbx-model-catalog";

await using client = await createModelCatalogClient("ws://127.0.0.1:8787");
const matches = await client.list({ query: "gpt", limit: 10 });
```

The browser entry never imports those Node-capable peers. A browser caller that
selects a WebSocket source supplies an explicit browser-safe adapter. The
adapter is invoked only for `ws:` and `wss:` sources; HTTP, published, and
in-memory clients do not load it.

```ts
import {
  type BrowserWebSocketCatalogTransport,
  createModelCatalogClient,
} from "@dbx-tools/dbx-model-catalog/browser";

declare const webSocketTransport: BrowserWebSocketCatalogTransport;

await using client = await createModelCatalogClient("wss://catalog.example.com", {
  webSocketTransport,
});
```

Without `webSocketTransport`, a browser WebSocket source fails with the stable
`options.webSocketTransport` error instead of resolving `pynect`, `fs-ext`, or
another Node runtime through the browser bundle.

## Workspace-enriched catalog

Pass one `modelServingClient`. Its type, `ModelServingClientOption`, is a
union of these forms, and the client normalizes it once internally:

| Form | Notes |
| --- | --- |
| `@databricks/sdk-experimental` `WorkspaceClient` | Reuses its host, authentication, and transport |
| `@databricks/sdk-modelserving/v1` `ModelServingClient` | Session-only cache: it exposes no host or principal |
| `{ host, headers }` connection (`ModelServingConnection`) | Headers are sent on every Serving Endpoints request |
| Sync or async function returning a connection (`ModelServingConnectionGenerator`) | Called once per refresh attempt |

An unsupported value, or a static connection without a host, fails before any
request with an error naming the supported forms. The catalog never resolves
profiles or stored credentials itself. Both SDK client shapes are typed
structurally (`WorkspaceClientLike`, `ModelServingSdkClientLike`), so the
package has no SDK runtime dependency. Listings follow `next_page_token` until
every page is read.

### An existing SDK workspace client

The SDK client stays the only authentication owner. Build it however your
application already does, for example from a profile:

```ts
import { WorkspaceClient } from "@databricks/sdk-experimental";
import { createModelCatalogClient } from "@dbx-tools/dbx-model-catalog";

const workspaceClient = new WorkspaceClient({ profile: "my-profile" });
await using client = await createModelCatalogClient(undefined, { modelServingClient: workspaceClient });

const privateModel = await client.get("databricks-gpt-6-3");
const accessible = await client.isAccessible("databricks-gpt-6-3");
const status = await client.workspaceStatus(); // { status: "current", ... }
```

### A modular Model Serving SDK client

The client calls `listInferenceEndpoints({})` and converts the camelCase,
`bigint`-timestamped result back to the snake_case Serving Endpoints wire
shape before normalizing it. This client keeps its host and credentials
private and has no current-user lookup, so its overlay is kept in session
memory only (`workspaceStatus().persistent` is `false` and `workspace` is
unset). The SDK drops fields its model does not declare, such as the
foundation model class, the AI Gateway profile, and endpoint capabilities, so
those values come from the public record when the endpoint matches one.

```ts
import { ModelServingClient as ServingClient } from "@databricks/sdk-modelserving/v1";
import { createModelCatalogClient } from "@dbx-tools/dbx-model-catalog";

await using client = await createModelCatalogClient(undefined, {
  modelServingClient: new ServingClient({ host: "https://adb-1234567890123456.7.azuredatabricks.net" }),
});
const chat = await client.list({ type: ["chat"], limit: null });
```

### A connection value

`host` may be a bare host or a workspace URL. The headers are sent on every
Serving Endpoints request and are never cached or persisted. Use this form for
short-lived credentials.

```ts
import { createModelCatalogClient } from "@dbx-tools/dbx-model-catalog";

declare const token: string;

await using client = await createModelCatalogClient(undefined, {
  modelServingClient: {
    host: "https://adb-1234567890123456.7.azuredatabricks.net",
    headers: { Authorization: `Bearer ${token}` },
  },
});
const best = (await client.search("gpt 6.3", 1))[0]?.record.id;
```

### A connection generator

A sync or async function returning a connection. It is called once per refresh
attempt, and that connection serves both the principal lookup and the Serving
Endpoints listing, so refreshed credentials apply without rebuilding the
client. A connection without a host fails that refresh, which is reported in the
status rather than thrown.

```ts
import { type ModelServingConnectionGenerator, createModelCatalogClient } from "@dbx-tools/dbx-model-catalog";

declare function currentToken(): Promise<string>;

const currentConnection: ModelServingConnectionGenerator = async () => ({
  host: "adb-1234567890123456.7.azuredatabricks.net",
  headers: { Authorization: `Bearer ${await currentToken()}` },
});
await using client = await createModelCatalogClient(undefined, { modelServingClient: currentConnection });
const tools = await client.list({ capability: ["tools"], limit: null });
```

### Browser

The `/browser` entry point's `modelServingClient` accepts only connection
values and generators (`BrowserModelServingClientOption`), and keeps overlays
in memory. It never touches the filesystem or local profiles, so supply your
own short-lived headers. Relative catalog URLs resolve against the page.

```ts
import { createModelCatalogClient } from "@dbx-tools/dbx-model-catalog/browser";

declare function getAccessToken(): Promise<string>;

await using client = await createModelCatalogClient(undefined, {
  modelServingClient: async () => ({
    host: "https://adb-1234567890123456.7.azuredatabricks.net",
    headers: { Authorization: `Bearer ${await getAccessToken()}` },
  }),
});
const chatModels = await client.list({ type: ["chat"], limit: null });
```

## Effective catalog, status, and provenance

```ts
import { createModelCatalogClient } from "@dbx-tools/dbx-model-catalog";

declare const token: string;

await using client = await createModelCatalogClient(undefined, {
  modelServingClient: { host: "dbc-a1b2c3d4-e5f6.cloud.databricks.com", headers: { Authorization: `Bearer ${token}` } },
});
const effective = await client.effectiveCatalog();
for (const [name, endpoint] of Object.entries(effective.endpoints)) {
  // `match` is the public record the endpoint joined to, if any; `fields` says where each
  // overlaid value came from: "workspace", "public", or a schema-required "placeholder".
  console.log(name, endpoint.state, endpoint.match?.id, endpoint.fields);
}
```

- Record ids in the effective catalog are invocable endpoint names. Public order
  is kept; an endpoint named like a public id replaces it in place, and other
  endpoints follow sorted by name.
- An endpoint joins a public record by exact identity only (endpoint name,
  served entity, foundation model, external model, `provider/name`, or
  `system.ai.` model service), case-insensitively and then by normalized
  identity. There is no fuzzy matching.
- Live display name, description, family, and function calling override the
  public values. Missing live values keep the public value and its sources.
  Absent capabilities stay unknown, never `false`.
- An unmatched endpoint whose task maps to a catalog type (for example
  `llm/v1/chat` or `agent/v1/responses`, both `chat`) becomes a sparse record
  whose schema-required unknowns are `placeholder` values.
- An unmatched endpoint with no task, or a task with no type mapping (such as a
  custom Unity Catalog model endpoint), gets no record because any type would
  be invented. It is listed in `effective.endpoints` by name and
  `isAccessible(name)` is `true`, but it is absent from `catalog()`, `list`,
  `get`, and `search`.
- Public records without a live endpoint stay searchable, but
  `isAccessible(id)` is `true` only for endpoints the workspace listed.

## Refresh, cache, and eviction

Reads are lazy: the first read lists the endpoints. Later reads reuse the
overlay and attempt a refresh at most every five minutes. Concurrent reads share
one attempt. If a refresh fails, the last overlay is served for up to seven days
with `status: "stale"`, its age, and the error. If no overlay exists, the public
catalog is served with `status: "unavailable"` and no access claims.

Overlays are cached under the workspace identity (the `X-Databricks-Org-Id`
or `X-Databricks-Workspace-Id` header, else a workspace ID in the host or `o=`
query, else the normalized host), the effective-contract version, and a SHA-256 of the caller's SCIM id.
On Node they persist to a file in the user cache directory; only the
normalized endpoint inventory is stored, never headers, tokens, or the
principal. When the workspace or principal cannot be determined the overlay
stays in the client's memory and `workspaceStatus().persistent` is `false`.

```ts
import { createModelCatalogClient } from "@dbx-tools/dbx-model-catalog";

declare const token: string;

await using client = await createModelCatalogClient(undefined, {
  modelServingClient: { host: "adb-1234567890123456.7.azuredatabricks.net", headers: { Authorization: `Bearer ${token}` } },
  workspaceCache: { refreshAfterMs: 60_000, filename: "/tmp/model-catalog-workspace.json" },
});

const refreshed = await client.refreshWorkspace(); // never throws; check refreshed.status
await client.evictWorkspace(); // this workspace and principal only
await client.evictWorkspace({ all: true }); // every cached overlay
```

Set `workspaceCache: { persistent: false }` to keep overlays in process memory,
pass a Keyv-compatible `store`, or pass a prepared `cache` such as
`createPersistentWorkspaceCatalogCache()`.

## An already-loaded catalog

Pass a `ModelCatalog` value with its search index to build the same client
without a download, for example over a catalog your application already caches:

```ts
import {
  type CatalogSearchIndexPayload,
  type ModelCatalog,
  type WorkspaceClientLike,
  createModelCatalogClient,
  createPersistentWorkspaceCatalogCache,
} from "@dbx-tools/dbx-model-catalog";

declare const workspaceClient: WorkspaceClientLike;
declare const catalog: ModelCatalog;
declare const searchIndex: CatalogSearchIndexPayload;

await using client = await createModelCatalogClient(catalog, {
  searchIndex,
  modelServingClient: workspaceClient,
  workspaceCache: { cache: createPersistentWorkspaceCatalogCache(), persistent: true },
});
```

## Schemas and URLs

Generated catalog types are exported from both entry points, along with the
catalog-owned Zod schemas and parsers. Use them in downstream wire contracts
instead of recreating the catalog fields:

```ts
import {
  CatalogModelRecordSchema,
  CatalogStatusSchema,
  type CatalogModelRecord,
} from "@dbx-tools/dbx-model-catalog/browser";

declare const value: unknown;

const model: CatalogModelRecord = CatalogModelRecordSchema.parse(value);
const status = CatalogStatusSchema.parse(model.status);
```

For direct public ingestion, use the URL for the schema this package was
generated against:

```ts
import {
  PUBLISHED_CATALOG_SEARCH_INDEX_URL,
  PUBLISHED_CATALOG_URL,
  createModelCatalogIndex,
  type CatalogSearchIndexPayload,
  type ModelCatalog,
} from "@dbx-tools/dbx-model-catalog/browser";

const catalog = await fetch(PUBLISHED_CATALOG_URL)
  .then(response => response.json()) as ModelCatalog;
const searchIndex = await fetch(PUBLISHED_CATALOG_SEARCH_INDEX_URL)
  .then(response => response.json()) as CatalogSearchIndexPayload;
const index = createModelCatalogIndex(catalog, searchIndex);

const exact = index.resolve("databricks-meta-llama-3-3-70b-instruct");
const fuzzy = index.search("llama 3.3 70b", 1)[0];
```

`createModelCatalogIndex` and the other catalog-index exports are pure helpers.
They do not parse or validate the downloaded payloads. Use the exported parsers
when the caller needs runtime validation; use the pure index when the payload
already comes from a trusted catalog source and the embedding runtime cannot
share the package's Zod instance.

The current URL is
<https://raw.githubusercontent.com/reggie-db/dbx-model-catalog/main/packages/js/web/catalog/v19/catalog.json>.
Its `updated_at` field records the latest source-fetch timestamp represented by
the catalog. The npm package does not embed a catalog snapshot.

Each entry point exports only the client, its option and result types, the
catalog and effective-catalog types and schemas, the pure catalog index, the
connection forms, and the cache options. Endpoint normalization and overlay
construction remain internal; `test/package-surface.test.ts` lists the exported
names.

## Model groups

`selection()` returns the versioned selection feed with four overlapping groups,
capabilities, strengths, cloud prices, availability, evidence, and published
thresholds. Each `selection.definitions` entry includes a `description` and
`use_cases`: non-exhaustive task patterns describing scope, ambiguity and
verification needs. These guide consumers without changing measured membership.
Older definitions without `use_cases` parse with an empty array. Include this
metadata explicitly in a routing payload to use it for model selection.

It defaults to all active models. For example:

```ts
import { createModelCatalogClient } from "@dbx-tools/dbx-model-catalog";

await using client = await createModelCatalogClient();
const feed = await client.selection({ tier: ["advanced"], cloud: "aws" })
```

`selection()` recomputes every group after live access and candidate restrictions
(`id`, `family`, `publisher`, capability, or cloud). `tier` and `limit` filter the
result afterward. Duplicate routes count one underlying model. Empty workspace
discovery never falls back to public candidates. Unknown custom routes remain
unscored; endpoints marked `NOT_READY` are excluded. Runtime policy metadata
records the cohort, thresholds, and inventory timestamp. Prices use cross-cloud
arithmetic averages.

`list()` accepts the same filters and retains effective catalog memberships.
Multiple groups require every group. Unrestricted public `selection()` preserves
the published feed.
See the [group rules and source documentation](../../../README.md#model-groups-and-selection).
