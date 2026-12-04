# Design

## Context

See `proposal.md` for motivation and `specs/browser-package-safety/spec.md` for the required behavior.

Version `0.3.1` builds Node and browser entry points separately but writes both split graphs into the same `dist` directory. The browser entry supports optional WebSocket catalog sources through peers and the published browser graph contains a lazy chunk that imports those peers.

The existing browser safety test compiles `src/browser.ts` while externalizing dependencies. It proves the source build does not inline obvious Node modules, but it does not install the packed artifact as a downstream application would. In a Vite/Rolldown consumer, the published package fails in two configurations:

- without the optional peers, Vite replaces them with optional-peer stubs that do not export `createPynectClient` or `defineChannel`;
- with the peers installed, Vite follows `pynect` through `pyfig` and `loqkit` to the native `fs-ext` binding and Node built-ins.

This surfaced while upgrading RaceTrac from dbx-tools `0.11.9` to releases containing a Direct Genie result-placement fix. The corrective change belongs in the model catalog package rather than in each downstream Vite application.

## Goals / Non-Goals

**Goals:**

- Make the packed `./browser` export invariant to whether optional peers are installed.
- Keep the ordinary browser API and effective-catalog behavior source-compatible.
- Retain optional WebSocket catalog access without placing its server runtime in the default browser graph.
- Catch source-boundary and published-artifact regressions before release.
- Keep Node and browser build products target-specific and independently auditable.

**Non-Goals:**

- Change catalog records, schema version, search, workspace overlay, or cache semantics.
- Change Python client behavior.
- Add a RaceTrac or dbx-tools bundler workaround.
- Make a Node-native WebSocket implementation run in browsers.
- Generalize the repository into a framework-specific frontend test suite beyond the minimal package-consumer fixture.

## Decisions

### 1. Keep the default browser graph free of optional transport peers

The `./browser` entry will contain only HTTP, in-memory, parsing, query, and browser workspace-connection behavior. It will not statically or dynamically reference packages whose installed implementation can resolve Node built-ins or native addons during ordinary bundler analysis.

WebSocket catalog loading will move behind an explicit browser-safe adapter boundary. The preferred shape is a dedicated optional browser transport entry that registers or supplies the transport to the existing client. The main browser client may continue recognizing `ws:` and `wss:` sources, but it must either dispatch through a registered browser-safe adapter or fail with the stable missing-transport error defined by the spec.

If `pynect` and `@chanx-js/client` expose documented browser-only entry points that contain no Node dependency path, the adapter may use those entry points. Otherwise the browser adapter must use a genuinely browser-safe implementation or WebSocket support remains an explicit opt-in package surface. Installing the Node peers alone must never change the default browser graph.

**Alternative considered:** Mark the peers external in downstream Vite configuration. Rejected because every consumer would need a package-specific workaround and the resulting browser runtime could still encounter unresolved imports.

**Alternative considered:** Trust and compile `fs-ext`. Rejected because a native filesystem lock binding is not a browser dependency and successful native compilation would not make the graph browser-compatible.

### 2. Stage Node and browser outputs independently

The build will emit Node and browser artifacts into separate temporary directories with target-specific chunk names. The packaging step will then copy the intended entry files and their target-local chunks into `dist`, rejecting filename collisions and cross-target imports.

This preserves split loading where useful while preventing a chunk created for one target from being reused, overwritten, or referenced by the other target. The final artifact check will recursively inspect imports from `dist/browser.js` and confirm every referenced file belongs to the browser staging manifest.

**Alternative considered:** Disable splitting for every entry. Rejected as the default because it can duplicate large generated schemas and removes lazy transport loading from Node. It remains an acceptable fallback for the browser entry if a single-file browser artifact is simpler and meets size and compatibility checks.

### 3. Add a browser-boundary lint and package-graph check

Add a repository command dedicated to the browser boundary and include it in routine `check` and release validation. The check will start from `src/browser.ts`, resolve repository-local imports, and reject browser-reachable imports of:

- Node built-ins and their unprefixed aliases;
- native `.node` addons;
- filesystem or process cache modules;
- the Node entry point;
- optional transport peer roots or subpaths not explicitly allowlisted as browser-safe.

The same command will inspect the built browser artifact recursively, so generated chunk composition is covered in addition to source imports. Diagnostics will print the shortest import chain from `src/browser.ts` or `dist/browser.js` to the forbidden module.

Use existing TypeScript/Bun capabilities where practical rather than adding a general lint framework solely for this rule. If the repository later adopts a shared linter with import-boundary support, this rule may move there without changing the behavior contract.

**Alternative considered:** Rely only on a source regular expression. Rejected because the regression is transitive and appears in generated split chunks.

### 4. Validate the packed artifact in a downstream bundler matrix

Add an integration test that runs after `bun pm pack` and installs the tarball into a minimal browser fixture. The fixture will build an import of `@dbx-tools/dbx-model-catalog/browser` through Vite/Rolldown in two modes:

1. optional WebSocket peers absent;
2. optional WebSocket peers installed.

Both modes must complete a production build and scan emitted assets for Node built-ins, `.node` references, `fs-ext`, and server-only cache/process modules. The fixture will import and exercise at least one parser or in-memory catalog operation so tree-shaking cannot remove the package completely.

The test uses the packed artifact, not workspace source aliases, because manifest exports, prepack output, chunk layout, peer resolution, and package-manager behavior are part of the failure. It belongs in the release gate because source tests alone cannot establish publishability.

**Alternative considered:** Keep only the existing `Bun.build` source test. Rejected because it externalizes dependencies and passed while the published package failed in Vite.

### 5. Preserve package compatibility and document the optional transport boundary

The `./browser` export and all documented non-WebSocket APIs retain their names and behavior. If browser WebSocket use requires a new adapter import, document it as an explicit optional transport setup and provide a migration note for the prior implicit peer behavior.

The Node entry continues accepting WebSocket sources with its Node-capable optional peers. Node package behavior must have its own focused regression test so browser isolation does not remove Node transport support.

### 6. Fold compatible Dependabot workflow updates into validation

The open Dependabot changes update only pinned GitHub Actions used by checks, release packaging, catalog refresh, and container publication. Apply the `actions/setup-node`, `astral-sh/setup-uv`, `actions/download-artifact`, and `docker/login-action` updates in this change because they do not alter the model catalog package graph or downstream runtime behavior.

The two previously green updates already establish compatibility. The two failed Dependabot runs failed in a stale catalog-search assertion unrelated to their workflow-only diffs; the current branch has since corrected that assertion. Re-run the full repository validation after applying all four pins rather than treating those historical failures as action incompatibility.

## Risks / Trade-offs

- [A new browser transport entry changes setup for existing WebSocket browser callers] → Keep ordinary APIs unchanged, provide a short migration example, and retain a stable error that names the missing opt-in transport.
- [Static graph validation reports false positives for type-only imports] → Resolve the emitted runtime graph and ignore imports erased by TypeScript.
- [Packed consumer tests increase release time] → Keep fixtures minimal, reuse one packed tarball, and run only the two dependency states needed to protect the boundary.
- [Separate staging produces orphaned or duplicate chunks] → Generate target manifests, copy only reachable files, and reject collisions or unreferenced target chunks during artifact validation.
- [Vite behavior changes across releases] → Pin the fixture version through the repository catalog and keep the static boundary check as the bundler-independent first line of defense.

## Migration Plan

1. Add a failing packed-package Vite fixture reproducing the absent-peer and installed-peer failures from `0.3.1`.
2. Add the source and emitted-artifact browser boundary checker and connect it to routine validation.
3. Separate Node and browser build staging and verify target-local chunk manifests.
4. Isolate or replace the browser WebSocket transport so the default browser graph no longer reaches Node peers.
5. Update browser and WebSocket documentation, package exports if required, and package-surface tests.
6. Run package tests, full repository checks, packed consumer builds, and strict OpenSpec validation.
7. Apply and validate compatible open Dependabot GitHub Actions upgrades.
8. Publish a patch release and verify dbx-tools and RaceTrac can install it and complete their browser builds without consumer-specific configuration.

Rollback is a package patch release restoring the previous exports while retaining the new consumer fixture as a release blocker. Downstream applications remain on model catalog `0.1.x` or dbx-tools `0.11.9` until a corrected package is available.
