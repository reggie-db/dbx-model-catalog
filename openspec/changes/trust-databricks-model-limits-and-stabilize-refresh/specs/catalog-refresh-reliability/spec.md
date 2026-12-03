# Spec Delta

## Purpose

Ensures automated public catalog refreshes remain credential-free with respect to Databricks workspaces, retrieve required public sources reliably, and publish complete changed artifacts.

## ADDED Requirements

### Requirement: Public refresh is workspace-independent
Automated public catalog generation SHALL succeed without a Databricks workspace URL, profile, access token, workspace client, or workspace-specific endpoint response.

#### Scenario: Scheduled refresh has no workspace configuration
- **WHEN** the GitHub Actions catalog refresh runs with only repository and public-source credentials
- **THEN** it generates and validates the complete public catalog
- **AND** does not attempt to call a workspace Serving Endpoints API

#### Scenario: Client later supplies workspace configuration
- **WHEN** an application downloads a catalog generated without workspace configuration and initializes a client with workspace access
- **THEN** the client can enrich that public catalog at runtime
- **AND** no workspace-specific data needs to be committed to GitHub

#### Scenario: Client supplies no workspace configuration
- **WHEN** an application uses a catalog client without workspace connection information
- **THEN** the client operates from the public catalog alone
- **AND** does not report workspace-specific accessibility claims

### Requirement: Authenticated GitHub source retrieval
The scheduled catalog refresh SHALL authenticate GitHub API requests made while collecting catalog source data using the workflow's scoped GitHub token.

#### Scenario: Scheduled LiveBench discovery
- **WHEN** the scheduled refresh requests LiveBench repository metadata from the GitHub API
- **THEN** the request includes authentication derived from the workflow token
- **AND** the request is not limited to the anonymous shared-runner quota

#### Scenario: Local sync without a GitHub token
- **WHEN** a developer runs the sync outside GitHub Actions without a configured GitHub token
- **THEN** the sync can still make the existing unauthenticated public request
- **AND** no credential is required for ordinary local execution

### Requirement: Source failures stop publication
The catalog refresh SHALL fail before publication when a required source cannot be retrieved or parsed.

#### Scenario: GitHub source returns an error
- **WHEN** required LiveBench metadata cannot be retrieved after authentication is applied
- **THEN** the refresh exits unsuccessfully
- **AND** no catalog commit is created from incomplete or stale normalized data

### Requirement: Changed catalog artifacts are published
The scheduled refresh SHALL commit and push all generated catalog aliases and schema-versioned artifacts when normalized source data changes.

#### Scenario: Source data changes
- **WHEN** a successful refresh changes generated JSON, search-index, or SQLite catalog artifacts
- **THEN** the workflow validates the generated artifacts
- **AND** commits the complete artifact set
- **AND** pushes the commit to the configured catalog branch

#### Scenario: Source data is unchanged
- **WHEN** a successful refresh produces no generated artifact differences
- **THEN** the workflow exits successfully without creating an empty commit
