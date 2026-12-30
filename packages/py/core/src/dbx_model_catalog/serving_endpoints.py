"""Serving Endpoints and model services wire models and catalog-owned endpoint normalization.

The wire models validate the raw ``GET /api/2.0/serving-endpoints`` JSON and the
Unity Gateway ``GET /api/2.1/unity-catalog/model-services`` JSON. The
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
from .workspace_rules import WORKSPACE_OVERLAY_RULES, EndpointKind, IdentityCandidateKind

SERVING_ENDPOINTS_PATH = WORKSPACE_OVERLAY_RULES.serving_endpoints_path
MODEL_SERVICES_PATH = WORKSPACE_OVERLAY_RULES.model_services.path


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
    image_input: bool | None = None
    reasoning: bool | None = None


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


class ModelServiceCapabilities(_Wire):
    """Explicit model service capabilities reported by Unity Gateway."""

    function_calling: bool | None = None
    image_input: bool | None = None
    reasoning: bool | None = None


class PayPerTokenDestinationConfig(_Wire):
    model: str | None = None


class ProvisionedThroughputDestinationConfig(_Wire):
    model_serving_endpoint: str | None = None


class ExternalDestinationTarget(_Wire):
    model: str | None = None


class ExternalDestinationConfig(_Wire):
    model_provider_service: str | None = None
    target: ExternalDestinationTarget | None = None


class ModelServiceDestination(_Wire):
    """One routing destination of a model service (listed with ``view=FULL``)."""

    name: str | None = None
    destination_type: str | None = None
    traffic_percentage: float | None = None
    pay_per_token_config: PayPerTokenDestinationConfig | None = None
    provisioned_throughput_config: ProvisionedThroughputDestinationConfig | None = None
    external_model_config: ExternalDestinationConfig | None = None


class ModelServiceRouting(_Wire):
    destinations: list[ModelServiceDestination] = []


class ModelServiceConfig(_Wire):
    routing: ModelServiceRouting | None = None


class ModelService(_Wire):
    """One Unity Gateway model service from ``GET /api/2.1/unity-catalog/model-services``."""

    name: str | None = None
    id: str | None = None
    comment: str | None = None
    supported_api_types: list[str] = []
    capabilities: ModelServiceCapabilities | None = None
    config: ModelServiceConfig | None = None


class ModelServicesResponse(_Wire):
    """Raw ``GET /api/2.1/unity-catalog/model-services`` response body."""

    model_services: list[ModelService] = []


class ServingEndpointsResponse(_Wire):
    """Raw workspace inventory: the ``GET /api/2.0/serving-endpoints`` body plus model services.

    ``model_services`` holds every Unity Gateway model service listed for the
    configured parents; it is absent from the Serving Endpoints response itself.
    """

    endpoints: list[ServingEndpoint] = []
    model_services: list[ModelService] = []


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
    image_input: bool | None = Field(default=None, description="Accepts image input, as Unity Gateway reports it.")
    reasoning: bool | None = Field(default=None, description="Reasoning model, as Unity Gateway reports it.")


class WorkspaceEndpoint(BaseModel):
    """Catalog-owned normalized Serving Endpoints record."""

    model_config = ConfigDict(extra="forbid")

    name: str = Field(
        min_length=1,
        description=(
            "Invocable name: the serving endpoint name, or the model service's "
            "three-part name (catalog.schema.service) to send as the Unity Gateway model."
        ),
    )
    kind: EndpointKind = Field(
        description=(
            "serving_endpoint: query through /serving-endpoints. model_service: query "
            "through Unity Gateway (/ai-gateway) with name as the model."
        )
    )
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
    api_types: list[str] | None = Field(
        default=None,
        description="Unity Gateway API types a model service supports, such as mlflow/v1/responses.",
    )


def normalize_serving_endpoints(
    response: ServingEndpointsResponse | Mapping[str, Any],
) -> list[WorkspaceEndpoint]:
    """Validate a raw inventory and normalize every named endpoint and model service, sorted by name.

    Entries without a name are skipped; a repeated name keeps its first entry,
    serving endpoints before model services.
    """
    parsed = ServingEndpointsResponse.model_validate(response)
    endpoints: dict[str, WorkspaceEndpoint] = {}
    for endpoint in parsed.endpoints:
        if (name := _text(endpoint.name)) and name not in endpoints:
            endpoints[name] = normalize_serving_endpoint(endpoint)
    for service in parsed.model_services:
        if (name := model_service_name(service.name)) and name not in endpoints:
            endpoints[name] = normalize_model_service(service)
    return [endpoints[name] for name in sorted(endpoints)]


def normalize_model_services(
    response: ModelServicesResponse | Mapping[str, Any],
) -> list[WorkspaceEndpoint]:
    """Validate a raw model services listing and normalize every named service, sorted by name."""
    parsed = ModelServicesResponse.model_validate(response)
    return normalize_serving_endpoints({"model_services": parsed.model_dump(mode="json")["model_services"]})


def model_service_name(value: str | None) -> str | None:
    """Three-part model service name from a ``model-services/<catalog>.<schema>.<service>`` resource name."""
    text = _text(value)
    prefix = WORKSPACE_OVERLAY_RULES.model_services.name_prefix
    if text and text.startswith(prefix):
        text = _text(text[len(prefix):])
    return text


def normalize_model_service(
    service: ModelService | Mapping[str, Any],
) -> WorkspaceEndpoint:
    """Normalize one Unity Gateway model service through the shared rules table."""
    parsed = ModelService.model_validate(service)
    raw = parsed.model_dump(mode="json", exclude_none=True)
    rules = WORKSPACE_OVERLAY_RULES
    service_rules = rules.model_services
    name = model_service_name(parsed.name) or ""
    api_types = list(dict.fromkeys(value for item in parsed.supported_api_types if (value := _text(item))))
    task = next(
        (rule.task for rule in service_rules.api_type_tasks if rule.api_type in api_types),
        None,
    )
    task_type = rules.task_types.get(task) if task else None
    destinations = {
        destination.destination_type
        for destination in (parsed.config.routing.destinations if parsed.config and parsed.config.routing else [])
        if destination.destination_type
    }
    parent = "schemas/" + name.rsplit(".", 1)[0] if "." in name else ""
    return WorkspaceEndpoint(
        name=name,
        kind="model_service",
        description=_first_text(raw, service_rules.description_fields),
        type=task_type.type if task_type else None,
        modalities=task_type.modalities if task_type else None,
        source=(
            WorkspaceEndpointSource.external
            if destinations & set(service_rules.external_destination_types)
            else WorkspaceEndpointSource.foundation
            if destinations & set(service_rules.foundation_destination_types)
            or parent in service_rules.foundation_parents
            else WorkspaceEndpointSource.custom
        ),
        capabilities=WorkspaceEndpointCapabilities(
            **{
                key: next(
                    (value for value in _values(raw, path) if isinstance(value, bool)),
                    None,
                )
                for key, path in rules.capability_fields.items()
            }
        ),
        identities=_model_service_identities(name, raw),
        api_types=api_types or None,
    )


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
        kind="serving_endpoint",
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


def _model_service_identities(name: str, raw: Mapping[str, Any]) -> list[IdentityCandidate]:
    """The service name, then routing destination identities in rule order, deduplicated by value."""
    rules = WORKSPACE_OVERLAY_RULES
    candidates = [IdentityCandidate(kind="model_service", value=name)] if name else []
    seen = {name}
    for rule in rules.model_services.identity_fields:
        for node in _values(raw, rule.path):
            value = _text(node)
            if value and rule.strip_prefix and value.startswith(rule.strip_prefix):
                value = _text(value[len(rule.strip_prefix):])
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
    "ExternalDestinationConfig",
    "ExternalDestinationTarget",
    "ExternalModel",
    "FoundationModel",
    "IdentityCandidate",
    "MODEL_SERVICES_PATH",
    "ModelService",
    "ModelServiceCapabilities",
    "ModelServiceConfig",
    "ModelServiceDestination",
    "ModelServiceRouting",
    "ModelServicesResponse",
    "PayPerTokenDestinationConfig",
    "ProvisionedThroughputDestinationConfig",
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
    "model_service_name",
    "normalize_family",
    "normalize_model_service",
    "normalize_model_services",
    "normalize_serving_endpoint",
    "normalize_serving_endpoints",
]
