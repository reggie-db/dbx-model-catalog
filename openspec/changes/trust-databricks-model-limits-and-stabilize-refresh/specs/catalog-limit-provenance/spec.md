# Spec Delta

## Purpose

Defines which authorities may supply Databricks model limits, how conflicts are resolved, and how the supporting source of each populated limit is exposed.

## ADDED Requirements

### Requirement: Databricks metadata precedence
The catalog SHALL prefer Databricks metadata over conflicting provider metadata, with live workspace values taking precedence over public Databricks documentation in an effective workspace catalog.

#### Scenario: Live workspace value conflicts with public documentation
- **WHEN** a workspace Serving Endpoints response explicitly supplies a model limit that differs from the downloaded public catalog
- **THEN** the effective workspace catalog publishes the live value
- **AND** attributes the effective value to the workspace endpoint response

#### Scenario: Public Databricks value conflicts with provider data
- **WHEN** public Databricks documentation supplies a model limit that differs from a matched provider record
- **THEN** the public catalog publishes the Databricks value
- **AND** does not replace it with the provider value

#### Scenario: Workspace supplies no limit override
- **WHEN** workspace endpoint metadata does not supply a limit member
- **THEN** the effective workspace catalog retains the trusted public catalog member

### Requirement: Provider-delegated limits
The public catalog SHALL publish provider token limits only when Databricks documentation delegates the relevant limit to that provider and Databricks supplies no conflicting model-specific value.

#### Scenario: Delegated model has provider limits
- **WHEN** a documented Databricks model is an OpenAI, Google Gemini, or Anthropic model and has a matched provider record
- **AND** Databricks documentation delegates those limits without supplying a conflicting value
- **THEN** the public catalog publishes the matched provider context, input, and output limits that are present
- **AND** the catalog attributes those members to both the Databricks delegation statement and the provider-derived source

#### Scenario: Delegated model lacks one provider limit
- **WHEN** a delegated model's provider record omits a context, input, or output limit member
- **THEN** the catalog omits that member rather than inferring or calculating it

### Requirement: Databricks-hosted model limits
The public catalog SHALL publish token limits for models outside delegated provider families only when Databricks documentation states the specific limit for that model.

#### Scenario: Open model has a Databricks output limit
- **WHEN** the Databricks limits page lists a maximum output-token value for a hosted open model
- **THEN** the catalog publishes that value as `limits.output`
- **AND** the value is attributed to the Databricks limits page

#### Scenario: Open model has an explicit Databricks context window
- **WHEN** the Databricks supported-model description states a numeric context window for a hosted open model
- **THEN** the catalog publishes that value as `limits.context`
- **AND** the value is attributed to that model's Databricks documentation section

#### Scenario: Open model context is not documented
- **WHEN** Databricks documentation does not state a context or input limit for a hosted open model
- **THEN** the public catalog omits `limits.context` and `limits.input` even when an external provider dataset has values

#### Scenario: Maverick publishes only the documented output limit
- **WHEN** the catalog builds the Meta Llama 4 Maverick record from current Databricks documentation
- **THEN** `limits.output` is `8192`
- **AND** `limits.context` and `limits.input` are absent

### Requirement: Per-member limit provenance
The public and effective catalogs SHALL expose source attribution for every populated token-limit member without requiring all members to share one source.

#### Scenario: Limits combine multiple authorities
- **WHEN** a model's context and output limits come from different supported sources
- **THEN** the source map identifies the authority for `limits.context` and `limits.output` separately
- **AND** the aggregate `limits` source entry includes the union of those authorities for backward-compatible discovery

#### Scenario: Limit member is omitted
- **WHEN** a token-limit member is not published
- **THEN** the catalog does not publish a source entry claiming support for that missing member

### Requirement: Descriptions remain live Databricks content
The public catalog SHALL derive model descriptions from current Databricks supported-model documentation rather than introducing manually maintained description overrides.

#### Scenario: Databricks description changes
- **WHEN** a supported-model description changes in the source page and a refresh succeeds
- **THEN** the newly published catalog contains the refreshed Databricks description
- **AND** the description remains attributed to the model's Databricks documentation section
