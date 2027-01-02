# Changelog

Notable changes to the published catalog schema and the Node and Python
clients. Release assets and package versions are on the
[GitHub releases](https://github.com/reggie-db/dbx-model-catalog/releases) page.

## 0.13.1

### Fixed

- GitHub releases work with immutable releases: a release is published only when
  its file set is complete, and a rerun never changes a published release.
- GitHub releases attach the Python source distributions as well as the wheels.
- `bun run release` no longer publishes to a loopback npm registry after pushing
  the tag, and `bun run release:local` is removed.
- `CatalogSync` passes its `SyncClientOptions` to every source client, so
  `cache_enabled`, `cache_directory`, and `cache_ttl` apply to all of them.
- Python `ModelCatalog` no longer defines `ReasoningMode` twice. The evaluated
  variant's `auto`/`thinking` enum is `VariantReasoningMode`, and the generated
  schema and TypeScript types use plain names instead of
  `dbx_model_catalog__models__ReasoningMode__1` and `__2`.

### Changed

- Python source responses are cached with `diskcache`, one directory per source.
  `sync_client_cache_path` returns that directory instead of a `.json` file.
- `dbx-model-catalog` no longer depends on `python-dateutil`.
- The Python `catalog`, `clients`, and `query` modules are split into smaller
  modules. Imports from the `dbx_model_catalog` and `dbx_model_catalog_sync`
  packages are unchanged; code that imports helpers directly from those
  submodules may need the new module path.

## 0.13.0

### Changed

- Forced tool choice probes cover only the Responses API types
  (`mlflow/v1/responses`, `codex/v1/responses`, `openai/v1/responses`), so
  `capabilities.forced_tool_choice_by_api` no longer publishes
  `anthropic/v1/messages` or `mlflow/v1/chat/completions`. Every chat model
  service gets an `mlflow/v1/responses` probe, even when it lists only Chat
  Completions.
- A documented `forced_tool_choice: false` is final, and those models are no
  longer probed. A probe result replaces a documented `true`, which only says
  the parameter is accepted.
- `bun run probe:tool-choice` does nothing when its results are younger than 7
  days, keeps a model service's previous result when its probe fails, and
  retries rate-limited requests longer (15 to 240 seconds, or `Retry-After`).
  `bun run release` runs it unless `--no-live-tests` is passed.

## 0.12.0

### Added

- `capabilities.forced_tool_choice_by_api`: how each Unity Gateway API type
  handles a forced tool call (`supported`, `rejected`, or `ignored`), from live
  probes committed in
  `packages/py/sync/src/dbx_model_catalog_sync/data/forced-tool-choice-probes.json`.
  `capabilities.forced_tool_choice` summarizes it when present: `false` when any
  probed API rejects or ignores a forced call.
- `bun run probe:tool-choice` (`dbx-model-catalog-probe-tool-choice`) records
  those probes with Databricks CLI authentication.

### Changed

- Catalog schema v23 (`packages/js/web/catalog/v23/`). v22 and earlier are frozen.

## 0.11.0

### Removed

- Invocation routing: `invocationRoute` / `invocation_route`, `recordRoute`,
  `endpointRoute`, `effectiveRoute`, `record_route`, `endpoint_route`, and the
  `InvocationRoute`, `InvocationRouteOptions`, and `InvocationVia` types.

### Added

- `EffectiveEndpoint.model_service: { name, api_types }` on matched serving
  endpoints (overlay contract 4).
- `capabilities.forced_tool_choice` and `capabilities.reasoning.mode`, from
  documented sources (catalog schema v22).

## 0.10.0

- Gateway-only deployments publish `service_name` without `endpoint_name`
  (catalog schema v21); the overlay drops their listed serving endpoints.

## 0.9.0

- Unity Gateway model services join the workspace overlay alongside Serving
  Endpoints, with model service values preferred per field (catalog schema v20).
