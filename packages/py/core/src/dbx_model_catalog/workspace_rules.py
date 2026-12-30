"""Data-only Serving Endpoints normalization rules shared with the Node client.

The rules live in ``schema/workspace-overlay-rules.json``. ``generate.ts`` writes
the same table to ``packages/js/client/src/_generated/workspace-rules.ts`` as
``WORKSPACE_OVERLAY_RULES`` so both languages read one set of field paths,
mappings, placeholders, and workspace identity rules.
"""

from __future__ import annotations

from importlib.resources import files
from typing import Literal

from pydantic import BaseModel, ConfigDict, JsonValue

from .models import Modalities, Type

IdentityCandidateKind = Literal[
    "endpoint_name",
    "served_entity",
    "foundation_model",
    "external_model",
    "model_service",
]


class _Rules(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class PrincipalRules(_Rules):
    """Non-secret principal lookup used to isolate persistent workspace caches."""

    path: str
    fields: tuple[str, ...]


class CacheRules(_Rules):
    refresh_interval_seconds: float
    stale_ttl_seconds: float


class IdentityFieldRule(_Rules):
    kind: IdentityCandidateKind
    path: tuple[str, ...]
    join: tuple[str, ...] | None = None


class TaskTypeRule(_Rules):
    type: Type
    modalities: Modalities


class OverlayFieldRule(_Rules):
    """Copy normalized endpoint ``source`` to effective record ``target`` (dotted paths)."""

    target: str
    source: str
    unmatched_only: bool = False


class RuntimeSearchQuality(_Rules):
    leaderboard: float
    benchmark: float
    version: float
    freshness: float
    lifecycle: float


class WorkspaceIdentityRules(_Rules):
    """How a workspace cache identity is derived: headers, then host patterns or query parameters, then the host."""

    header_names: tuple[str, ...]
    host_patterns: tuple[str, ...]
    query_parameters: tuple[str, ...]


class ModelServiceApiTask(_Rules):
    """Serving task whose type and modalities a model service supporting ``api_type`` takes."""

    api_type: str
    task: str


class ModelServiceIdentityRule(_Rules):
    """Identity read from a model service field; ``strip_prefix`` removes a resource-name prefix."""

    kind: IdentityCandidateKind
    path: tuple[str, ...]
    strip_prefix: str | None = None


class ModelServiceRules(_Rules):
    """Unity Gateway model service discovery and normalization."""

    path: str
    parents: tuple[str, ...]
    query: dict[str, str]
    name_prefix: str
    identity_fields: tuple[ModelServiceIdentityRule, ...]
    foundation_parents: tuple[str, ...]
    api_type_tasks: tuple[ModelServiceApiTask, ...]
    description_fields: tuple[tuple[str, ...], ...]
    external_destination_types: tuple[str, ...]
    foundation_destination_types: tuple[str, ...]


EndpointKind = Literal["serving_endpoint", "model_service"]


class InvocationRules(_Rules):
    """Request paths for invoking a model, and the Unity Gateway API types tried by catalog type."""

    serving_endpoint_path: str
    unity_gateway_path: str
    default_api_types: dict[str, tuple[str, ...]]


class WorkspaceOverlayRules(_Rules):
    contract_version: int
    serving_endpoints_path: str
    model_services: ModelServiceRules
    # Overlay values merge per field: the first kind listed that supplies a value wins,
    # and later kinds fill fields earlier kinds leave empty, before the public record.
    endpoint_kind_precedence: tuple[EndpointKind, ...]
    invocation: InvocationRules
    principal: PrincipalRules
    cache: CacheRules
    identity_fields: tuple[IdentityFieldRule, ...]
    model_service_prefixes: tuple[str, ...]
    display_name_fields: tuple[tuple[str, ...], ...]
    display_name_tag_keys: tuple[str, ...]
    description_fields: tuple[tuple[str, ...], ...]
    family_fields: tuple[tuple[str, ...], ...]
    profile_fields: tuple[tuple[str, ...], ...]
    profile_keys: tuple[str, ...]
    capability_fields: dict[str, tuple[str, ...]]
    task_types: dict[str, TaskTypeRule]
    overlay_fields: tuple[OverlayFieldRule, ...]
    # Schema-v16 values required on a record synthesized for an unmatched endpoint.
    # They are not facts: the effective catalog marks each one with the
    # ``placeholder`` field origin (for example ``capabilities.web_search: false``
    # means "not known to be supported", never "unsupported").
    placeholders: dict[str, JsonValue]
    runtime_search_quality: RuntimeSearchQuality
    provider_prefixes: tuple[str, ...]
    provider_families: tuple[str, ...]
    workspace_identity: WorkspaceIdentityRules


WORKSPACE_OVERLAY_RULES = WorkspaceOverlayRules.model_validate_json(
    files(__package__)
    .joinpath("schema", "workspace-overlay-rules.json")
    .read_text(encoding="utf-8")
)

__all__ = [
    "EndpointKind",
    "IdentityCandidateKind",
    "WORKSPACE_OVERLAY_RULES",
    "WorkspaceOverlayRules",
]
