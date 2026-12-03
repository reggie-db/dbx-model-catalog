# Spec Delta

## Purpose

Defines how an optional Databricks workspace view is normalized and merged over the public model catalog without making workspace access a publication requirement.

## ADDED Requirements

### Requirement: Optional workspace enrichment
Catalog clients SHALL produce a public-only catalog when no workspace connection is configured and an effective workspace catalog when a connection is configured.

#### Scenario: No workspace connection is configured
- **WHEN** a client loads the catalog without workspace connection information
- **THEN** it returns the downloaded public catalog
- **AND** makes no workspace API request

#### Scenario: Workspace connection is configured
- **WHEN** a client loads the catalog with an authenticated workspace connection
- **THEN** it retrieves the caller's Serving Endpoints metadata
- **AND** merges the normalized live records over the downloaded public catalog

### Requirement: Serving endpoint normalization
The effective catalog SHALL normalize user-visible model metadata supplied by the Serving Endpoints API into catalog-owned records and provenance.

#### Scenario: Foundation model endpoint is returned
- **WHEN** a workspace response contains a foundation model endpoint
- **THEN** the normalized record includes its invocable endpoint name, model identities, task, state, description, family, and service identities when supplied
- **AND** exposes explicit endpoint capabilities and AI Gateway quality, speed, or cost profile values when supplied

#### Scenario: External or custom endpoint is returned
- **WHEN** a workspace response contains an external or custom model endpoint
- **THEN** the normalized record preserves the invocable endpoint name and available served-entity identities
- **AND** does not require the model to exist in the public catalog

#### Scenario: Endpoint capability is absent
- **WHEN** the workspace response does not state a capability
- **THEN** normalization does not convert that absence into a negative capability claim

### Requirement: Deterministic overlay precedence
The effective catalog SHALL prefer explicit live workspace fields, use public Databricks catalog values to fill missing fields, and use delegated provider values only through the public catalog's trusted-source policy.

#### Scenario: Live endpoint field conflicts with public record
- **WHEN** an accessible endpoint explicitly supplies a value that differs from its matched public record
- **THEN** the effective endpoint record uses the live value
- **AND** records workspace provenance for that field

#### Scenario: Live endpoint omits a public field
- **WHEN** an accessible endpoint matches a public record but omits a field present in that record
- **THEN** the effective endpoint record retains the public value
- **AND** retains the public field's existing provenance

#### Scenario: Endpoint matches by a non-primary identity
- **WHEN** an endpoint name, served entity, foundation model, external model, or service identity matches a public record identity
- **THEN** the overlay enriches the endpoint record from that public record
- **AND** preserves the actual invocable endpoint name

### Requirement: Unpublished workspace models
The effective catalog SHALL include accessible endpoints that have no public catalog match by creating minimally populated records from live workspace metadata.

#### Scenario: Private model is available before public documentation
- **WHEN** the workspace exposes an endpoint such as a private or prerelease model that is absent from the public catalog
- **THEN** the effective catalog includes a record keyed by the invocable endpoint name
- **AND** marks its known metadata as workspace-derived

#### Scenario: Unpublished model has sparse metadata
- **WHEN** an unmatched endpoint supplies only an endpoint name and limited serving metadata
- **THEN** the effective catalog creates a valid record with unknown optional fields omitted
- **AND** does not invent provider, limits, capabilities, or lifecycle facts

### Requirement: Workspace accessibility state
The effective catalog SHALL distinguish endpoints accessible in the connected workspace from public catalog records that were not discovered there.

#### Scenario: Public model is discovered in the workspace
- **WHEN** a live endpoint is matched to a public model
- **THEN** the effective catalog marks the invocable endpoint as accessible for the connected workspace

#### Scenario: Public model is not discovered in the workspace
- **WHEN** a public record has no matching live endpoint
- **THEN** the effective catalog retains the public record for reference
- **AND** does not represent that record as confirmed accessible in the workspace

#### Scenario: Multiple endpoints expose one model
- **WHEN** multiple invocable endpoint names map to the same public model identity
- **THEN** each endpoint remains independently addressable
- **AND** each may inherit the same public metadata without losing its endpoint-specific state or capabilities

### Requirement: Workspace overlay provenance
The effective catalog SHALL identify which fields and access claims came from the current workspace overlay without writing workspace-specific data into public artifacts.

#### Scenario: Effective catalog is serialized locally
- **WHEN** a client exposes or persists an effective workspace catalog
- **THEN** workspace-derived values and accessibility claims are identifiable as workspace data
- **AND** public source attribution remains available for inherited values

#### Scenario: Public catalog is generated
- **WHEN** GitHub Actions publishes the public catalog
- **THEN** no workspace host, principal identity, endpoint inventory, or workspace-derived provenance is included
