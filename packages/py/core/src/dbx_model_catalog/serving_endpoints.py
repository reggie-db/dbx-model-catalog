"""Serving Endpoints wire models and catalog-owned endpoint normalization.

The wire models validate the raw ``GET /api/2.0/serving-endpoints`` JSON. The
normalizer is driven by :data:`WORKSPACE_OVERLAY_RULES`, which the Node client
imports from the same JSON table, so both languages read identical field paths.
Absent values stay ``None``: a missing capability is unknown, never ``False``.
"""

from __future__ import annotations

import re
from collections.abc import Iterator, Mapping, Sequence
from enum import StrEnum
from typing import Any

from pydantic import BaseModel, ConfigDict, Field

from .models import Modalities, Type
from .workspace_rules import WORKSPACE_OVERLAY_RULES, IdentityCandidateKind

SERVING_ENDPOINTS_PATH = WORKSPACE_OVERLAY_RULES.serving_endpoints_path


class _Wire(BaseModel):
    model_config = ConfigDict(extra="ignore")


class AiGatewayModelProfile(_Wire):
    """AI Gateway relative quality, speed, and cost profile."""

    quality: float | None = None
    speed: float | None = None
    cost: float | None = None


class FoundationModel(_Wire):
    """Foundation model metadata reported for a served entity."""

    name: str | None = None
    display_name: str | None = None
    description: str | None = None
    docs: str | None = None
    model_class: str | None = None
    ai_gateway_model_profile: AiGatewayModelProfile | None = None


class ExternalModel(_Wire):
    """External model provider and name reported for a served entity."""

    name: str | None = None
    provider: str | None = None
    task: str | None = None


class ServedEntity(_Wire):
    """One served entity in a Serving Endpoints configuration."""

    name: str | None = None
    entity_name: str | None = None
    entity_version: str | None = None
    foundation_model: FoundationModel | None = None
    external_model: ExternalModel | None = None


class ServedModel(_Wire):
    """Legacy served model in a Serving Endpoints configuration."""

    name: str | None = None
    model_name: str | None = None
    model_version: str | None = None


class ServingEndpointConfig(_Wire):
    """Served entities and legacy served models for one endpoint."""

    served_entities: list[ServedEntity] = []
    served_models: list[ServedModel] = []


class ServingEndpointState(_Wire):
    """Serving endpoint readiness and configuration update state."""

    ready: str | None = None
    config_update: str | None = None


class ServingEndpointTag(_Wire):
    """User-defined serving endpoint tag."""

    key: str
    value: str | None = None


class ServingEndpointCapabilities(_Wire):
    """Explicit endpoint capabilities reported by the workspace."""

    function_calling: bool | None = None


class ServingEndpoint(_Wire):
    """One serving endpoint from ``GET /api/2.0/serving-endpoints``."""

    name: str | None = None
    id: str | None = None
    description: str | None = None
    task: str | None = None
    state: ServingEndpointState | None = None
    config: ServingEndpointConfig | None = None
    tags: list[ServingEndpointTag] = []
    capabilities: ServingEndpointCapabilities | None = None


class ServingEndpointsResponse(_Wire):
    """Raw ``GET /api/2.0/serving-endpoints`` response body."""

    endpoints: list[ServingEndpoint] = []


class WorkspaceEndpointSource(StrEnum):
    """How the workspace serves the endpoint's model."""

    foundation = "foundation"
    external = "external"
    custom = "custom"


class IdentityCandidate(BaseModel):
    """One exact identity reported for an endpoint."""

    model_config = ConfigDict(extra="forbid")

    kind: IdentityCandidateKind
    value: str


class WorkspaceModelProfile(BaseModel):
    """AI Gateway relative quality, speed, and cost scores."""

    model_config = ConfigDict(extra="forbid")

    quality: float | None = None
    speed: float | None = None
    cost: float | None = None


class WorkspaceEndpointCapabilities(BaseModel):
    """Capabilities the workspace states explicitly; ``None`` means unknown."""

    model_config = ConfigDict(extra="forbid")

    function_calling: bool | None = None


class WorkspaceEndpoint(BaseModel):
    """Catalog-owned normalized Serving Endpoints record."""

    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, description="Invocable serving endpoint name.")
    display_name: str | None = None
    description: str | None = None
    task: str | None = Field(default=None, description="Databricks serving task, such as llm/v1/chat.")
    type: Type | None = Field(default=None, description="Catalog type mapped from a known task.")
    modalities: Modalities | None = Field(
        default=None, description="Modalities mapped from a known task."
    )
    state: str | None = Field(default=None, description="Endpoint readiness, such as READY.")
    source: WorkspaceEndpointSource
    family: str | None = None
    capabilities: WorkspaceEndpointCapabilities
    profile: WorkspaceModelProfile | None = None
    identities: list[IdentityCandidate]


def normalize_serving_endpoints(
    response: ServingEndpointsResponse | Mapping[str, Any],
) -> list[WorkspaceEndpoint]:
    """Validate a raw listing and normalize every named endpoint, sorted by name.

    Endpoints without a name are skipped; a repeated name keeps its first entry.
    """
    parsed = ServingEndpointsResponse.model_validate(response)
    endpoints: dict[str, WorkspaceEndpoint] = {}
    for endpoint in parsed.endpoints:
        if (name := _text(endpoint.name)) and name not in endpoints:
            endpoints[name] = normalize_serving_endpoint(endpoint)
    return [endpoints[name] for name in sorted(endpoints)]


def normalize_serving_endpoint(
    endpoint: ServingEndpoint | Mapping[str, Any],
) -> WorkspaceEndpoint:
    """Normalize one raw endpoint through the shared rules table."""
    parsed = ServingEndpoint.model_validate(endpoint)
    raw = parsed.model_dump(mode="json", exclude_none=True)
    rules = WORKSPACE_OVERLAY_RULES
    entities = parsed.config.served_entities if parsed.config else []
    family = _first_text(raw, rules.family_fields)
    task = _text(parsed.task)
    task_type = rules.task_types.get(task) if task else None
    return WorkspaceEndpoint(
        name=_text(parsed.name) or "",
        display_name=_first_text(raw, rules.display_name_fields) or _tag_display_name(parsed),
        description=_first_text(raw, rules.description_fields),
        task=task,
        type=task_type.type if task_type else None,
        modalities=task_type.modalities if task_type else None,
        state=_text(parsed.state.ready) if parsed.state else None,
        source=(
            WorkspaceEndpointSource.foundation
            if any(entity.foundation_model for entity in entities)
            else WorkspaceEndpointSource.external
            if any(entity.external_model for entity in entities)
            else WorkspaceEndpointSource.custom
        ),
        family=normalize_family(family) if family else None,
        capabilities=WorkspaceEndpointCapabilities(
            **{
                name: next(
                    (value for value in _values(raw, path) if isinstance(value, bool)),
                    None,
                )
                for name, path in rules.capability_fields.items()
            }
        ),
        profile=_profile(raw),
        identities=endpoint_identity_candidates(parsed),
    )


def endpoint_identity_candidates(
    endpoint: ServingEndpoint | Mapping[str, Any],
) -> list[IdentityCandidate]:
    """Return exact identities in rule order, deduplicated by value."""
    parsed = ServingEndpoint.model_validate(endpoint)
    raw = parsed.model_dump(mode="json", exclude_none=True)
    rules = WORKSPACE_OVERLAY_RULES
    seen: set[str] = set()
    candidates: list[IdentityCandidate] = []
    for rule in rules.identity_fields:
        for node in _values(raw, rule.path):
            if rule.join is not None:
                parts = (
                    [_text(node.get(key)) for key in rule.join]
                    if isinstance(node, dict)
                    else [None]
                )
                value = "/".join(parts) if all(parts) else None  # type: ignore[arg-type]
            else:
                value = _text(node)
            if not value or value in seen:
                continue
            seen.add(value)
            kind: IdentityCandidateKind = (
                "model_service"
                if rule.kind in {"served_entity", "foundation_model"}
                and value.startswith(rules.model_service_prefixes)
                else rule.kind
            )
            candidates.append(IdentityCandidate(kind=kind, value=value))
    return candidates


def normalize_family(value: str) -> str | None:
    """Lowercase slug matching published catalog family values."""
    normalized = re.sub(r"[^a-z0-9]+", "-", value.strip().lower()).strip("-")
    return normalized or None


def _profile(raw: Mapping[str, Any]) -> WorkspaceModelProfile | None:
    for path in WORKSPACE_OVERLAY_RULES.profile_fields:
        for node in _values(raw, path):
            if not isinstance(node, dict):
                continue
            values = {
                key: float(node[key])
                for key in WORKSPACE_OVERLAY_RULES.profile_keys
                if isinstance(node.get(key), int | float) and not isinstance(node[key], bool)
            }
            if values:
                return WorkspaceModelProfile(**values)
    return None


def _tag_display_name(endpoint: ServingEndpoint) -> str | None:
    for tag in endpoint.tags:
        if tag.key in WORKSPACE_OVERLAY_RULES.display_name_tag_keys and (
            value := _text(tag.value)
        ):
            return value
    return None


def _first_text(raw: Mapping[str, Any], paths: Sequence[Sequence[str]]) -> str | None:
    for path in paths:
        for value in _values(raw, path):
            if text := _text(value):
                return text
    return None


def _values(node: Any, path: Sequence[str]) -> Iterator[Any]:
    """Walk a rule path; ``*`` expands every list element in order."""
    if not path:
        yield node
        return
    head, rest = path[0], path[1:]
    if head == "*":
        if isinstance(node, list):
            for item in node:
                yield from _values(item, rest)
    elif isinstance(node, dict) and head in node:
        yield from _values(node[head], rest)


def _text(value: Any) -> str | None:
    if not isinstance(value, str):
        return None
    stripped = value.strip()
    return stripped or None


__all__ = [
    "AiGatewayModelProfile",
    "ExternalModel",
    "FoundationModel",
    "IdentityCandidate",
    "SERVING_ENDPOINTS_PATH",
    "ServedEntity",
    "ServedModel",
    "ServingEndpoint",
    "ServingEndpointCapabilities",
    "ServingEndpointConfig",
    "ServingEndpointState",
    "ServingEndpointTag",
    "ServingEndpointsResponse",
    "WorkspaceEndpoint",
    "WorkspaceEndpointCapabilities",
    "WorkspaceEndpointSource",
    "WorkspaceModelProfile",
    "endpoint_identity_candidates",
    "normalize_family",
    "normalize_serving_endpoint",
    "normalize_serving_endpoints",
]
