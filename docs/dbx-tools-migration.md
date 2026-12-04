# Migrating dbx-tools to the catalog-owned workspace APIs

`@dbx-tools/model` currently lists `/api/2.0/serving-endpoints`, normalizes the
endpoints, extracts capabilities and AI Gateway profiles, joins them to the
public catalog, and caches the result. `@dbx-tools/dbx-model-catalog` now owns
all of that behind its catalog client, with the same behavior in Node and Python, verified against the
shared fixtures in `fixtures/workspace-overlay`. This guide maps the current
dbx-tools calls to the catalog APIs so the companion dbx-tools change can delete
its copies.

The dependency runs one way: dbx-tools depends on the catalog package, and the
catalog package depends on no `@dbx-tools/*` package.

## Browser WebSocket transport migration

The browser export no longer discovers the Node-capable `pynect` and
`@chanx-js/client` peers. Existing HTTP, in-memory, published-catalog, and
workspace-enriched browser clients require no changes. A browser caller that
uses a `ws://` or `wss://` catalog source must pass an explicit browser-safe
`webSocketTransport`; without it, construction fails with an
`options.webSocketTransport` error.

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

Node callers keep the existing `ws://` behavior and optional-peer installation.

## What moves and what stays

Moves to the catalog package:

- Serving Endpoints listing (paged), normalization, and served-entity identities.
- Explicit capabilities (`function_calling`), task-derived type and modalities,
  family, state, description, display name, and AI Gateway quality, speed, and
  cost profiles.
- Exact public-record matching and the live-over-public overlay, with per-field
  provenance.
- The workspace cache: workspace identity plus hashed principal keys, five-minute
  refresh, seven-day stale-on-error, coalescing, persistence, and eviction.

Stays in dbx-tools:

- Fuzzy ranking and name resolution (`rankEndpoints`, `searchServingEndpoints`,
  `resolveModelId`, `DEFAULT_FUZZY_THRESHOLD`). The catalog matches identities
  exactly and never fuzzily.
- Model-class selection (`classifyEndpointClasses`, the `class` stamp) and
  `optimizeFor` routing.
- Request routing and protocol choice (`serviceNames` per protocol, the model
  client).
- Invocation probes: the embedding-dimension ping (`dimension`) and learned
  reasoning levels (`learnReasoningLevelsFromError`, `rememberReasoningLevels`).
  Catalog discovery is read-only and never invokes an endpoint.
- Local selection policy built on catalog data, such as
  `modelCatalogPolicyRecordFor` inheritance and `supportsToolsByFamily`
  defaults.

## Call mapping

Both languages have one entry point, `createModelCatalogClient(source?, options?)`
in Node and `create_model_catalog_client(source=None, *, ...)` in Python. Every
source (published, URL, file, in-memory catalog, and in Node the Python
catalog server over `ws://`) builds the same client, so the workspace options
work the same for each.

| dbx-tools today | Catalog API |
| --- | --- |
| `listServingEndpoints(client, host, { cacheIdentity, ttlMs })` (`model-catalog.ts`) | `createModelCatalogClient(undefined, { modelServingClient: workspaceClient, workspaceCache: { refreshAfterMs } })`, then `client.effectiveCatalog()`. `modelServingClient` also takes a `@databricks/sdk-modelserving` `ModelServingClient`, a `{ host, headers }` connection, or a connection generator. The principal comes from SCIM `Me` and is hashed automatically, so `cacheIdentity` goes away. |
| `listServingEndpointsUncached(client)` | `(await client.effectiveCatalog()).endpoints` on a client created with `workspaceCache: { persistent: false }`, for a session-only normalized listing. |
| `normalizeEndpoints(raw)` (`_ranking.ts`) | No direct replacement: normalization and the public join are internal. Pass the credentials dbx-tools already holds as a `{ host, headers }` connection or a generator, and the client lists, normalizes, and joins the endpoints itself. |
| `modelCatalogRecordFor(identity)` (`metadata.ts`) | `client.get(identity)` or `(await client.resolve(identity))?.record` on the effective client. Both match exactly, never fuzzily. |
| `refreshModelCatalog()` / `hydrateModelCatalog()` | `createModelCatalogClient()` loads the published catalog; `client.refreshWorkspace()` refreshes the workspace overlay and reports failures in its result. |
| `clearServingEndpointsCache(host, identity)` | `client.evictWorkspace()` (current workspace and principal). |
| `clearServingEndpointsCache()` | `client.evictWorkspace({ all: true })`. |
| `createMetadataCache` for endpoint listings (`metadata-cache.ts`) | The client's `workspaceCache` option: `{ cache: createPersistentWorkspaceCatalogCache() }` (Node) or `{ store }` with a Keyv store. Keep dbx-tools' cache only for data the catalog does not own, such as learned reasoning levels. |
| `modelRateLimitsFor`, `modelLatencyFor`, `modelRankingsFor`, `modelTemperatureSupportFor` | Read `rate_limits`, `latency`, `rankings`, and `capabilities.temperature` from the resolved effective record. The inheritance fallback stays in dbx-tools. |

## Imports removed in this release

This release removes the `connectModelCatalog` session wrapper and the
`@dbx-tools/dbx-model-catalog/snapshot` subpath. dbx-tools imports both today.

| dbx-tools today | Catalog API |
| --- | --- |
| `connectModelCatalog()`, then `session.client.catalog()`, `session.client.searchIndex()`, and `session.close()` (`packages/js/node/model/src/metadata.ts`) | `createModelCatalogClient()`, then `client.catalog()`, `client.searchIndex()`, and `client.close()` (or `await using`). The client is returned directly, with no `.client` wrapper. |
| `bundledModelCatalogIndex` from `@dbx-tools/dbx-model-catalog/snapshot` (the `fallback` in `metadata.ts` and tests in `node/model`, `shared/model`, and `shared/model-gateway`) | No equivalent. The npm package embeds no catalog snapshot. The closest supported form is a client over catalog files that the consumer commits as test fixtures: `createModelCatalogClient("<fixtures>/catalog.json")` reads the `search-index.json` beside it, or `createModelCatalogClient(catalog, { searchIndex })` takes parsed payloads. For a fallback when the download fails, keep the last downloaded payload in dbx-tools' own cache and build the client over it. |
| `bundledModelCatalogIndex.records.find(...)` | `(await client.list({ limit: null })).find(...)`. Client reads are asynchronous. |
| `bundledModelCatalogIndex.catalog`, `.searchIndex` | `await client.catalog()`, `await client.searchIndex()` |
| `createModelCatalogIndex(catalog, searchIndex)` and `index.matchAny(identities)` | `createModelCatalogClient(catalog, { searchIndex })`, then `client.resolve(identity)` for each identity until one matches. The index builder is internal. |
| `enrichLiveModels(index, liveEndpoints, identities)` | The `modelServingClient` option. The client lists and joins the endpoints itself. |

A test that used the bundled snapshot can load committed fixture files
instead. Copy a schema-v16 `catalog.json` and its `search-index.json` from the
published artifacts into the test's fixture directory:

```ts
import { createModelCatalogClient } from "@dbx-tools/dbx-model-catalog";

await using catalog = await createModelCatalogClient(new URL("./fixtures/catalog.json", import.meta.url));
const records = await catalog.list({ limit: null });
const aliased = records.find(record => record.aliases.length > 0);
```

## Reuse a cached public catalog

If dbx-tools keeps its own cache of the public catalog payload, build the
client over it and pass the SDK client plus a persistent overlay cache. The
Python form reads the same, apart from casing and async style:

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
const record = await client.get("databricks-gpt-6-3");
const accessible = await client.isAccessible("databricks-gpt-6-3");
const status = await client.workspaceStatus();
```

```py
from databricks.sdk import WorkspaceClient
from dbx_model_catalog import WorkspaceCacheOptions, create_model_catalog_client

workspace_client = WorkspaceClient(profile="my-profile")
catalog = create_model_catalog_client().catalog()

with create_model_catalog_client(
    catalog,
    model_serving_client=workspace_client,
    workspace_cache=WorkspaceCacheOptions(persistent=True),
) as client:
    record = client.get("databricks-gpt-6-3")
    accessible = client.is_accessible("databricks-gpt-6-3")
    status = client.workspace_status()
```

Python needs no search index argument because it builds the index from the
catalog. Python callers pass the same forms as `model_serving_client=` (a
`databricks.sdk.WorkspaceClient`, a `ModelServingConnection` or mapping, or a
zero-argument callable returning one). There is no adapter class in either
language.

## `ServingEndpointSummary` compatibility

`ServingEndpointSummary` (`shared/model/src/contracts.ts`) can be derived from
one effective endpoint and its effective record, where
`endpoint = effective.endpoints[name]` and `record = effective.catalog.models[name]`.
`record` is absent for an unmatched endpoint whose task maps to no catalog type
(see below); derive that summary from `endpoint` alone:

| Summary field | Source |
| --- | --- |
| `name` | `endpoint.name` (also the effective record id) |
| `displayName` | `record.name`: live display name or `display_name` tag, else the matched public name, else the endpoint name. Keep `toModelDisplayName` in dbx-tools if prettified fallbacks are still wanted. |
| `family` | `endpoint.family` (normalized `model_class`), else `record.family`. Any identity-based fallback stays in dbx-tools. |
| `task`, `state` | `endpoint.task`, `endpoint.state` |
| `description` | `record.description` (live description wins over public) |
| `supportsTools` | `record.capabilities.tools`: live `function_calling` wins, else public. `undefined` means unknown; any family default is dbx-tools policy. |
| `supportsStructuredOutput` | `record.capabilities.structured_output === true` |
| `profile` | `endpoint.profile` |
| `modelSource` | `endpoint.source`: `foundation`, `external`, or `custom`. Map `external` to `custom` while the summary keeps two values. |
| `modelServiceName` | The first `endpoint.identities` entry of kind `model_service`, else of kind `foundation_model` or `served_entity` |
| `serviceNames` | Stays in dbx-tools (protocol-keyed routing), built from `endpoint.identities` and `record.aliases` |
| `reasoningEfforts`, `defaultReasoningEffort` | `record.capabilities.reasoning` when `supported` is `true`: `effort` and `default_effort` |
| `catalog` | `record` for the enriched view, or the public record `publicCatalog.models[endpoint.match.id]` when only published facts are wanted |
| `class`, `dimension` | Stay in dbx-tools (classification and embedding probe) |

`endpoint.fields` records, per overlaid field, whether the value came from the
workspace, the public record, or a schema-required placeholder, so dbx-tools no
longer needs its own provenance tracking. `client.isAccessible(id)` is true only
for endpoints the workspace listed; public records stay searchable without an
access claim.

## Behavior differences to expect

- Matching is exact only: endpoint name, served entity, foundation model,
  external model, `provider/name`, and `system.ai.` model services,
  case-insensitively and then by normalized identity. Anything else is an
  unmatched workspace endpoint.
- An unmatched endpoint becomes a searchable record only when its task maps to a
  catalog type (for example `llm/v1/chat` or `agent/v1/responses`). One with no
  task or an unmapped task, such as a custom Unity Catalog model endpoint, is
  listed in `effective.endpoints` and `isAccessible` is true, but it has no
  record and is absent from list, filter, and search results. dbx-tools no longer
  sees such endpoints as `chat`.
- Absent capabilities stay unknown. The catalog never turns a missing
  `function_calling` into `false`, and never infers tools support from family.
- Unpublished endpoints (for example a private GPT 6.3) appear as sparse records
  keyed by the endpoint name, with workspace provenance and no invented
  provider, limits, or lifecycle facts.
- Refresh failures do not throw. The client serves a cached overlay as `stale`
  for up to seven days, or the public catalog with status `unavailable`.
- The embedding-dimension ping no longer runs during discovery. Call it from
  dbx-tools when a caller needs `dimension`.
