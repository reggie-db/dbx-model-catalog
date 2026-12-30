# Workspace overlay fixtures

Shared inputs and Python-produced goldens for workspace enrichment. The Python
reference implementation writes the goldens
(`packages/py/core/tests/test_workspace_overlay.py`). One polyglot test body
(`packages/test/client/overlay.test.ts`) checks both the TypeScript
and the embedded-Python implementations against them, so passing is
cross-language parity.

## Layout

- `public-catalog.json`: a frozen schema-v16 subset of the public catalog.
- `public-search-index.json`: its search index (golden).
- `workspace-identity.json`: `{host, headers, expected}` cases for workspace
  identity resolution.
- `cases/<name>/case.json`: the case `description`, the `refresh` state
  (`WorkspaceRefresh`) to attach, and the `search` queries, `filters`, and
  `resolve` identities, and optional `routes` (`{identity, api_type?}`) to run.
- `cases/<name>/serving-endpoints.json`: the raw workspace inventory: a
  `GET /api/2.0/serving-endpoints` response, plus an optional `model_services`
  array holding `GET /api/2.1/unity-catalog/model-services` results. Cases
  without it (`disabled`, `unavailable`) have no endpoints.
- `cases/<name>/expected-endpoints.json`: normalized `WorkspaceEndpoint` list.
- `cases/<name>/expected-effective-catalog.json`: the `EffectiveModelCatalog`.
- `cases/<name>/expected-search-index.json`: the effective search index.
- `cases/<name>/expected-queries.json`: record ids from `search` (limit 5),
  `filters`, `resolve` (`null` for no match), the sorted `accessible` ids, and the
  invocation `routes` (`null` for no route).

## Checking a case

For each case: parse `serving-endpoints.json`, normalize it, build the effective
catalog over `public-catalog.json` with `case.json`'s `refresh` as the workspace
state, and build the effective search index. Compare each result to its golden
after dropping `null` and `undefined` object members: goldens omit null members
of optional fields (Python `dump_published_json`), and key order is not
significant. Then run the `case.json` queries through a workspace-enriched
client and compare ids in order.

Regenerate goldens after an intentional Python change with
`UPDATE_WORKSPACE_GOLDENS=1 uv run --project packages/py/core pytest packages/py/core/tests/test_workspace_overlay.py`
(the writers are skipped without that variable), then run
`bun run test:polyglot` to confirm the TypeScript implementation still matches.
