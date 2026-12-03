# Spec Delta

## Purpose

Defines portable Node and Python connection inputs and secure cache behavior for optional workspace-enriched model catalogs.

## ADDED Requirements

### Requirement: Public-only client default
Catalog clients SHALL require no Databricks workspace configuration to load, search, filter, and resolve records from the public catalog.

#### Scenario: Default Node client
- **WHEN** a Node application connects without workspace options
- **THEN** the client loads the configured or published public catalog
- **AND** does not initialize workspace authentication

#### Scenario: Default Python client
- **WHEN** a Python application constructs a catalog client without workspace options
- **THEN** the client loads the configured or published public catalog
- **AND** does not initialize a Databricks SDK client

### Requirement: Model serving client option
Each catalog client SHALL accept one optional `modelServingClient` (Node) or `model_serving_client` (Python) option whose type is a union of an existing Databricks SDK client, a connection value (`host`, which may be a bare host or a workspace URL, plus `headers`), or a generator returning a connection value. The client SHALL normalize that value internally into one connection and SHALL NOT resolve profiles itself. No separate public wrapper type is required.

#### Scenario: Node model serving client forms
- **WHEN** a Node caller passes `modelServingClient`
- **THEN** it accepts a `@databricks/sdk-experimental` `WorkspaceClient`, a `@databricks/sdk-modelserving` `ModelServingClient`, a `{ host, headers }` connection, or a synchronous or asynchronous connection generator

#### Scenario: Python model serving client forms
- **WHEN** a Python caller passes `model_serving_client=`
- **THEN** it accepts a `databricks.sdk.WorkspaceClient`, a connection value, or a zero-argument connection generator

#### Scenario: Existing SDK client
- **WHEN** `modelServingClient` is an existing Databricks SDK client
- **THEN** endpoint discovery uses that client's authentication
- **AND** no second SDK client is created

#### Scenario: Modern Node SDK client
- **WHEN** `modelServingClient` is a `@databricks/sdk-modelserving` `ModelServingClient`
- **THEN** it lists endpoints through `listInferenceEndpoints`
- **AND** converts the unmarshalled response back to the snake_case Serving Endpoints wire shape before normalization

#### Scenario: Connection value
- **WHEN** `modelServingClient` is a connection value
- **THEN** it sends the value's headers on Serving Endpoints requests to its host

#### Scenario: Connection generator
- **WHEN** `modelServingClient` is a generator
- **THEN** it calls the generator before each refresh and uses the returned host and headers
- **AND** refreshed credentials take effect without reconstructing the catalog client

#### Scenario: Browser-safe model serving client
- **WHEN** a browser caller passes `modelServingClient`
- **THEN** the browser-safe entry point accepts only connection values and generators
- **AND** does not attempt local profile or filesystem credential resolution

### Requirement: Connection input validation
Catalog clients SHALL reject `modelServingClient` values they cannot use before making a request.

#### Scenario: Unsupported source
- **WHEN** `modelServingClient` matches no supported form
- **THEN** it fails with an error listing the supported forms

#### Scenario: Connection value lacks a host
- **WHEN** a static connection value has no host
- **THEN** catalog client construction fails before making a request
- **AND** a generator that returns a value without a host fails that refresh with a validation error

### Requirement: Workspace cache isolation
Workspace overlays SHALL be cached by normalized workspace identity and a non-secret credential or principal identity so data cannot cross workspace or principal boundaries.

#### Scenario: Workspace ID is in the headers
- **WHEN** the supplied or SDK-resolved headers include `X-Databricks-Org-Id` or `X-Databricks-Workspace-Id`
- **THEN** the cache identity uses that workspace ID

#### Scenario: Workspace ID is only in the URL
- **WHEN** the headers carry no workspace ID and the host or URL encodes one (Azure `adb-<id>` host, GCP `<id>.<n>.gcp.databricks.com` host, or an `o=<id>` query parameter)
- **THEN** the cache identity uses the parsed workspace ID

#### Scenario: Workspace ID cannot be determined
- **WHEN** neither the headers nor the host or URL yield a workspace ID
- **THEN** the cache identity uses the supplied host or URL normalized to a lowercase host plus any non-root path

#### Scenario: Two principals use one workspace
- **WHEN** two credential identities access the same workspace host
- **THEN** their cached endpoint inventories use different cache keys

#### Scenario: One principal uses two workspaces
- **WHEN** one credential identity accesses different workspace hosts
- **THEN** each workspace uses a different cache entry

#### Scenario: Model serving client cannot expose host or principal
- **WHEN** `modelServingClient` exposes neither a host nor a current-user lookup, such as a `@databricks/sdk-modelserving` `ModelServingClient`
- **THEN** the client keeps the overlay in session memory only

#### Scenario: Credential identity is unavailable
- **WHEN** a direct connection cannot provide a stable non-secret cache identity
- **THEN** the client does not use a shared persistent workspace cache
- **AND** still permits session-local workspace enrichment

#### Scenario: Cache key is persisted
- **WHEN** a workspace cache entry is stored
- **THEN** raw tokens, authorization headers, and other credential material are absent from the key and cached payload

### Requirement: Refreshing effective catalog cache
Clients SHALL coalesce concurrent refreshes, refresh workspace overlays on a bounded schedule, and expose explicit refresh and eviction controls.

#### Scenario: Concurrent clients request the same overlay
- **WHEN** callers with the same workspace and cache identity request an expired overlay concurrently
- **THEN** they share one in-flight Serving Endpoints refresh

#### Scenario: Cached overlay reaches refresh age
- **WHEN** a cached overlay reaches the default refresh interval
- **THEN** the client can return the cached effective catalog while refreshing it
- **AND** replaces the entry after a successful refresh

#### Scenario: Caller requests refresh or eviction
- **WHEN** a caller explicitly refreshes or clears a workspace catalog entry
- **THEN** the client targets only the matching workspace and credential identity unless a broader clear is explicitly requested

### Requirement: Workspace refresh failure behavior
Workspace enrichment failures SHALL preserve safe access to public catalog data without falsely claiming current workspace accessibility.

#### Scenario: Refresh fails with a bounded cached overlay
- **WHEN** a Serving Endpoints refresh fails and an eligible cached overlay exists
- **THEN** the client returns the stale effective catalog marked with its refresh status and age
- **AND** retains the refresh error for inspection

#### Scenario: Initial workspace discovery fails
- **WHEN** a configured workspace has no cached overlay and endpoint discovery fails
- **THEN** the client remains usable with the public catalog
- **AND** reports that workspace enrichment is unavailable
- **AND** makes no positive workspace accessibility claims

#### Scenario: Public catalog load fails
- **WHEN** neither a configured public catalog nor an eligible cached public catalog can be loaded
- **THEN** client initialization fails rather than constructing an overlay without its public baseline
