# dbx-model-catalog

This Python package contains the Pydantic schema and the local read, filter,
query, and search client for the Databricks model catalog. It is the reference
implementation: the Node package `@dbx-tools/dbx-model-catalog` has the same
client, and each example below has a line-for-line Node counterpart in
[its README](../../js/client/README.md), differing only in casing and async
style.

## Create a client

`create_model_catalog_client(source=None, *, model_serving_client=None,
workspace_cache=None, fetch=None)` is the one entry point:

```py
from dbx_model_catalog import create_model_catalog_client

with create_model_catalog_client() as client:
    matches = client.list({"query": "gpt", "limit": 10})
    model = client.get("system.ai.gpt-6-1-sol")
    ranked = client.search("claude reasoning", 5)
```

The first argument selects where the public catalog comes from, and every
source builds the same client:

| Source | Loads |
| --- | --- |
| `None` | The published catalog, or the file named by `DBX_MODEL_CATALOG_PATH` |
| `"https://.../catalog.json"` | That JSON or Brotli catalog |
| `ws://` or `wss://` URL | Raises `ValueError`: WebSocket sources are Node-only |
| a path (`str` or `os.PathLike`) | That `.json` or `.br` file |
| `bytes` | A JSON or Brotli payload |
| a `ModelCatalog` or mapping | That catalog |

The client builds its own search index from the catalog, so it needs no
`search-index.json`. `client.source` reports `ModelCatalogSource(kind,
location)`. Without workspace options the client makes no workspace request,
does not import the Databricks SDK, and `workspace_status()` reports
`disabled`.

```py
from dbx_model_catalog import create_model_catalog_client

with (
    create_model_catalog_client("catalog.json") as local,
    create_model_catalog_client("https://example.com/catalog.json") as remote,
):
    print(local.source.kind, remote.source.location)
```

`close()` waits for a workspace refresh in progress; `with` calls it.

The published catalog is
<https://raw.githubusercontent.com/reggie-db/dbx-model-catalog/main/packages/js/web/catalog/v19/catalog.json>.
`ModelCatalogClient.from_published()` caches the payload for one hour in the
platform-native user cache directory. Pass `refresh=True` to replace the
cached value or `cache_ttl` to change its lifetime. The package selects the
schema lane it was built against; newer catalog schema versions can coexist
without changing this URL. Every catalog includes its source-derived last
update timestamp in `updated_at`. `ModelCatalogClient.from_published`,
`from_url`, `from_file`, `from_json`, `from_brotli`, and `from_catalog` are the
explicit forms of each source and take the same workspace options.

Search builds one in-memory index for the loaded catalog and uses RapidFuzz
across model identity, publisher, capabilities, tasks, use cases, modalities,
availability, leaderboards, benchmarks, and notices. Relevance is combined with
independent version, freshness, lifecycle, leaderboard, and benchmark scores.
`list(filters)` and `stream(filters)` return typed `CatalogModelRecord`
values; `all()` returns every record and `query(expression)` runs the
Python-only catalog query language over them.

### The catalog server

The Python client has no WebSocket transport. `packages/py/server` serves this
client over Pynect WebSocket channels, and the Node client connects to it with a
`ws://` source.

## Workspace enrichment

Pass one `model_serving_client` and the client lists the caller's Serving
Endpoints (`GET /api/2.0/serving-endpoints`, read-only, no invocation probes) on
first read and merges them over the public catalog. `list`, `get`, `resolve`,
`search`, `stream`, and `query` then include accessible private or prerelease
endpoints.

`model_serving_client` accepts any of these forms; the client normalizes it
once, internally, and keeps no separate adapter type:

| Form | Example |
| --- | --- |
| `databricks.sdk.WorkspaceClient` | `WorkspaceClient(profile="dev")` |
| `ModelServingConnection` or a mapping with `host` and `headers` | `ModelServingConnection(host=..., headers=...)` |
| Zero-argument callable returning a connection | `lambda: ModelServingConnection(...)` |

The union is exported as `ModelServingClientOption` for type annotations. The
modular Model Serving SDK client form is Node-only.

Endpoint listings follow `next_page_token` until every page is read. An
unsupported value raises `TypeError` listing the supported forms, before any
download. A static connection without a host fails during construction. A
callable that returns a connection without a host fails that refresh with a
validation error. The client never resolves profiles; construct the SDK client
from a profile yourself.

### An existing SDK workspace client

An existing SDK client keeps its host and authentication, and no second client
is created. Install the SDK with the `dbx-model-catalog[workspace]` extra:

```py
from databricks.sdk import WorkspaceClient
from dbx_model_catalog import create_model_catalog_client

workspace_client = WorkspaceClient(profile="my-profile")
with create_model_catalog_client(model_serving_client=workspace_client) as client:
    private_model = client.get("databricks-gpt-6-3")
    accessible = client.is_accessible("databricks-gpt-6-3")
    status = client.workspace_status()  # WorkspaceRefresh(status="current", ...)
```

### A connection value

`host` may be a bare host or a workspace URL. The headers are sent on every
Serving Endpoints request and are never cached or persisted:

```py
from dbx_model_catalog import ModelServingConnection, create_model_catalog_client

token = "token-a"

with create_model_catalog_client(
    model_serving_client=ModelServingConnection(
        host="https://adb-1234567890123456.7.azuredatabricks.net",
        headers={"Authorization": f"Bearer {token}"},
    ),
) as client:
    best = client.search("gpt 6.3", 1)[0].record.id
```

### A connection callable

For credentials that expire, pass a zero-argument callable. It runs once at the
start of every workspace refresh, so new headers take effect without rebuilding
the client:

```py
from dbx_model_catalog import ModelServingConnection, create_model_catalog_client

def current_token() -> str:
    return "token-b"

def current_connection() -> ModelServingConnection:
    return ModelServingConnection(
        host="adb-1234567890123456.7.azuredatabricks.net",
        headers={"Authorization": f"Bearer {current_token()}"},
    )

with create_model_catalog_client(model_serving_client=current_connection) as client:
    tools = client.list({"capability": ["tools"], "limit": None})
```

## Effective catalog, status, and provenance

```py
from dbx_model_catalog import ModelServingConnection, create_model_catalog_client

token = "token-a"

with create_model_catalog_client(
    model_serving_client=ModelServingConnection(host="dbc-a1b2c3d4-e5f6.cloud.databricks.com", headers={"Authorization": f"Bearer {token}"}),
) as client:
    effective = client.effective_catalog()
    for name, endpoint in effective.endpoints.items():
        # `match` is the public record the endpoint joined to, if any; `fields` says where each
        # overlaid value came from: "workspace", "public", or a schema-required "placeholder".
        print(name, endpoint.state, endpoint.match and endpoint.match.id, endpoint.fields)
```

`catalog()` is the merged schema-v18 `ModelCatalog`, keyed by invocable
endpoint name, and `public_catalog` is the downloaded baseline.
`effective_catalog()` is an `EffectiveModelCatalog` that adds:

- `workspace`: refresh `status` (`disabled`, `current`, `stale`, or
  `unavailable`), the normalized `workspace` identity, `refreshed_at`,
  `attempted_at`, `age_seconds`, `error`, and whether the overlay is
  `persistent`.
- `endpoints`: every accessible endpoint by name, with its normalized task,
  state, explicit capabilities, AI Gateway `profile`, identities, the public
  record it `match`ed, and `fields`, the origin of each overlay field
  (`workspace`, `public`, or `placeholder`).

Live values win over public ones; a field the endpoint omits keeps the public
value and its `sources`. Public records with no endpoint stay available for
reference but are not accessible. An unmatched endpoint whose task maps to a
catalog type (for example `llm/v1/chat` or `agent/v1/responses`, both `chat`)
becomes a sparse record: unknown optional fields are omitted, and
schema-required values it cannot supply (`status`, `description`, and
`capabilities.responses`, `apply_patch`, and `web_search`) are `placeholder`
values meaning "not known", not "unsupported".

An unmatched endpoint with no task, or a task with no type mapping (such as a
custom Unity Catalog model endpoint), gets no record: any type would be
invented. It is still listed in `effective_catalog().endpoints` by name and
`is_accessible(name)` is `True`, but it is absent from `catalog().models`,
`list`, and `search`.

## Refresh, cache, and eviction

```py
from dbx_model_catalog import ModelServingConnection, WorkspaceCacheOptions, create_model_catalog_client

token = "token-a"

with create_model_catalog_client(
    model_serving_client=ModelServingConnection(host="adb-1234567890123456.7.azuredatabricks.net", headers={"Authorization": f"Bearer {token}"}),
    workspace_cache=WorkspaceCacheOptions(refresh_interval=60, directory="/tmp/model-catalog-workspace"),
) as client:
    refreshed = client.refresh_workspace()  # never raises; check refreshed.status
    client.evict_workspace()  # this workspace and principal only
    client.evict_workspace(all=True)  # every cached overlay
```

Overlays refresh every five minutes, and concurrent loads for the same workspace
and principal share one request. A failed refresh serves the cached overlay for
up to seven days, marked `stale` with its age and error; with no eligible cache
the client keeps serving the public catalog and reports `unavailable` without
claiming access.

Overlays persist through `diskcache` under the platform user cache directory
(`WorkspaceCacheOptions(directory=..., persistent=False, refresh_interval=...,
stale_ttl=...)` changes this). The key combines the workspace identity, the
effective contract version, and a SHA-256 hash of the principal's SCIM `id` (or
`userName`). The workspace identity is the `X-Databricks-Org-Id` (else
`X-Databricks-Workspace-Id`) header value, else a workspace id from the Azure or GCP host or the `o` query parameter, else
the lowercase host plus any non-root path. Tokens and headers are never stored.
When the principal cannot be determined, the overlay stays in the client session
and is not persisted.

## An already-loaded catalog

Pass a `ModelCatalog` (or its JSON or Brotli bytes) to build the same client
without a download, for example over a catalog your application already caches:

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
    status = client.workspace_status()
```

## Public API

`dbx_model_catalog.__all__` lists the public names: the client factory and
`ModelCatalogClient`, the catalog and effective-catalog models, filter and
search result types, the connection forms, cache options, and the published
URL and schema-version constants. Endpoint normalization, overlay
construction, index building, and publishing helpers stay in their modules.

## Model groups

`selection()` returns the versioned selection feed with four overlapping groups,
capabilities, strengths, cloud prices, availability, evidence, and published
thresholds. Each `selection.definitions` entry includes a `description` and
`use_cases`: non-exhaustive task patterns describing scope, ambiguity and
verification needs. These guide consumers without changing measured membership.
Older definitions without `use_cases` parse with an empty list. Include this
metadata explicitly in a routing payload to use it for model selection.

It defaults to all active models. For example:

```py
from dbx_model_catalog import create_model_catalog_client

with create_model_catalog_client() as client:
    feed = client.selection({"tier": ["advanced"], "cloud": "aws"})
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
