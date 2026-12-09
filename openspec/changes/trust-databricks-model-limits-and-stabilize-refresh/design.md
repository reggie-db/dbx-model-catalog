# Design

## Context

The repository currently owns the public Databricks model catalog, schema, query services, and Node and Python clients. Public sync copies matched `models.dev` limits too broadly, even when Databricks does not document those limits for a hosted endpoint. The public GitHub catalog must remain buildable from public sources without any workspace configuration.

`@dbx-tools/model` separately lists `/api/2.0/serving-endpoints`, normalizes endpoint and served-entity records, extracts capabilities and AI Gateway profiles, joins them to this public catalog, and caches the result. That produces duplicated ownership and prevents other Node or Python consumers from obtaining the same workspace-aware effective catalog directly from the catalog package.

The December 2, 2026 scheduled refresh committed successfully. The November 22 and November 28 failures occurred before normalization because an unauthenticated LiveBench GitHub API request returned `403 rate limit exceeded`. No automatic workflow currently enriches the published catalog from a Databricks workspace, and this design intentionally keeps it that way.

## Goals / Non-Goals

The December 8, 2026 discovery regression is a follow-up to refresh reliability:
the supported-models parser must accept both level-two/paragraph and
level-three/list layouts, reject lost identity declarations and empty cloud
inventories, and compare non-retired cloud counts against existing output before
writing. A drop greater than 25% requires source/parser review. No workspace
connection, new dependency, or public catalog schema change is needed.
Ranking contract tests use a fixed catalog under `fixtures/search-ranking`;
published-data parity tests still exercise the refreshed inventory. This keeps
newly discovered models from invalidating test assumptions about the latest
version without changing production search policy.

**Goals:**
- Keep GitHub publication a complete, credential-free public baseline.
- Make live workspace enrichment optional and owned by the Node and Python catalog clients.
- Treat live Databricks metadata as authoritative over public Databricks documentation, and public Databricks documentation as authoritative over conflicting provider data.
- Include private and unpublished workspace endpoints without inventing unsupported facts.
- Move endpoint normalization, capability extraction, identity matching, overlay construction, and cache lifecycle out of `@dbx-tools/model`.
- Reuse current authentication, Databricks transport, and caching libraries instead of creating parallel infrastructure.
- Preserve public schema version 16 unless implementation proves that a published-artifact field must change.

**Non-Goals:**
- Require or configure a Databricks workspace in GitHub Actions.
- Publish workspace endpoint inventories, hosts, principals, or access claims to the public repository.
- Hard-code model-specific exceptions such as a Maverick override.
- Infer maximum input as context minus output or treat ITPM/OTPM throughput quotas as request limits.
- Move fuzzy ranking, model-class selection, request routing, protocol choice, or invocation probes into the catalog package in this change.
- Probe every endpoint during default discovery; embedding dimension and protocol probes remain explicit consumer behavior.

## Decisions

### 1. Maintain a public baseline and an optional effective catalog

GitHub Actions continues to generate schema-v16 JSON, search-index, and SQLite artifacts solely from public sources. The existing public-only Node and Python constructors remain valid and do not initialize Databricks authentication.

When a client receives workspace connection options, it loads the public baseline, retrieves the caller's Serving Endpoints inventory, normalizes that inventory, and constructs an effective catalog in memory. Workspace enrichment is additive and runtime-specific; it is not an input to public publication.

If initial workspace discovery fails, the client remains usable with the public catalog and exposes an enrichment error/status without making positive workspace-access claims. If a bounded cached overlay exists, the client may return it as explicitly stale.

**Alternative considered:** Require workspace discovery whenever the catalog package is used. Rejected because CI, browsers, documentation tools, and many applications need the public catalog without credentials, and public publication must not encode one workspace's access.

### 2. Resolve metadata through one precedence policy

Every effective field follows this order:

1. Explicit live Serving Endpoints metadata for the connected workspace.
2. Public Databricks documentation represented in the downloaded catalog.
3. Provider data only when Databricks delegates that field or when an explicit public fallback policy permits it and Databricks supplies no conflicting value.

Missing live fields do not erase trusted public fields. An explicitly supplied live value overrides the public value and receives workspace provenance. Unknown or absent live capabilities remain unknown rather than becoming `false`.

For public token limits, OpenAI, Anthropic, and Google Gemini may use provider values only under Databricks' delegation statement. Other publishers do not inherit provider context, input, or output values. Databricks-hosted models may receive context or output limits only from model-specific Databricks documentation.

**Alternative considered:** Merge sources with field-specific heuristics distributed across clients. Rejected because it would recreate the conflicting ownership this change removes.

### 3. Keep workspace metadata outside published schema v16

The downloaded `ModelCatalog` remains the schema-v16 public contract. Client sessions add a runtime effective-catalog envelope containing:

- the merged catalog records;
- workspace refresh status, timestamps, and stale/error state;
- endpoint-specific accessibility and provenance keyed by invocable endpoint name;
- the public record identity matched to each endpoint when one exists.

Workspace endpoints use their invocable endpoint names as runtime identities. A matching public record enriches the endpoint record but does not replace that invocable identity. Public-only records remain searchable for reference and are marked as not confirmed accessible rather than removed.

This envelope can be represented in both languages without adding workspace-specific fields to committed public artifacts. If implementation shows that a shared serialized runtime contract requires schema evolution, introduce a separately versioned effective-catalog schema rather than changing the meaning of public schema v16 in place.

**Alternative considered:** Add workspace access flags directly to every published model. Rejected because accessibility varies by workspace and principal and cannot be truthfully represented in a global static artifact.

### 4. Move endpoint normalization into catalog-owned modules

The catalog package will own normalization of:

- endpoint name, display name, description, task, and state;
- served entities and foundation, external, or custom model identities;
- foundation model family and model service names;
- explicit endpoint capabilities such as function calling;
- AI Gateway quality, speed, and cost profiles;
- public-record identity matching and provenance-aware overlay construction.

Node and Python use small native adapters over the same observable contract and a shared fixture corpus. Generated schema types and parity tests keep both implementations aligned. The package does not copy fuzzy ranking or invocation code from `dbx-tools`.

**Alternative considered:** Keep normalization private to `dbx-tools` and expose a callback into it. Rejected because Python and non-`dbx-tools` Node consumers would still lack the canonical capability and cache owner.

### 5. Extend existing client surfaces instead of adding a parallel client

Each catalog client accepts one optional union-typed option, `modelServingClient` in Node and `model_serving_client` in Python. There is one call site, so no public wrapper class or factory API is exposed; an internal normalization step converts the option once into a connection with three operations: list raw Serving Endpoints in the snake_case wire shape, resolve a non-secret principal identity when possible, and resolve the workspace identity when possible.

Accepted forms:

- an existing Databricks SDK client, which owns host resolution and refreshable authentication. Node accepts the `@databricks/sdk-experimental` `WorkspaceClient` and the modular `@databricks/sdk-modelserving` `ModelServingClient`; Python accepts `databricks.sdk.WorkspaceClient`. Callers who want a profile construct the SDK client from it;
- a connection value: `host` (a bare host or a full workspace URL) and `headers`;
- a connection generator, a function called before each refresh that returns the current connection value (sync or async in Node, a zero-argument callable in Python), so callers can refresh credentials or retarget without rebuilding the client.

All SDK client shapes are typed structurally, so the package takes no Databricks SDK runtime dependency. The modular `ModelServingClient` returns camelCase, `bigint`-timestamped objects from `listInferenceEndpoints`; normalization converts them back to the snake_case wire shape so Node and Python normalize one format. That client exposes no host or current-user lookup, so its overlay is cached for the session only. The browser-safe entry point accepts only connection values and generators.

The Python SDK is not required for public-only use; existing `diskcache` and `platformdirs` remain the persistence owners.

The package takes no `@dbx-tools/*` dependency. Endpoint normalization logic and code may be ported from `@dbx-tools/model`; `dbx-tools` then removes it and depends on this package.

Unsupported sources fail during construction. Existing public-only signatures remain source-compatible.

**Alternative considered:** Build a separate workspace-catalog package. Rejected because the public schema, identity matcher, query service, and effective overlay belong to one catalog owner and splitting them would add another join boundary.

### 6. Isolate caches by workspace and principal identity

Public catalog caching and workspace overlay caching remain separate. The workspace cache key includes a workspace identity, the catalog/effective-contract version, and a SHA-256 hash of a caller-supplied non-secret principal or credential identity. Tokens and authorization headers are never stored in keys or payloads.

The workspace identity is resolved in order: the workspace ID read from the `X-Databricks-Org-Id` or `X-Databricks-Workspace-Id` header in the supplied headers (or the SDK client's resolved headers); otherwise a workspace ID parsed from the host or URL (Azure `adb-<id>.<n>.azuredatabricks.net`, GCP `<id>.<n>.gcp.databricks.com`, or an `o=<id>` query parameter); otherwise the supplied host or URL normalized to scheme-less lowercase host plus any non-root path. The ID parser is a shared data-driven rule so Node and Python resolve the same identity.

Node uses general-purpose libraries (for example `cacheable` with a `keyv` file store under an `env-paths` cache directory) for memory-first loading, persistent storage, in-flight coalescing, refresh-after-write behavior, and bounded stale-on-error reads. Python mirrors the behavior with the package's existing `diskcache` and `platformdirs` dependencies. The default overlay refresh interval is five minutes and stale-on-error eligibility is bounded to seven days.

When a stable cache identity is unavailable, the client permits session-local enrichment but bypasses shared persistent workspace caching. Explicit refresh and eviction target one host and identity by default.

**Alternative considered:** Cache only by workspace host. Rejected because endpoint visibility can differ by principal and would leak one user's effective catalog to another.

### 7. Build runtime search from the merged records

Private endpoints and endpoint-specific identities must participate in `get`, `resolve`, `search`, `filter`, and stream operations. Each client therefore builds or augments its in-memory search index after applying the overlay. Public search documents remain reusable for unchanged records; workspace-only records receive catalog-owned runtime search documents derived from normalized metadata.

Cross-language fixtures verify that equivalent public and workspace payloads produce equivalent identities, capabilities, accessibility state, and query results.

**Alternative considered:** Return workspace endpoints through a separate list API. Rejected because callers would need to join two sources again and private models would be absent from normal catalog resolution.

### 8. Keep default discovery read-only and probe-free

Workspace enrichment calls the Serving Endpoints listing API only. It does not invoke endpoints to infer dimensions, protocols, tool behavior, or limits. Optional invocation probes remain in `@dbx-tools/model` or a future explicit extension because they have cost, latency, permission, and side-effect implications.

**Alternative considered:** Move embedding-dimension pings into the effective catalog refresh. Rejected because a metadata refresh should remain read-only and one inaccessible endpoint must not trigger model invocations or slow every client.

### 9. Authenticate public GitHub API reads without adding workspace credentials

The sync reads `GITHUB_TOKEN`, falling back to `GH_TOKEN`, and sends `Authorization: Bearer ...` only to GitHub API requests such as LiveBench repository metadata. The refresh workflow passes `${{ github.token }}` as `GITHUB_TOKEN`. Raw public content requests and local runs remain unauthenticated when no token is configured.

The workflow does not receive a Databricks profile, host, or token and never calls Serving Endpoints. Required public-source failures stop publication before any generated commit is created.

**Alternative considered:** Add retries around anonymous GitHub requests. Rejected because retries do not restore an exhausted hourly quota.

### 10. Migrate `dbx-tools` after catalog APIs are published

This repository first publishes stable endpoint normalization, effective-catalog, and cache APIs with compatibility fixtures. A companion OpenSpec change in `dbx-tools` then:

- replaces its Serving Endpoints normalization and caching calls with this package;
- deletes duplicated capability, identity, public enrichment, and cache lifecycle code;
- maps effective catalog records to the remaining `ServingEndpointSummary` compatibility surface where needed;
- retains fuzzy ranking, model-class selection, routing, protocol choice, and explicit invocation probes.

The dependency direction is one-way: `dbx-tools` depends on this package, and this package depends on no `@dbx-tools/*` package.

**Alternative considered:** Modify both repositories before publishing the catalog API. Rejected because the current repo-local OpenSpec edit scope cannot safely coordinate atomic cross-repository implementation.

## Risks / Trade-offs

- [Some hosted models lose previously published context or input values] → This is intentional when Databricks does not support the value; document optional semantics and test representative records.
- [Workspace APIs expose fields differently across endpoint types or clouds] → Normalize conservative common fields, preserve unknown values only in raw diagnostic metadata if allowed, and maintain cross-cloud fixtures.
- [A private endpoint has too little metadata for a rich record] → Create a minimal valid runtime record and omit unknown provider, limits, lifecycle, and capability values.
- [Public and endpoint identities match incorrectly] → Match exact normalized endpoint, entity, foundation, external, and service identities before any fuzzy policy; keep fuzzy model selection in `dbx-tools`.
- [Stale overlays imply current access] → Mark stale age and refresh error explicitly; never represent a public-only fallback as confirmed workspace access.
- [Browser callers expose credentials unsafely] → Document that browser callers supply their own short-lived headers; the catalog never resolves profiles or stored credentials.
- [Static headers expire during a long-lived session] → Callers needing refreshable credentials pass a workspace context generator or an SDK workspace client; the static context form is for short-lived use.
- [Node and Python normalization drift] → Use one fixture corpus, generated schemas, and parity tests in both package test suites.
- [Workflow token is unavailable locally] → GitHub authentication remains optional outside Actions and public local sync behavior is preserved.

## Migration Plan

1. Correct public Databricks limit ingestion, precedence, provenance, and generated artifacts while retaining schema version 16.
2. Define effective-catalog runtime models, workspace access/provenance state, normalization fixtures, and cross-language expected results.
3. Implement catalog-owned Serving Endpoints normalization and deterministic overlay construction in Node and Python.
4. Extend existing Node and Python client constructors with optional mutually exclusive workspace connection adapters.
5. Add isolated workspace caches, refresh/eviction APIs, stale/error state, and merged runtime search behavior.
6. Document public-only and workspace-enriched usage, including private-model discovery and credential-safe caching.
7. Authenticate LiveBench GitHub API retrieval and verify the scheduled workflow succeeds without any Databricks configuration.
8. Regenerate and validate JSON, search-index, SQLite, package, and parity artifacts.
9. Publish the catalog packages, then implement the companion `dbx-tools` change that deletes duplicated ownership and consumes the new APIs.

Rollback keeps the public catalog path intact: disable workspace options or revert the client overlay modules without changing public schema-v16 artifacts. The GitHub authentication fix and corrected public limit provenance can be reverted independently if necessary.
