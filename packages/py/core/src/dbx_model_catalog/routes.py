"""Invocation routes: which workspace path to call for a catalog record or workspace endpoint.

The rules live in ``WORKSPACE_OVERLAY_RULES.invocation`` so the Node client
derives identical routes. A route never invokes anything; callers send their own
request to ``path`` on the workspace host.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Literal
from urllib.parse import quote

from pydantic import BaseModel, ConfigDict, Field

from .models import CatalogModel
from .serving_endpoints import WorkspaceEndpoint
from .workspace_rules import WORKSPACE_OVERLAY_RULES

InvocationVia = Literal["unity_gateway", "serving_endpoint"]


class InvocationRoute(BaseModel):
    """Where to send a request for one model."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    via: InvocationVia = Field(
        description="unity_gateway: send name as the request model. serving_endpoint: name is the endpoint."
    )
    name: str = Field(min_length=1, description="Unity Gateway model service name, or serving endpoint name.")
    path: str = Field(min_length=1, description="Request path on the workspace host.")
    api_type: str | None = Field(
        default=None,
        description="Unity Gateway API type the path targets, such as mlflow/v1/chat/completions.",
    )


def endpoint_route(endpoint: WorkspaceEndpoint, *, api_type: str | None = None) -> InvocationRoute | None:
    """Route for a normalized workspace endpoint.

    A serving endpoint always routes to its invocations path. A model service
    routes through Unity Gateway with ``api_type`` when the service supports it,
    else the first supported default for its catalog type, else its first
    supported API type; ``None`` when no API type applies.
    """
    if endpoint.kind == "serving_endpoint":
        return _serving(endpoint.name)
    api = _gateway_api(endpoint.api_types or [], endpoint.type.value if endpoint.type else None, api_type)
    return _gateway(endpoint.name, api) if api else None


def record_route(
    record: CatalogModel,
    *,
    api_type: str | None = None,
    cloud: str | None = None,
) -> InvocationRoute | None:
    """Route from published availability alone, preferring Unity Gateway.

    Considers ``cloud``'s deployment, or every non-retired deployment in cloud
    order. A ``service_name`` routes through Unity Gateway when ``api_type`` is
    given or the record's type has a default API type; otherwise an
    ``endpoint_name`` routes to its serving endpoint. A gateway-only deployment
    publishes no ``endpoint_name``.
    """
    clouds = [cloud] if cloud is not None else sorted(record.availability)
    deployments = [
        record.availability[name]
        for name in clouds
        if name in record.availability and record.availability[name].status.value != "retired"
    ]
    api = _gateway_api([], record.type.value, api_type)
    for deployment in deployments:
        if deployment.service_name and api:
            return _gateway(deployment.service_name, api)
    for deployment in deployments:
        if deployment.endpoint_name:
            return _serving(deployment.endpoint_name)
    return None


def _gateway_api(supported: Sequence[str], model_type: str | None, requested: str | None) -> str | None:
    if requested:
        return requested if not supported or requested in supported else None
    for candidate in WORKSPACE_OVERLAY_RULES.invocation.default_api_types.get(model_type or "", ()):
        if not supported or candidate in supported:
            return candidate
    return supported[0] if supported else None


def _serving(name: str) -> InvocationRoute:
    path = WORKSPACE_OVERLAY_RULES.invocation.serving_endpoint_path.replace("{name}", quote(name, safe=""))
    return InvocationRoute(via="serving_endpoint", name=name, path=path)


def _gateway(name: str, api_type: str) -> InvocationRoute:
    path = WORKSPACE_OVERLAY_RULES.invocation.unity_gateway_path.replace("{api_type}", api_type.strip("/"))
    return InvocationRoute(via="unity_gateway", name=name, path=path, api_type=api_type)


__all__ = ["InvocationRoute", "InvocationVia", "endpoint_route", "record_route"]
