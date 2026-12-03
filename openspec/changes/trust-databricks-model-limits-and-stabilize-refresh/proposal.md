# Proposal

## Why

The published catalog can overstate Databricks model behavior when provider metadata conflicts with Databricks documentation, while applications separately duplicate workspace endpoint discovery, capability extraction, and caching. The catalog should provide a credential-free Databricks-aligned public baseline, and its Node and Python clients should optionally enrich that baseline with the models and capabilities actually exposed by a caller's workspace.

## What Changes

- Make Databricks the authority for conflicting model metadata: live workspace metadata takes precedence over public Databricks documentation, which takes precedence over delegated provider data.
- Publish provider token limits only when Databricks explicitly delegates those limits to the provider or when Databricks supplies no conflicting value under an allowed fallback policy.
- For Databricks-hosted open models, publish only limits explicitly documented by Databricks, including model-specific maximum output tokens and any stated context window.
- Record source attribution for each populated limit member (`context`, `input`, and `output`) rather than attributing the combined limits object to one source.
- Keep GitHub Actions catalog generation fully credential-free with respect to Databricks workspaces; scheduled publication always produces the public catalog from public sources alone.
- Add optional workspace enrichment to the Node and Python clients. When workspace connection information is supplied, clients retrieve Serving Endpoints metadata and merge it over the downloaded public catalog to produce an effective workspace catalog.
- Include private, preview, or otherwise unpublished models found in a workspace by synthesizing valid catalog records from live endpoint metadata.
- Move Serving Endpoints retrieval, endpoint and entity normalization, capability extraction, service identity matching, workspace overlay construction, and workspace-scoped cache lifecycle from `@dbx-tools/model` into this repository.
- Accept one optional union-typed `modelServingClient` (Node) / `model_serving_client` (Python) option when constructing a catalog client: an existing Databricks SDK client (`@databricks/sdk-experimental` `WorkspaceClient` or `@databricks/sdk-modelserving` `ModelServingClient` in Node, `databricks.sdk.WorkspaceClient` in Python), a connection value (`host`, which may be a bare host or a workspace URL, plus `headers`), or a connection generator called before each refresh. Profile resolution stays with the caller.
- Cache effective catalogs by workspace and credential identity without persisting secrets, refresh them in the background, coalesce concurrent loads, and retain bounded stale data when refresh fails.
- Authenticate GitHub API reads used by the scheduled public refresh so LiveBench discovery does not intermittently fail on the anonymous rate limit.
- Prepare `@dbx-tools/model` to become a consumer of this package and remove its duplicated discovery, normalization, enrichment, and caching implementation in a companion change.

## Capabilities

### New Capabilities

- `catalog-limit-provenance`: Defines which token-limit sources are trusted, their precedence, and how each published limit member is attributed.
- `catalog-refresh-reliability`: Defines credential-free public catalog generation, authenticated public-source retrieval, and successful publication behavior.
- `workspace-catalog-overlay`: Defines optional Serving Endpoints discovery and deterministic merging of live workspace metadata over the public catalog, including unpublished models.
- `catalog-client-connections`: Defines supported Node and Python workspace connection forms, cache isolation, refresh behavior, and public-only fallback.

### Modified Capabilities

None.

## Impact

- Changes catalog normalization in `packages/py/sync` and its tests.
- Adds workspace discovery, normalization, overlay, and caching APIs to `packages/js/client` and `packages/py/core` while preserving public-only client operation.
- Adds no `@dbx-tools/*` dependency. Logic and code from `@dbx-tools/model` may be ported here; `dbx-tools` later drops it and depends on this package. Node accepts a structurally typed Databricks SDK workspace client and uses general-purpose cache libraries.
- Reuses the existing Python `diskcache` and `platformdirs` dependencies and accepts an optional `databricks.sdk.WorkspaceClient` without requiring the SDK for public-only use.
- Adds runtime workspace provenance and accessibility metadata without requiring workspace-specific data in the published GitHub artifacts.
- Changes published `limits` values and `sources` keys for affected models; consumers must continue treating limit members as optional.
- Updates `.github/workflows/refresh-catalog.yml` to provide the workflow token to public GitHub API source retrieval, but does not add Databricks credentials to that workflow.
- Regenerates JSON, search-index, and SQLite public catalog artifacts under `packages/js/web`.
- Requires a companion OpenSpec change in `dbx-tools` to replace its duplicated endpoint catalog implementation with this package while retaining ranking, routing, protocol selection, and optional invocation probes there.
