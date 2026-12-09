# Tasks

## 1. Public Databricks Source Authority

- [x] 1.1 Add a Databricks maximum-output-token table parser and internal sync data field, with parser tests covering Maverick `8192`, alternate supported header text, and exclusion of ITPM/OTPM rate-limit tables
- [x] 1.2 Add conservative context-window extraction from individual Databricks model descriptions, with tests for explicit `K` and `million` values and for descriptions that contain no context claim
- [x] 1.3 Implement delegated-family classification for OpenAI, Anthropic, and Google Gemini while excluding Google-hosted open families such as Gemma, and verify classification with focused unit tests
- [x] 1.4 Build public limits member by member from Databricks-first precedence, with tests proving delegated GPT limits remain populated, explicit Databricks values override provider values, and Maverick publishes only output `8192`
- [x] 1.5 Publish `sources.limits.context`, `sources.limits.input`, and `sources.limits.output` entries plus the aggregate `sources.limits` union, and verify omitted limit members have no source claims
- [x] 1.6 Document public source precedence and optional token-limit semantics, and verify README examples match the generated schema-v16 payload shape

## 2. Effective Catalog Contract

- [x] 2.1 Define cross-language runtime models for effective catalog status, workspace accessibility, matched public identity, field provenance, refresh timestamps, and stale/error state, and verify public schema version 16 remains unchanged
- [x] 2.2 Add shared endpoint and expected-overlay fixtures covering foundation, external, custom, duplicate-model, sparse, and unpublished endpoints such as a private GPT 6.3 record, and verify both language test suites can load the fixtures
- [x] 2.3 Implement exact identity candidates for endpoint names, served entities, foundation models, external models, and model service names, with tests proving exact public matches and non-matches do not invoke fuzzy selection
- [x] 2.4 Define catalog-owned normalization for task, state, description, family, explicit function-calling capability, AI Gateway quality/speed/cost profiles, and service identities, with fixture tests proving absent capabilities remain unknown
- [x] 2.5 Implement deterministic overlay rules that preserve invocable endpoint names, apply live-over-public precedence, retain public-only records without access claims, and synthesize valid sparse records for unmatched endpoints, with fixture tests for every precedence case
- [x] 2.6 Add runtime search-document generation for workspace-only and endpoint-specific records, with tests proving `get`, `resolve`, `search`, filtering, and streaming include accessible private models

## 3. Node Client Ownership

- [x] 3.1 Extend the main Node client options with an optional, mutually exclusive `workspaceClient` or `workspace` connection, where `workspace` is a `{ host, headers }` context (host may be a bare host or URL) or a sync/async generator returning one that is awaited before every workspace request,, and verify ambiguous combinations and contexts without a host fail before requests
- [x] 3.2 Type `workspaceClient` structurally against the `@databricks/sdk-experimental` `WorkspaceClient` surface used for the endpoint list and current-user lookup, and verify the package has no `@dbx-tools/*` or Databricks SDK runtime dependency
- [x] 3.3 Add browser-safe workspace context and workspace context generator enrichment without importing Node-only filesystem or cache modules, and verify the browser bundle remains dependency-safe
- [x] 3.4 Implement Node Serving Endpoints normalization and effective-catalog construction from the shared fixtures, and verify private models, live capability overrides, and public-only fallback match expected results
- [x] 3.5 Use general-purpose cache libraries (no `@dbx-tools/*`) for host-and-hashed-identity overlay caching, five-minute refresh-after-write, in-flight coalescing, seven-day bounded stale-on-error, targeted eviction, and session-only fallback when identity is unknown, with focused cache-isolation tests
- [x] 3.6 Preserve all existing public-only Node constructors and behavior, with regression tests proving no workspace authentication or API call occurs when workspace options are omitted
- [x] 3.7 Document Node public-only, injected-workspace-client, workspace context, workspace context generator, browser, refresh, and eviction usage, and verify every example typechecks against exported APIs

## 4. Python Client Ownership

- [x] 4.1 Extend `ModelCatalogClient` construction with optional, mutually exclusive `workspace_client=` (`databricks.sdk.WorkspaceClient`) or `workspace=` (a `WorkspaceContext` with `host` and `headers`, or a zero-argument callable returning one, called before each request), and verify ambiguous combinations and contexts without a host fail before requests
- [x] 4.2 Keep Databricks SDK support optional while reusing an injected `WorkspaceClient` without creating a second authentication owner, and verify public-only installation and tests do not require the SDK
- [x] 4.3 Implement Python Serving Endpoints normalization and effective-catalog construction from the shared fixtures, and verify results match Node for identities, capabilities, access state, private models, and provenance
- [x] 4.4 Reuse `diskcache` and `platformdirs` for host-and-hashed-identity overlay caching, five-minute refresh, coalesced loads, seven-day bounded stale-on-error, targeted eviction, and session-only fallback when identity is unknown, with focused cache-isolation tests
- [x] 4.5 Preserve existing public-only Python constructors and behavior, with regression tests proving no SDK construction or workspace request occurs when workspace options are omitted
- [x] 4.6 Document Python public-only, injected-`WorkspaceClient`, workspace context, workspace context generator, refresh, and eviction usage, and verify examples execute in the package test environment

## 5. Public Refresh Reliability

- [x] 5.1 Add optional `GITHUB_TOKEN`/`GH_TOKEN` authentication to LiveBench GitHub API metadata requests, with tests verifying the authorization header is present when configured and absent otherwise
- [x] 5.2 Pass `${{ github.token }}` to the catalog sync step in `.github/workflows/refresh-catalog.yml` and verify the workflow preserves `contents: write` publication permissions
- [x] 5.3 Add a workflow regression check proving public catalog generation succeeds with no Databricks profile, host, token, or workspace client and does not call Serving Endpoints
- [x] 5.4 Audit all GitHub workflows that can publish catalog or package artifacts, document that only `refresh-catalog.yml` regenerates catalog data, and verify release publication consumes validated committed artifacts rather than independently refreshing them
- [x] 5.5 Fix the supported-models discovery regression for nested model headings and list-item metadata, preserve the older layout, and test identity, section, and notice boundaries
- [x] 5.6 Reject empty cloud discovery, unassigned or overwritten documented identities, and per-cloud non-retired inventory drops greater than 25% before replacing published artifacts, with deterministic regression tests
- [ ] 5.7 Refresh and verify published artifacts include Gemini 4 Argon, run the full release checks, and publish the patch release through the existing release command and workflows
- [x] 5.8 Make search ranking assertions use a fixed controlled catalog instead of assuming the latest model in the scheduled dataset; remove the test-local ranking formula and retain published-data cross-language ordering checks

## 6. Integration and Migration Readiness

- [x] 6.1 Export stable Node and Python normalization, overlay, effective-catalog, refresh, and eviction APIs needed by downstream consumers, and verify package export and wheel-content tests include them
- [x] 6.2 Add a `dbx-tools` migration guide mapping its current endpoint normalization, capability extraction, public enrichment, and cache calls to the new catalog APIs while explicitly retaining ranking, routing, protocol choice, and invocation probes there
- [x] 6.3 Run cross-language parity tests over the shared public-plus-workspace fixtures and verify Node and Python produce equivalent effective records, access state, provenance, and search results
- [x] 6.4 Regenerate root and schema-v16 JSON, search-index, and SQLite artifacts and verify delegated GPT limits remain, Maverick omits context/input, current Databricks descriptions remain, and no workspace-specific data appears
- [x] 6.5 Run targeted package tests and the full `bun run check`, resolving only failures introduced by this change
- [x] 6.6 Run strict OpenSpec validation and verify proposal, four capability specs, design, tasks, and generated artifacts are consistent before review
- [x] 6.7 Rewrite the root README as a landing page in the dbx-tools writing style: what the repository offers and why, quickstarts with sensible defaults first (public-only, then workspace-enriched from real Serving Endpoints), increasingly technical sections after, and Mermaid diagrams for the limit-source decision tree, the public-plus-workspace source combination, and the connection/cache-identity decision tree; verify every code example runs against exported APIs and every diagram matches implemented behaviour
- [x] 6.8 Replace the separate `workspaceClient`/`workspace` (Node) and `workspace_client`/`workspace` (Python) options with one union-typed `modelServingClient` / `model_serving_client` option normalized internally (no public wrapper class), accept the `@databricks/sdk-experimental` `WorkspaceClient` and `@databricks/sdk-modelserving` `ModelServingClient` shapes structurally in Node with snake_case wire conversion, add `X-Databricks-Workspace-Id` to the shared workspace-identity header names, and verify with type-level tests against both real SDK classes plus unit tests for each accepted form
- [x] 6.9 Add private polyglot tests under `packages/test/client` that verify Node matches Python, the source of truth, using the published `pyduet` test runner and Python contract adapters; convert the cross-language contracts (identity matching, workspace identity, Serving Endpoints normalization, effective overlay, search/filter) to single test bodies that run against both implementations; move every test that can run against both implementations into the polyglot suite and delete its duplicated Python and Node copies, keeping only language-specific tests (sync parsers, browser bundling, SDK type checks, file caching, CLI) in their packages; verify no published Node manifest or Python wheel declares `pyduet`, `pyfig`, or the test package, and that every `packages/test/*/package.json` stays `private: true` with no `version` so neither the release workflow nor `npm publish` can ship it
- [x] 6.10 Unify catalog client creation so Node and Python read the same apart from casing and async style: one entry point `createModelCatalogClient(source?, { modelServingClient })` (Node main and browser entries; its first argument accepts any source, replacing `connectModelCatalog`, `loadModelCatalog`, the `(catalog, searchIndex)` signature, and the session wrapper) and `create_model_catalog_client(source=None, *, model_serving_client=None)` (Python, keeping `ModelCatalogClient.from_*` as explicit forms; not a factory on the `ModelCatalog` payload type), each selecting the transport from its input (Node: `ws://`/`wss://` via a dynamic import of the optional WebSocket peers with a clear install error, `http(s)` download, file path, in-memory catalog, published default; Python: the same except `ws://`/`wss://` raise a clear error) and always building the same local client so `modelServingClient` enrichment works in every mode; remove the public `./pynect` subpath and `createPynectCatalogClient` name; align client methods (`get`, `resolve`, `search`, `list`, `stream`, `isAccessible`/`is_accessible`, `workspaceStatus`/`workspace_status`, `effectiveCatalog`/`effective_catalog`, `refreshWorkspace`/`refresh_workspace`, `evictWorkspace`/`evict_workspace`, `close` with `await using`/`with`), adding Python `stream`; rewrite package README and docs examples as matching Node/Python pairs; verify each dispatch path with tests and that optional peers stay out of required dependencies
- [x] 6.11 Audit the public API in both languages: replace wildcard re-exports in the Node `.` and `./browser` entries with explicit exports, keep internal helpers (overlay construction, connection normalization, cache plumbing, wire conversion, index builders) module-private to the package, set Python `__all__` to the matching public surface, and add snapshot tests of the exported names for each Node entry and the Python package so additions are deliberate; verify every documented example uses only exported names

## Workflow follow-up

- Publish compatible `dbx-model-catalog` Node and Python releases after this change is accepted.
- Create and implement a companion OpenSpec change in `dbx-tools` that replaces its duplicated endpoint discovery, normalization, capability enrichment, and caching implementation with this package, then removes the superseded code.
- Review the completed implementation, then archive this OpenSpec change after acceptance.
