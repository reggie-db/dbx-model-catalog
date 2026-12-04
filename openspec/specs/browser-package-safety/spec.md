# browser-package-safety Specification

## Purpose

Ensures the published JavaScript browser entry remains consumable by real browser applications without exposing Node-only runtimes, native addons, or optional server transports.

## Requirements

### Requirement: Browser export has a browser-only dependency graph
The published `@dbx-tools/dbx-model-catalog/browser` export SHALL resolve only browser-compatible modules and SHALL NOT require Node built-ins, native addons, filesystem caches, process helpers, or server-only package entry points.

#### Scenario: Browser consumer installs ordinary catalog dependencies
- **WHEN** a browser application imports the published `./browser` export and runs its production bundle
- **THEN** the bundle completes without resolving Node built-ins or native addon files
- **AND** the resulting browser graph contains no server-only catalog cache or process modules

#### Scenario: Optional WebSocket peers are installed elsewhere in the application
- **WHEN** a browser application has `pynect` and `@chanx-js/client` installed transitively or directly
- **THEN** importing the published `./browser` export still produces the same browser-only dependency boundary
- **AND** peer installation does not make Node-only peer internals reachable from the browser bundle

### Requirement: Optional transports remain explicitly isolated
Optional WebSocket catalog transport SHALL load only when a caller selects a supported WebSocket source, and its availability SHALL NOT affect HTTP, in-memory, or workspace-enriched browser clients.

#### Scenario: Browser client uses the default public catalog
- **WHEN** a browser caller creates a client without a WebSocket source
- **THEN** no optional WebSocket transport package is loaded
- **AND** ordinary catalog operations remain available

#### Scenario: Browser client selects a WebSocket source without its browser-safe transport
- **WHEN** a caller selects a WebSocket source and the required browser-safe transport is unavailable
- **THEN** client construction fails with a stable error naming the missing opt-in transport
- **AND** the failure does not reference a Node native module or package-manager install script

### Requirement: Packed browser artifact is consumer-build compatible
Release validation SHALL build representative browser consumers from the packed npm artifact rather than relying only on source-entry compilation.

#### Scenario: Packed package with optional peers absent
- **WHEN** the release candidate is packed and installed in a minimal Vite or Rolldown browser fixture without optional WebSocket peers
- **THEN** a production bundle importing `@dbx-tools/dbx-model-catalog/browser` succeeds

#### Scenario: Packed package with optional peers installed
- **WHEN** the same packed package is installed in a browser fixture that also installs the optional WebSocket peers
- **THEN** the production bundle succeeds
- **AND** the emitted browser assets do not include Node native addon references

### Requirement: Browser boundary violations fail before release
The repository SHALL enforce a static browser dependency-boundary check in its routine validation and release gates.

#### Scenario: Browser-reachable source imports a forbidden runtime
- **WHEN** a module reachable from the browser entry imports a Node built-in, native addon, filesystem cache, process helper, or server-only optional peer path
- **THEN** linting or an equivalent static package-graph check fails with the import path that crossed the boundary

#### Scenario: Build output links Node and browser target chunks
- **WHEN** generated browser output references a chunk produced for the Node target or a chunk containing forbidden runtime imports
- **THEN** artifact validation fails before package publication

### Requirement: Existing browser APIs remain compatible
The browser package SHALL preserve existing HTTP, in-memory, workspace-connection, parsing, and query APIs while correcting package isolation.

#### Scenario: Existing browser consumer upgrades
- **WHEN** an application using documented non-WebSocket browser APIs upgrades to the corrected package
- **THEN** its imports and API calls remain source-compatible
- **AND** catalog records, effective workspace overlay semantics, and public schema behavior remain unchanged
