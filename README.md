# dbx-model-catalog

A model catalog for Databricks Model Serving that treats Databricks as the
source of truth, with Node and Python clients that can merge in the serving
endpoints your workspace exposes.

`dbx-model-catalog` publishes a normalized catalog of the AI models Databricks
supports. Each record combines identity, availability by cloud, pricing, token
limits, capabilities, lifecycle and retirement notices, leaderboard rankings,
and benchmarks, and cites the source of every field. The catalog is built from
public sources only and is published as JSON, a search index, and SQLite.

The Node package `@dbx-tools/dbx-model-catalog` and the Python package
`dbx-model-catalog` read the published catalog without credentials. Give either
client a Databricks connection and it also lists your workspace's serving
endpoints and merges them over the public records. Private and unpublished
models then appear in the same `get`, `search`, and `list` calls.

The project is maintained in
[`reggie-db/dbx-model-catalog`](https://github.com/reggie-db/dbx-model-catalog).
Browse the [catalog explorer](https://model-catalog.docs.dbx.tools/).

## Why Databricks is the source of truth

Provider datasets describe a model as its provider serves it. A Databricks
serving endpoint can differ: Databricks hosts open-weight models with its own
limits, and a workspace can expose models that public documentation doesn't
list yet. The catalog resolves every field in this order:

1. Live Unity Gateway model services from your workspace, when a client is
   given a workspace connection.
2. Live Serving Endpoints metadata from the same workspace. It fills fields the
   model service doesn't report.
3. Public Databricks documentation, including the supported-models page, the
   Foundation Model APIs limits page, pricing, and the retired-models policy.
4. Other public sources such as models.dev, for fields the documentation
   doesn't state. Provider limits apply only where Databricks delegates to the
   provider. The
   supported-models page states that context windows and maximum output tokens
   for OpenAI, Google Gemini, and Anthropic models match the provider's
   published values. The sync parses that statement on each refresh.

For example, Databricks documents only a maximum output of 8,192 tokens for
Llama 4 Maverick, so `databricks-llama-4-maverick` publishes
`"limits": { "output": 8192 }` and no context or input value. GPT-5.5 is an
OpenAI model, so `databricks-gpt-5-5` keeps the provider's context, input, and
output limits. A value that no trusted source documents is omitted from the
record. Treat a missing member as unknown, not as zero or unlimited.

## How the catalog fits with Databricks and dbx-tools

| Layer                                                          | Responsibility                                                                                                                                                          |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Databricks Model Serving                                       | Serves endpoints and owns authentication, access control, and the Serving Endpoints API.                                                                                |
| dbx-model-catalog                                              | Publishes the public catalog from public sources. Its Node and Python clients read that catalog and optionally merge one workspace's Serving Endpoints listing over it. |
| [dbx-tools](https://github.com/reggie-db/dbx-tools) `@dbx-tools/model` | Fuzzy model selection, model-class routing, protocol choice, protocol gateways, and invocation probes built on this catalog.                                    |

The catalog matches endpoint identities exactly and never invokes an endpoint.
Ranking a loose model name, choosing a protocol, and probing an endpoint stay in
dbx-tools. See [Migrating dbx-tools](docs/dbx-tools-migration.md) for the call
mapping.

## Read the public catalog

Install the client for your language:

```bash
bun add @dbx-tools/dbx-model-catalog
uv add dbx-model-catalog
```

With no arguments, the client loads the published catalog and makes no
workspace request. The Node and Python clients have the same methods and differ
only in casing and async style.

```ts
import { createModelCatalogClient } from "@dbx-tools/dbx-model-catalog";

await using client = await createModelCatalogClient();
const maverick = await client.get("databricks-llama-4-maverick");
const ranked = await client.search("reasoning model with tools", 5);
const chat = await client.list({ type: ["chat"], status: ["active"], limit: 10 });
```

```py
from dbx_model_catalog import create_model_catalog_client

with create_model_catalog_client() as client:
    maverick = client.get("databricks-llama-4-maverick")
    ranked = client.search("reasoning model with tools", 5)
    chat = client.list({"type": ["chat"], "status": ["active"], "limit": 10})
```

`get` and `resolve` match an id, alias, or normalized identity exactly. `search`
ranks records by text relevance combined with version, freshness, lifecycle,
leaderboard, and benchmark scores. `list` and `stream` apply filters and rank by
`query` when one is given. `workspaceStatus()` (Node) and `workspace_status()`
(Python) report `disabled` for a public-only client.

## Add your workspace's serving endpoints

Pass a Databricks SDK client as `modelServingClient` (Node) or
`model_serving_client` (Python). The SDK client keeps ownership of the host and
authentication, so build it the way your application already does, for example
from a configuration profile. Python needs the `workspace` extra:
`uv add "dbx-model-catalog[workspace]"`.

```ts
import { WorkspaceClient } from "@databricks/sdk-experimental";
import { createModelCatalogClient } from "@dbx-tools/dbx-model-catalog";

const workspaceClient = new WorkspaceClient({ profile: "my-profile" });
await using client = await createModelCatalogClient(undefined, { modelServingClient: workspaceClient });

const terra = await client.get("databricks-gpt-6-1-terra");
const accessible = await client.isAccessible("databricks-gpt-6-1-terra");
const status = await client.workspaceStatus();
```

```py
from databricks.sdk import WorkspaceClient
from dbx_model_catalog import create_model_catalog_client

workspace_client = WorkspaceClient(profile="my-profile")
with create_model_catalog_client(model_serving_client=workspace_client) as client:
    terra = client.get("databricks-gpt-6-1-terra")
    accessible = client.is_accessible("databricks-gpt-6-1-terra")
    status = client.workspace_status()
```

On the first read, the client does the following:

1. Lists `GET /api/2.0/serving-endpoints` and the Unity Gateway model services
   in `system.ai` (`GET /api/2.1/unity-catalog/model-services?parent=schemas/system.ai&view=FULL`),
   following `next_page_token` until it reads every page of each. Both are
   always listed. If the model services listing fails, for example because
   Unity Gateway is unavailable, the refresh continues with Serving Endpoints
   only.
2. Normalizes each endpoint's task, state, served entities, foundation or
   external model, family, explicit function-calling capability, and AI Gateway
   quality, speed, and cost profile. Each model service becomes an endpoint with
   `kind: "model_service"`, named by its three-part name (for example
   `system.ai.gemini-4-neon`), with its supported API types, function-calling,
   image-input, and reasoning capabilities, and its routing destinations as
   identities.
3. Matches each endpoint to a public record by exact identity and merges live
   values over public values. When a model service and a serving endpoint
   describe the same model, each field takes the model service value first,
   then the serving endpoint value, then the public value. Two serving
   endpoints for one model stay separate deployments. Fields no endpoint
   reports keep the public value and its sources.
4. Adds a record for each unmatched endpoint whose task maps to a catalog type.
   A workspace that exposes `databricks-gpt-6-1-terra` before the public
   documentation lists it returns that model from `get`, `search`, and `list`,
   keyed by its invocable endpoint name.
5. Marks every listed endpoint accessible. Public records without an endpoint
   stay searchable for reference, and `isAccessible` returns `false` for them.
6. Reports the refresh state in `workspaceStatus()` / `workspace_status()`:
   `disabled`, `current`, `stale`, or `unavailable`.

An endpoint with no task, or a task with no catalog type, such as a custom Unity
Catalog model endpoint, stays addressable: it appears in the effective catalog's
`endpoints` and `isAccessible` returns `true`. It gets no record, because any
type would be invented, so it's absent from `get`, `search`, and `list`.

Workspace enrichment is read-only. It calls the Serving Endpoints and model
services listings and the SCIM `Me` lookup used for cache isolation, and it doesn't invoke any
endpoint. A failed refresh doesn't throw. The client serves its last overlay as
`stale` or falls back to the public catalog as `unavailable`. GitHub Actions
never needs workspace credentials, because published artifacts contain public
data only.

`modelServingClient` accepts one of these forms:

| Form                                                   | Node | Python | Notes                                                                      |
| ------------------------------------------------------ | ---- | ------ | -------------------------------------------------------------------------- |
| `@databricks/sdk-experimental` `WorkspaceClient`       | Yes  |        | Reuses the SDK's host, authentication, and transport.                      |
| `@databricks/sdk-modelserving/v1` `ModelServingClient` | Yes  |        | Exposes no host or principal, so the overlay is cached for the session only. |
| `databricks.sdk.WorkspaceClient`                       |      | Yes    | Reuses the SDK's host and authentication.                                  |
| `{ host, headers }` / `ModelServingConnection`         | Yes  | Yes    | `host` is a bare host or a workspace URL. Headers are never cached.        |
| Function returning a connection                        | Yes  | Yes    | Called once per refresh attempt, so refreshed credentials take effect.     |

The browser entry point, `@dbx-tools/dbx-model-catalog/browser`, accepts only
connections and functions and keeps overlays in memory. An unsupported value
fails before any request. The clients never resolve profiles or stored
credentials themselves. Both SDK shapes are typed structurally, so neither
package has a Databricks SDK runtime dependency.

## Common workflows

### Pass credentials you already hold

Use a connection when your code already has a host and a token, for example a
short-lived token issued for the current request:

```ts
import { createModelCatalogClient } from "@dbx-tools/dbx-model-catalog";

await using client = await createModelCatalogClient(undefined, {
  modelServingClient: {
    host: process.env.DATABRICKS_HOST!,
    headers: { Authorization: `Bearer ${process.env.DATABRICKS_TOKEN}` },
  },
});
const tools = await client.list({ capability: ["tools"], limit: null });
```

```py
import os
from dbx_model_catalog import ModelServingConnection, create_model_catalog_client

with create_model_catalog_client(
    model_serving_client=ModelServingConnection(
        host=os.environ["DATABRICKS_HOST"],
        headers={"Authorization": f"Bearer {os.environ['DATABRICKS_TOKEN']}"},
    ),
) as client:
    tools = client.list({"capability": ["tools"], "limit": None})
```

For credentials that expire during a long-lived process, pass a function that
returns the current connection instead.

### Check endpoint access and field provenance

The effective catalog reports which public record each endpoint matched and
where each overlaid value came from:

```ts
import { WorkspaceClient } from "@databricks/sdk-experimental";
import { createModelCatalogClient } from "@dbx-tools/dbx-model-catalog";

await using client = await createModelCatalogClient(undefined, {
  modelServingClient: new WorkspaceClient({ profile: "my-profile" }),
});
const effective = await client.effectiveCatalog();
for (const [name, endpoint] of Object.entries(effective.endpoints)) {
  console.log(name, endpoint.match?.id, endpoint.fields);
}
console.log(effective.workspace.status, effective.workspace.persistent);
```

```py
from databricks.sdk import WorkspaceClient
from dbx_model_catalog import create_model_catalog_client

with create_model_catalog_client(model_serving_client=WorkspaceClient(profile="my-profile")) as client:
    effective = client.effective_catalog()
    for name, endpoint in effective.endpoints.items():
        print(name, endpoint.match and endpoint.match.id, endpoint.fields)
    print(effective.workspace.status, effective.workspace.persistent)
```

### Load the catalog from another source

The first argument to `createModelCatalogClient` or
`create_model_catalog_client` selects the public catalog source. Every source
builds the same client, so workspace enrichment works with each of them.

| Source                          | Loads                                                                                      |
| ------------------------------- | ------------------------------------------------------------------------------------------ |
| None                            | The published catalog, or the file named by `DBX_MODEL_CATALOG_PATH`                       |
| `https://.../catalog.json`      | That catalog. Node also reads the `search-index.json` beside it.                           |
| A file path                     | That file. Node also reads the `search-index.json` beside it. Python also reads Brotli.    |
| A `ModelCatalog` value          | That catalog. Node needs its search index as the `searchIndex` option.                     |
| `ws://` or `wss://` URL (Node)  | The catalog and search index from the Python catalog server                                |
| `ws://` or `wss://` URL (browser) | The same payload through an explicit browser-safe `webSocketTransport` adapter            |

The package READMEs cover every source, the browser entry point, and cache
options: [Node](packages/js/client/README.md) and
[Python](packages/py/core/README.md).

### Query the published files without a client

Download the JSON catalog or the SQLite database directly:

```bash
curl -fsSL https://raw.githubusercontent.com/reggie-db/dbx-model-catalog/main/packages/js/web/catalog/v23/catalog.json \
  -o catalog.json
curl -fsSL https://raw.githubusercontent.com/reggie-db/dbx-model-catalog/main/packages/js/web/catalog/v23/catalog.sqlite \
  -o catalog.sqlite
sqlite3 catalog.sqlite "SELECT id, name FROM models WHERE status = 'active' ORDER BY name"
```

The browser entry point exports the published URLs and the catalog parser for
code that reads the file directly:

```ts
import { PUBLISHED_CATALOG_URL, parseModelCatalog } from "@dbx-tools/dbx-model-catalog/browser";

const response = await fetch(PUBLISHED_CATALOG_URL);
if (!response.ok) throw new Error(`Catalog request failed: ${response.status}`);
const catalog = parseModelCatalog(await response.json());
const active = Object.entries(catalog.models).filter(([, model]) => model.status === "active");
```

### Run the catalog explorer

Run the published static explorer image:

```bash
docker run --rm -p 8080:8080 ghcr.io/reggie-db/dbx-model-catalog:latest
```

Open <http://localhost:8080>. The browser fetches the schema-v23 catalog and
search index from the repository's `main` branch at runtime. See
[Catalog explorer and WebSocket server](#catalog-explorer-and-websocket-server)
for the local server and container options.

## How the public and workspace sources combine

The scheduled publication reads public sources only. Workspace data enters at
runtime, inside the client that holds the connection.

```mermaid
flowchart LR
  subgraph public["Public sources"]
    docs["Databricks supported-models pages (AWS, Azure, GCP)"]
    limitsPage["Databricks Foundation Model APIs limits page"]
    pricing["Databricks pricing pages"]
    retired["Databricks retired-models policy"]
    modelsdev["models.dev"]
    arena["LM Arena dataset"]
    livebench["LiveBench"]
    latency["Latency benchmark"]
    openrouter["OpenRouter metadata and optional Data API"]
  end
  public --> action["refresh-catalog.yml scheduled GitHub Action, no workspace credentials"]
  action --> artifacts["Schema v23 catalog.json, search-index.json, and catalog.sqlite on main"]
  artifacts --> download["Client download: Node, Python, or explorer"]
  download --> baseline["Public catalog"]
  endpoints["Your workspace: GET /api/2.0/serving-endpoints"] -->|"optional modelServingClient"| overlay["Workspace overlay, cached per workspace and principal"]
  baseline --> effective["Effective catalog"]
  overlay --> effective
```

## Published artifacts

Each schema version is published in its own directory under
`packages/js/web/catalog/v<schema_version>/`, so clients can stay on a
compatible schema while a newer one coexists. The root files are aliases for the
latest publication.

| Artifact                 | URL                                                                                                              |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| Schema registry          | <https://raw.githubusercontent.com/reggie-db/dbx-model-catalog/main/packages/js/web/catalog/index.json>           |
| Schema v23 JSON          | <https://raw.githubusercontent.com/reggie-db/dbx-model-catalog/main/packages/js/web/catalog/v23/catalog.json>     |
| Schema v23 search index  | <https://raw.githubusercontent.com/reggie-db/dbx-model-catalog/main/packages/js/web/catalog/v23/search-index.json> |
| Schema v23 SQLite        | <https://raw.githubusercontent.com/reggie-db/dbx-model-catalog/main/packages/js/web/catalog/v23/catalog.sqlite>   |
| Schema v23 selection     | <https://raw.githubusercontent.com/reggie-db/dbx-model-catalog/main/packages/js/web/catalog/v23/selection.json> |
| Latest JSON alias        | <https://raw.githubusercontent.com/reggie-db/dbx-model-catalog/main/packages/js/web/catalog.json>                 |

Raw GitHub URLs don't require GitHub API authentication. The catalog has this
top-level shape:

```json
{
  "schema_version": 19,
  "updated_at": "2026-12-03T18:16:40Z",
  "models": {
    "databricks-model-id": {
      "name": "Model name",
      "status": "active",
      "availability": {},
      "average_price": {},
      "sources": {}
    }
  }
}
```

`updated_at` is the latest source-fetch timestamp the catalog represents.
Consumers must check `schema_version`. The JSON Schema is
`packages/py/core/src/dbx_model_catalog/schema/model-catalog.schema.json`.

The SQLite database has normalized `models`, `availability`, `rankings`,
`benchmarks`, and `search_documents` tables. `model_search` is an FTS5 index
built from the same search documents the clients use.

## Source precedence and token limits

Descriptions come from the model's section of the Databricks supported-models
page. When sources disagree on another field, Databricks documentation wins over
provider datasets such as models.dev.

`limits` is built one member at a time, and every member is optional:

```mermaid
flowchart TD
  member["Each limits member: context, input, output"] --> documented{"Does Databricks document this member for the model?"}
  documented -->|"context: stated in the model's description"| databricks["Publish the Databricks value"]
  documented -->|"output: maximum-output-token table on the limits page"| databricks
  documented -->|"No, or the member is input"| delegated{"Is the publisher family named in the supported-models delegation statement?"}
  delegated -->|No| omit["Omit the member"]
  delegated -->|"Yes: OpenAI, Anthropic, or Google Gemini"| openWeight{"Is the model open-weight, such as Gemma or GPT OSS?"}
  openWeight -->|Yes| omit
  openWeight -->|No| provider{"Does models.dev have a positive value?"}
  provider -->|No| omit
  provider -->|Yes| delegatedValue["Publish the provider value"]
  delegatedValue --> inputCheck{"Is it input, and greater than the published context?"}
  inputCheck -->|Yes| omit
  inputCheck -->|No| keep["Keep the provider value"]
  databricks --> cite["sources['limits.member'] cites the Databricks page"]
  keep --> citeBoth["sources['limits.member'] cites models.dev and the supported-models page"]
  omit --> none["No limits.member value and no sources entry"]
```

- `limits.output` comes from the Databricks maximum-output-token tables on the
  [limits page](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/limits).
  ITPM and OTPM values are per-minute quotas and appear only in `rate_limits`.
- `limits.context` comes from an explicit value in the model's Databricks
  description, such as "a 128K token context window".
- Databricks documents no input limit, so `limits.input` comes only from a
  delegated provider value. The catalog doesn't compute input as context minus
  output.
- Models from OpenAI, Anthropic, and Google Gemini take the matched models.dev
  `context`, `input`, and `output` values that exist, unless Databricks
  documents a different value. Open-weight models from these publishers are
  hosted by Databricks and use only Databricks values.
- Models from other publishers get only Databricks-documented members.

`sources["limits.context"]`, `sources["limits.input"]`, and
`sources["limits.output"]` cite each published member, and `sources["limits"]`
is their deduplicated union. An omitted member has no source entry. For
example:

```json
{
  "databricks-llama-4-maverick": {
    "limits": { "output": 8192 },
    "sources": {
      "limits.output": [
        {
          "label": "Databricks output-token limit documentation",
          "url": "https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/limits#maximum-output-tokens-for-open-models"
        }
      ],
      "limits": [
        {
          "label": "Databricks output-token limit documentation",
          "url": "https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/limits#maximum-output-tokens-for-open-models"
        }
      ]
    }
  },
  "databricks-gpt-5-5": {
    "limits": { "context": 1050000, "input": 922000, "output": 128000 },
    "sources": {
      "limits.context": [
        { "label": "models.dev", "url": "https://models.dev/models/openai/gpt-5.5" },
        {
          "label": "Databricks supported-models documentation",
          "url": "https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models"
        }
      ]
    }
  }
}
```

`limits.input`, `limits.output`, and `limits` for GPT-5.5 cite the same two
sources. With a workspace connection, a value the endpoint reports overrides the
public value, and the endpoint's `fields` entry records `workspace` as its
origin.

## Workspace connections, caching, and refresh

The client normalizes `modelServingClient` once. Each refresh attempt then
resolves a host, headers, and principal from it, derives a workspace identity,
and selects a cache:

```mermaid
flowchart TD
  option["modelServingClient or model_serving_client"] --> form{"Which form?"}
  form -->|"SDK WorkspaceClient"| sdkHost["Host and authentication headers from the SDK configuration"]
  form -->|"host and headers connection"| connHost["Host and headers as supplied"]
  form -->|"Function returning a connection"| genHost["Call once per refresh attempt for host and headers"]
  form -->|"Node ModelServingClient"| noHost["No host and no principal"]
  form -->|"Anything else"| reject["Error before any request"]
  sdkHost --> identity{"Workspace identity"}
  connHost --> identity
  genHost --> identity
  identity -->|"X-Databricks-Org-Id or X-Databricks-Workspace-Id header"| byHeader["id: header value"]
  identity -->|"Azure adb-ID.N.azuredatabricks.net, GCP ID.N.gcp.databricks.com, or o=ID query"| byHost["id: parsed workspace ID"]
  identity -->|Otherwise| byName["host: lowercase host plus any non-root path"]
  byHeader --> principal{"Does SCIM Me return an id or userName?"}
  byHost --> principal
  byName --> principal
  principal -->|Yes| shared["Shared key: workspace, contract version, SHA-256 of principal"]
  principal -->|No| session["Session-only memory cache"]
  noHost --> session
  shared --> store["Node: keyv-file in the user cache directory. Python: diskcache. Browser: memory."]
  store --> refresh["Refresh after 5 minutes. On failure, serve the last overlay as stale for up to 7 days, else unavailable."]
  session --> refresh
```

- The cache key combines the workspace identity, the effective-contract version,
  and a SHA-256 hash of the principal's SCIM `id` (or `userName`). Two users of
  one workspace get separate overlays.
- The cache stores the normalized endpoint inventory only. Headers, tokens, and
  the principal aren't stored.
- Reads are lazy. The first read lists the endpoints, and later reads refresh at
  most every five minutes. Concurrent reads share one request.
- `workspaceStatus().persistent` (`workspace_status().persistent`) is `true`
  only when the overlay is in the shared persistent store.
- `refreshWorkspace()` forces a refresh and reports failures in its result.
  `evictWorkspace()` drops the overlay for the current workspace and principal,
  and `evictWorkspace({ all: true })` drops every cached overlay.

The Node `workspaceCache` option and the Python `WorkspaceCacheOptions` change
the refresh interval, stale limit, cache location, and persistence. The Python
client also caches the published catalog download for one hour.

## Effective catalog contract

`catalog()` returns the merged schema-v23 `ModelCatalog`, keyed by invocable
endpoint name for workspace records. `effectiveCatalog()` (Node) and
`effective_catalog()` (Python) return the runtime envelope. These types are not
part of the published artifacts.

| Type                    | Contents                                                                                                                                                                          |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EffectiveModelCatalog` | `contract_version`, the merged `catalog`, the `workspace` refresh state, and `endpoints`, every accessible endpoint keyed by name.                                                |
| `WorkspaceRefresh`      | `status` (`disabled`, `current`, `stale`, or `unavailable`), the normalized `workspace` identity, `persistent`, `refreshed_at`, `attempted_at`, `age_seconds`, and `error`.       |
| `EffectiveEndpoint`     | `name`, `display_name`, `description`, `task`, mapped `type` and `modalities`, `state`, `source` (`foundation`, `external`, or `custom`), `family`, `capabilities`, AI Gateway `profile`, `identities`, the public record it `match`ed, and `fields`. |
| `FieldOrigin`           | The origin of each overlaid field in `fields`: `workspace`, `public`, or `placeholder`.                                                                                           |

An unmatched endpoint record omits unknown optional fields. Values the schema
requires but the endpoint can't supply, such as `status` and `description`, are
marked `placeholder` and mean "not known". Absent capabilities stay unknown and
never become `false`.

## Catalog explorer and WebSocket server

Start the local server and explorer:

```bash
bun run serve
```

The server listens on `http://127.0.0.1:8787`. It serves the explorer, the
Python client over Pynect WebSocket channels at `/ws/models`, MCP at `/mcp/`,
`/health`, `/asyncapi`, and `/asyncapi.json`. The local explorer connects to it with a
`ws://` source. Static builds fetch the published files from GitHub, and search,
sorting, and filtering run in the browser.

The Node client reads from the same server with a `ws://` or `wss://` source.
This transport needs the optional peers `pynect` and `@chanx-js/client`, which
the default client doesn't install. Without them, the client fails with an error
that names the packages to install. The transport needs `pynect` 1.2 or later 1.x
and `@chanx-js/client` 201.

```ts
import { createModelCatalogClient } from "@dbx-tools/dbx-model-catalog";

await using client = await createModelCatalogClient("ws://127.0.0.1:8787");
const matches = await client.list({ query: "gpt", limit: 10 });
```

The browser entry does not import the Node transport or its optional peers.
Browser WebSocket callers pass a browser-safe adapter explicitly:

```ts
import {
  type BrowserWebSocketCatalogTransport,
  createModelCatalogClient,
} from "@dbx-tools/dbx-model-catalog/browser";

declare const webSocketTransport: BrowserWebSocketCatalogTransport;
await using client = await createModelCatalogClient("ws://127.0.0.1:8787", {
  webSocketTransport,
});
```

The client downloads the catalog and search index once, then serves them
locally, so `modelServingClient` enrichment works the same way. Set
`DBX_MODEL_CATALOG_PATH` to serve a local JSON artifact instead of the published
catalog.

MCP clients can connect to `http://127.0.0.1:8787/mcp/` over Streamable HTTP
(keep the trailing slash). The read-only `search_models` tool takes the same
filters as `list` and returns a short summary of each match, without sources,
rankings, or evidence. It returns 10 models by default and at most 25. The
endpoint accepts only loopback hosts.

In the explorer, the URL hash encodes search, filters, sorting, and the open
model and detail tab, so a copied URL restores the view. Model details separate
the overview, evaluations, and pricing. Evaluation tables show publication dates
and report a shared reasoning variant once, retaining row-level variants when
they differ. The JSON action shows the complete record. Column visibility,
order, and widths are saved in local browser storage.

### Static explorer container

The container image serves only the compiled explorer from an unprivileged Bun
static server, with `/healthz` for health checks. It contains no catalog
artifacts. The workflow also publishes immutable `sha-<commit>` tags and smoke
tests the published image on Linux. Build and run the image on Linux amd64:

```bash
bun run container:build
bun run container:run
```

`container:run` and `container:smoke` fail immediately on macOS, before building,
pulling, or starting a container. The amd64 Bun runtime crashes under Mac
emulation. Use `bun run serve` for local development on macOS; run container
checks on a native Linux amd64 host.

`DBX_MODEL_CATALOG_HEAD_HTML` injects trusted head markup, such as an analytics
script, without rebuilding the image. It accepts a raw head fragment, a script
URL (wrapped in a deferred script element), or a JSON array of values. Values
are inserted verbatim, so set it only from trusted deployment configuration.

```bash
DBX_MODEL_CATALOG_HEAD_HTML=https://analytics.example.com/script.js \
  bun run container:run
```

The repository also provides these container scripts:

- `bun run container:smoke` builds the image, checks `/healthz`, verifies head
  injection, and confirms that catalog payloads are absent.
- `bun run container:publish` publishes with Buildx, provenance, and an SBOM.
- `bun run container:verify` reads the registry manifest anonymously and checks
  the runtime user, port, command, health check, and optional expected revision.

Override `CONTAINER_IMAGE`, `CONTAINER_PORT`, or `CONTAINER_PLATFORM` when
needed. `NPM_CONFIG_REGISTRY` and `CONTAINER_ADD_HOST` are opt-in and have no
repository default.

## Catalog publication

`.github/workflows/refresh-catalog.yml` runs on a schedule (`17 6 */3 * *`) and
can be started manually. Each run:

1. Fetches every configured public source with `--refresh`.
2. Normalizes and validates the complete catalog.
3. Builds and validates the JSON catalog, selection feed, search index, and SQLite database.
4. Publishes the latest aliases and the current `catalog/v<schema_version>/`
   directory, and updates `catalog/index.json` without deleting older schema
   directories.
5. Commits the generated artifacts when data changed.

`refresh-catalog.yml` is the only workflow that regenerates catalog data.
`check.yml` validates the committed artifacts, and `release.yml` packages them.
Neither runs the sync.

The workflow passes its scoped `github.token` as `GITHUB_TOKEN`. The sync sends
it only to `api.github.com` requests, such as LiveBench release discovery, which
avoids the anonymous shared-runner rate limit. It falls back to `GH_TOKEN`.
`HF_TOKEN` is an optional Actions secret for authenticated Hugging Face
requests. The workflow has no Databricks host, profile, or token and doesn't
call the Serving Endpoints API. If a required source fails, the run stops before
it commits anything. Optional OpenRouter source failures appear in selection
source status and leave their evidence unavailable.

Model discovery accepts both the older `h2`/paragraph layout and the current
`h3`/list-item layout of the supported-models pages. It rejects empty cloud
inventories and metadata whose endpoint or service identity was overwritten or
left unassigned. Before replacing existing artifacts, publication also rejects
a drop of more than 25% in non-retired models for any cloud. Inspect source and
parser changes before accepting a bulk removal; generate into a separate output
directory to review intentional removals without replacing the published files.

Run the same publication locally:

```bash
bun run sync --refresh --output-directory packages/js/web
```

`bun run catalog:publish` writes to the same directory but reuses cached source
responses.

### Unity Gateway access

Some Databricks models are queryable only through Unity Gateway. Their
`databricks-*` serving endpoint can still be listed, but it rejects queries with
a 403. When the supported-models documentation says a deployment is reachable
only through Unity Gateway, the sync publishes its `service_name` and no
`endpoint_name` for that cloud:

```json
"availability": {
  "aws": {
    "status": "active",
    "serving_modes": ["pay_per_token"],
    "service_name": "system.ai.gemini-4-neon",
    "requirements": ["This model is available only through Unity Gateway. ..."]
  }
}
```

A deployment with an `endpoint_name` can be called directly or through Unity
Gateway with its `service_name`. A deployment with only a `service_name` must
go through Unity Gateway. The documented endpoint name stays in `aliases`, so
`resolve("databricks-gemini-4-neon")` still finds the record, and the original
text stays in `requirements`. `catalog.sqlite` stores both names in the
`availability` table's `service_name` and `endpoint_name` columns.

With a workspace connection, the documentation wins over the Serving Endpoints
listing: a listed serving endpoint named like a gateway-only record's documented
name is dropped, and the workspace's Unity Gateway model service is the
invocable entry. Endpoints that serve the model under another name, such as a
provisioned-throughput endpoint, are kept.

### Serving endpoint to model service links

In the effective catalog, each matched `serving_endpoint` entry can carry
`model_service: { name, api_types }`: the listed Unity Gateway model service
matched to the same public record, with that service's supported API types. The
link uses the matched record id, never names alone, so a serving endpoint whose
served entity is a legacy name (for example `databricks-meta-llama-3-3-70b-instruct`
serving `system.ai.llama_v3_3_70b_instruct`) still links to
`system.ai.meta-llama-3-3-70b-instruct`. The field is absent on model-service
entries and when no listed service matches.

### Documented request limits

Two capability fields state request limits before a request is sent. Each
value comes only from documentation that states it, with provenance under
`sources["capabilities.forced_tool_choice"]` and
`sources["capabilities.reasoning.mode"]`. Each field is absent when no source
states it.

- `capabilities.forced_tool_choice`: whether a request can force a tool call
  (`tool_choice` `required`, `any`, or a named tool). It is `false` when a
  Databricks page says forcing is rejected, or when the provider documents
  that forced tool calls fail while thinking is on (Anthropic's extended
  thinking documentation) and Databricks documents that the model's thinking
  can't be disabled. A documented `false` is final. Otherwise
  [probe results](#forced-tool-choice-per-api) decide it, and without them it
  comes from modelparams.dev `tool_choice` values, which only say the
  parameter is accepted.
- `capabilities.reasoning.mode`: `adaptive` (Anthropic `thinking.type: adaptive`
  with `output_config.effort`; enabled thinking with `budget_tokens` is rejected
  or deprecated), `budget` (`thinking.type: enabled` with `budget_tokens`), or
  `effort` (an effort parameter such as `reasoning_effort`, with no thinking
  object). It comes from the Databricks "Query reasoning models" table, then
  the supported-models text, then unambiguous modelparams.dev `thinking.type`
  values.

### Forced tool choice per API

`capabilities.forced_tool_choice_by_api` maps each probed Unity Gateway
Responses API type to how it handles a request that forces a tool call:

```json
"forced_tool_choice_by_api": {
  "codex/v1/responses": "ignored",
  "mlflow/v1/responses": "supported"
}
```

- `supported`: every sample called the forced tool.
- `rejected`: the request failed with a 4xx error naming `tool_choice`.
- `ignored`: the request succeeded without the forced call, for example by
  returning text until the output cap.

An API is absent when it wasn't probed or a probe failed for another reason.
With probe results, `capabilities.forced_tool_choice` is the summary: `false`
when any probed API rejects or ignores a forced call, and `true` when every
probed API supports it. Both fields cite the probe under `sources`. Both are
absent when neither the documentation nor a probe settles the value.

The values come from live probes because some models ignore a forced choice
silently, and documentation and model databases such as LiteLLM, OpenRouter,
and models.dev only say whether `tool_choice` is accepted. Only the Responses
API types are probed: `mlflow/v1/responses` for every `system.ai` chat model
service, even one that lists only Chat Completions, and `codex/v1/responses`
and `openai/v1/responses` where the service lists them. Model services whose
documented `forced_tool_choice` is `false` are skipped.

`bun run probe:tool-choice` runs the probes with Databricks CLI authentication
(`DATABRICKS_CONFIG_PROFILE` selects the profile). It does nothing when the
results are younger than 7 days, and `bun run release` runs it unless
`--no-live-tests` is passed. `--only <model service>` probes one service
regardless, and keeps the other results. A probe that fails keeps the
service's previous result; rate-limited and unavailable requests retry after
15, 30, 60, 120, and 240 seconds, or longer when the gateway sends
`Retry-After`.

Each probe sends "Hi, how are you today?" with one function tool and an output
cap of 600 tokens. It forces the call two ways: with `tool_choice: "required"`
and with the named tool. Each probe repeats up to three times, because models
are nondeterministic. It writes
`packages/py/sync/src/dbx_model_catalog_sync/data/forced-tool-choice-probes.json`,
which records the cloud but not the workspace. The catalog build publishes that
committed file, so publication never calls a workspace.

### Model tiers and selection

Schema v19 added four overlapping **model tiers**, task-pattern guidance
and a versioned `selection.json` feed. Schema v20 added a
`unity_gateway` availability field; schema v21 replaces it by publishing no
`endpoint_name` for gateway-only deployments (see
[Unity Gateway access](#unity-gateway-access)). Schema v22 adds
`capabilities.forced_tool_choice` and `capabilities.reasoning.mode` (see
[Documented request limits](#documented-request-limits)), and schema v23 adds
`capabilities.forced_tool_choice_by_api` (see
[Forced tool choice per API](#forced-tool-choice-per-api)). Schema v15 through
v22 artifacts remain unchanged. The catalog no longer computes invocation
routes; callers such as dbx-tools choose routes from these facts.
Filter with `tier`; memberships are published in `tiers`.

| Tier | Choose it for | Reproducible membership |
| --- | --- | --- |
| `frontier` | Difficult architecture, diagnosis and critical review; quality first | At least the upper-quartile Artificial Analysis intelligence score |
| `advanced` | Everyday investigation, implementation, analysis and verification | At least the median Artificial Analysis intelligence score; includes Frontier |
| `fast` | Low latency among models capable of completing the whole task | Fastest quartile of comparable exact-model latency measurements |
| `economy` | Explicitly bounded work with clear completion criteria | Cheapest quartile of average standard Databricks reference request costs |

Only active, documented Databricks chat models with an active serving identity
influence the thresholds. Tiers overlap and are global across clouds. Coding,
agentic coding, documents, design and reasoning benchmarks remain source-qualified
evidence; they do not create extra tiers or imply document-creation quality.
Reasoning effort is a separate supported model setting, not a tier.

#### Comparing capability (schema 19, policy 2, capability revision 1)

Only intelligence thresholds carry `values.capability_level`. Larger levels are
stronger. A usable, scored intelligence observation carries the highest public
floor it meets in `metadata.capability_level`, or 0 for a measured score below
all floors. Compare levels only within the same `capability_revision`. A tie is
not an upgrade. Missing, unusable or unversioned evidence (including earlier
feeds) is unknown, not 0. These optional numeric keys use the existing metadata
maps so schema 19 readers can still parse the feed. No picker IDs changed.

For OpenCode, combine allowed routes by canonical public ID once, then run
selection on that inventory. `scope`, `candidate_ids`, `evaluated_at`, threshold
cohorts and `policy_version` describe the filter calculation. Restricted tiers
can change, but the public level on evidence does not. Compare strictly (`>`)
to upgrade and inclusively (`>=`) to enforce a floor on every fallback. Never
infer access from a public score. For example, GPT-5.4 Nano alone can receive
fallback Frontier and Advanced, stale Fast and measured Economy, but has no
measured capability in the December 19 snapshot. Adding GPT-6.3 Astra (level 2)
does not make Nano comparable. Explicit tier filters still work in both pools.

Each `selection.definitions` entry has a concise `description` and a `use_cases`
array of representative task patterns. These describe scope, ambiguity and
verification needs rather than broad domains such as "coding". For example,
open-ended backlog cleanup fits Advanced guidance; archiving specified tasks
with explicit completion criteria fits Economy guidance. A request that only
references a task or issue, such as "take a crack at TASK-2", fits Advanced
guidance until its content establishes a narrower scope. Fast membership alone
does not establish sufficient task capability. Use cases are non-exhaustive
guidance, not additional membership rules or model capability guarantees.

The Python `TierDefinition` and generated TypeScript `TierDefinition` expose
`use_cases`; `TierDefinitionSchema` validates it. Entries must be nonblank
strings. Older definitions without the field parse with an empty array. Routing
consumers must explicitly include definitions and their use cases in their
selection payload to use this guidance; the catalog never invokes a router.

```ts
import { createModelCatalogClient } from "@dbx-tools/dbx-model-catalog";

await using client = await createModelCatalogClient();
const feed = await client.selection({ tier: ["advanced"], cloud: "aws" });
const codingFrontier = await client.list({ tier: ["frontier"], task: ["coding"] });
```

```python
from dbx_model_catalog import create_model_catalog_client

with create_model_catalog_client() as client:
    feed = client.selection({"tier": ["advanced"], "cloud": "aws"})
```

```bash
bun run dbx-model-catalog selection --tier advanced --cloud aws --url packages/js/web/catalog.json
```

`selection()` defaults to all active candidates without the list API's 50-model
limit. Unrestricted selection retains the published memberships. A workspace
connection transparently recomputes every tier from its discovered routes,
excluding endpoints marked `NOT_READY`. Unknown or ambiguous custom routes
remain discoverable without inherited scores or tier memberships.

Candidate filters (`id`, `family`, `publisher`, `type`, `task`, `capability`,
`cloud`, and `query`) apply before thresholds are calculated. The `tier` filter
and `limit` apply afterward; multiple tiers require every tier. ID allowlists
accept documented services, endpoint aliases and provider identities. Repeated
routes for one public model count once. An empty inventory gives an empty
selection. `list()` filters the effective catalog's published memberships.

Runtime metadata records `scope: "available"`, eligible canonical `candidate_ids`
and `evaluated_at`. Rules, sample counts, thresholds and reasons describe that
candidate pool. Public artifacts remain independent of workspace credentials.
Documented `system.ai.*` services are canonical; `databricks-*` aliases remain
valid for lookup and existing links.

Quartiles use inclusive linear interpolation, with ties at the cutoff included.
Economy reference cost uses 3,000 uncached input tokens and 1,000 output tokens,
using complete standard Databricks USD token rates and the applicable context
length. Each model uses the arithmetic mean across its active documented clouds,
including when a cloud filter restricts candidate availability. Missing,
partial, priority-only and hourly prices are excluded, never treated as zero.
Original cloud rates remain available. Cost comparisons use a published relative
tolerance of `1e-12`. OpenRouter prices do not replace Databricks prices.

Fast prefers observations within 90 days. If none are recent, it uses each
model/metric's latest valid historical measurement with `basis: "stale"`.
Future observations and observations predating release are excluded. If an
entire tier lacks usable measurements, the shared ordered fallback policy
keeps it populated: Frontier uses all eligible models, Advanced uses Frontier,
Economy uses Advanced, and Fast uses Economy. Such memberships have
`basis: "fallback"`, explicit reasons and no invented score or price. An empty
eligible pool remains empty.

Pydantic owns the enum, descriptions, models and JSON Schema. Python exports
`Tier`, `TierDefinition` and `TierMembership`. Node and browser entry
points export the generated `Tier` type and composable Zod schemas
`TierSchema`, `TierDefinitionSchema` and `TierMembershipSchema`.
`TierSchema` includes descriptions and use cases for every enum value in
its standard JSON Schema description, so an LLM can choose an objective from the
same contract.

```ts
import { z } from "zod";
import { TierSchema } from "@dbx-tools/dbx-model-catalog";

const routingRequest = z.object({ tier: TierSchema });
const routingJsonSchema = z.toJSONSchema(routingRequest);
```

```python
from pydantic import TypeAdapter
from dbx_model_catalog import Tier

tier_adapter = TypeAdapter(Tier)
tier = tier_adapter.validate_python("advanced")
routing_json_schema = tier_adapter.json_schema()
```

Two dated reviews from 2026-12-15 (schema v18) record how the policy was
checked; current memberships are in the published catalog.
[docs/tier-membership-review.md](docs/tier-membership-review.md) covers
membership evidence and migration, and
[docs/workspace-selection-review.md](docs/workspace-selection-review.md) covers
availability smoke results and reasoning settings.

## Cross-language tests

Python is the source of truth. It owns the schema, the service contract, and the
workspace overlay rules, and `bun run generate` produces the TypeScript types in
`packages/js/client/src/_generated` from them.

`packages/test/client` uses `pyduet` to run one test body against both the
TypeScript implementation and the Python implementation. It holds the contract
suites for identity matching, workspace identity, Serving Endpoints
normalization, the effective overlay, and search and filters. Passing them shows
that Node matches Python.

`fixtures/workspace-overlay` holds the shared Serving Endpoints inputs and the
goldens that the Python implementation writes. Regenerate the goldens after an
intentional Python change, then confirm that Node still matches:

```bash
UPDATE_WORKSPACE_GOLDENS=1 uv run --project packages/py/core pytest packages/py/core/tests/test_workspace_overlay.py
bun run test:polyglot
```

`packages/test/client/live-workspace.test.ts` runs the same overlay against a
real workspace in both languages. It gets a host and token from the Databricks
CLI (`databricks auth token` and `databricks auth describe`), which reads
`DATABRICKS_CONFIG_PROFILE` and other settings from `.env` because Bun loads
that file. It checks that Serving Endpoints and Unity Gateway model services
are both listed, that published gateway-only models match their model service,
and that a model service's function calling wins over its serving endpoint's.
Without the CLI or valid authentication, the suite skips. Set
`DBX_MODEL_CATALOG_LIVE_TESTS=true` to require it, or `false` to skip it.

## Package map

| Path                         | Package                                      | Published | Contents                                                                                    |
| ---------------------------- | -------------------------------------------- | --------- | ------------------------------------------------------------------------------------------- |
| `packages/js/client`         | `@dbx-tools/dbx-model-catalog`               | npm       | Node and browser client, workspace overlay and cache, generated types and Zod schemas, CLI  |
| `packages/js/web`            | `@dbx-tools/dbx-model-catalog-web`           | No        | Catalog explorer and the committed JSON, search index, and SQLite artifacts                 |
| `packages/js/static-server`  | `@dbx-tools/dbx-model-catalog-static-server` | No        | Bun static server for the explorer container                                                |
| `packages/py/core`           | `dbx-model-catalog`                          | PyPI      | Schema, Pydantic models, reference client, search, and workspace overlay                    |
| `packages/py/sync`           | `dbx-model-catalog-sync`                     | PyPI      | Source ingestion, normalization, and catalog publication                                    |
| `packages/py/server`         | `dbx-model-catalog-server`                   | PyPI      | Pynect WebSocket server used by the local explorer                                          |
| `packages/test/client`       | `@dbx-model-catalog/test-client`             | No        | Cross-language client contract suites                                                       |
| `fixtures/workspace-overlay` |                                              |           | Shared Serving Endpoints inputs and Python-written goldens                                   |

The [Node client README](packages/js/client/README.md) and the
[Python client README](packages/py/core/README.md) own the complete client
reference. [Migrating dbx-tools](docs/dbx-tools-migration.md) maps the
dbx-tools calls this package replaces.

## Requirements and boundaries

- The Node package supports Node.js `^22.12.0 || >=24.10.0 <=26.x` and Bun
  1.2 or later. The Python packages require Python 3.12 or later.
- Neither client package depends on a `@dbx-tools/*` package or on a Databricks
  SDK at runtime. SDK clients are accepted structurally, and the Python SDK is
  the optional `workspace` extra.
- Workspace enrichment needs a connection you supply. The clients don't resolve
  profiles, environment credentials, or stored tokens.
- Browser callers supply their own short-lived headers.
- Published artifacts contain public data only. Workspace endpoints, hosts,
  principals, and access state exist only in a client's runtime overlay and
  cache.
- Fuzzy ranking, model-class selection, routing, protocol choice, and invocation
  probes stay in dbx-tools.

## Develop this repository

Install dependencies and run the complete validation suite:

```bash
bun install
bun run check
```

`bun run check` regenerates the client contract, builds the Node package, runs
the Python, Node, polyglot, explorer, static-server, and release tests, typechecks every
workspace, builds the explorer, and builds the Python wheel. README and
migration-guide examples are part of it: TypeScript blocks are typechecked
against the exported APIs, and Python blocks run against the shared fixtures.

Other commands:

```bash
bun run build                      # generated clients, Node package, explorer, and Python wheel
bun run catalog:publish            # regenerate packages/js/web artifacts from cached source responses
bun run dbx-model-catalog models gpt --limit 5
bun run dbx-model-catalog model-feed gpt --url ws://127.0.0.1:8787
```

The CLI's `catalog`, `models`, and `model-feed` commands accept `--status`,
`--type`, `--publisher`, `--task`, `--capability`, `--limit`, and `--url`, which
takes an `https://` catalog URL, a `ws://` server URL, or a file path.

Run `bun run release` from a clean, current `main` branch to create the next
patch release. Pass `minor` or `major` for another increment. The command
versions every non-private npm workspace and Python project, pins internal Python
dependencies to that same release, runs the complete
check, commits the version changes, creates the tag, and pushes the commit and
tag atomically. The check requires the live workspace tests by default, so
configure Databricks CLI authentication first, or pass `--no-live-tests` (or set
`DBX_MODEL_CATALOG_LIVE_TESTS=false`) to skip them. `--dry-run` runs every check
without committing, tagging, or pushing. The tag workflow publishes the npm and PyPI packages through
trusted publishing and creates a GitHub Release with every npm `.tgz` and
Python `.whl` and `.tar.gz` file. It uses these GitHub environments:

npm can take several minutes to serve a version after accepting it, and the
workflow doesn't wait for that. When npm is configured with a loopback registry,
the release command waits for the GitHub Release and publishes the same
tarballs there, because an upstream mirror can hold new versions for days. Repeat
only that step with `bun run release:local vX.Y.Z`.

- `npm` for `@dbx-tools/dbx-model-catalog`
- `pypi-dbx-model-catalog` for `dbx-model-catalog`
- `pypi-dbx-model-catalog-server` for `dbx-model-catalog-server`
- `pypi-dbx-model-catalog-sync` for `dbx-model-catalog-sync`

Each trusted publisher must use repository `reggie-db/dbx-model-catalog`,
workflow `release.yml`, and its matching environment name.

### Immutable releases and reruns

The repository has GitHub
[immutable releases](https://docs.github.com/en/code-security/concepts/supply-chain-security/immutable-releases)
enabled, so the files and tag of a release are locked once it is published.
Releases published before the setting was enabled stay editable.

`scripts/release-assets.ts` creates the release as a draft and publishes it only
when GitHub reports the digest of every expected file: one tarball per npm
package, and a wheel and an sdist per Python project. A rerun repairs an
incomplete draft. Against a published release it changes nothing when the files
match, and fails when a file is missing, different, or unexpected. Publish a new
version in that case.

A file already on npm or PyPI is downloaded from the registry and attached as
is, never replaced by a rebuild. If npm accepted a version but doesn't serve it
yet, the job fails and can be rerun later. To recover a failed release, rerun it
or start the workflow manually with the existing tag.
