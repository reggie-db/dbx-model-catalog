"""Effective workspace catalog: normalized live endpoints merged over the public catalog.

The public schema-v16 :class:`ModelCatalog` is unchanged. An
:class:`EffectiveModelCatalog` wraps a merged ``ModelCatalog`` (records keyed by
invocable id) with workspace refresh state and per-endpoint access and field
provenance. Every rule that decides a value comes from
:data:`WORKSPACE_OVERLAY_RULES`, so the Node port can reproduce the result from
the same table and the shared fixtures in ``fixtures/workspace-overlay``.
"""

from __future__ import annotations

import copy
from collections.abc import Iterable, Mapping
from enum import StrEnum
from typing import Any

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field

from .identity import CatalogIdentityIndex
from .models import CatalogModel, CatalogModelRecord, ModelCatalog
from .search import CatalogSearchIndex, CatalogSearchIndexPayload, CatalogSearchQualityScores
from .serving_endpoints import WorkspaceEndpoint
from .workspace_rules import (
    WORKSPACE_OVERLAY_RULES,
    IdentityCandidateKind,
    WorkspaceOverlayRules,
)

EFFECTIVE_CATALOG_CONTRACT_VERSION = WORKSPACE_OVERLAY_RULES.contract_version


class WorkspaceRefreshStatus(StrEnum):
    """Whether, and how currently, workspace enrichment applies."""

    disabled = "disabled"
    current = "current"
    stale = "stale"
    unavailable = "unavailable"


class WorkspaceRefresh(BaseModel):
    """Workspace overlay refresh state for one effective catalog."""

    model_config = ConfigDict(extra="forbid")

    status: WorkspaceRefreshStatus = Field(
        description=(
            "disabled: no workspace connection. current: overlay refreshed within the "
            "refresh interval. stale: a cached overlay served after a failed refresh. "
            "unavailable: discovery failed with no eligible cached overlay, so no "
            "workspace access is claimed."
        )
    )
    workspace: str | None = Field(
        default=None,
        description="Normalized workspace identity: id:<workspace id> or host:<host[/path]>.",
    )
    persistent: bool = Field(
        default=False,
        description="True when the overlay is stored in the shared persistent cache.",
    )
    refreshed_at: AwareDatetime | None = Field(
        default=None, description="When the served endpoint inventory was fetched."
    )
    attempted_at: AwareDatetime | None = Field(
        default=None, description="When the most recent refresh was attempted."
    )
    age_seconds: float | None = Field(
        default=None,
        ge=0,
        description="Age of the served inventory when this catalog was built.",
    )
    error: str | None = Field(default=None, description="Most recent refresh error.")


class FieldOrigin(StrEnum):
    """Where an effective record field value came from."""

    workspace = "workspace"
    public = "public"
    placeholder = "placeholder"


class MatchedPublicIdentity(BaseModel):
    """Public catalog record an endpoint matched, and the endpoint identity that matched it."""

    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, description="Public catalog record id.")
    kind: IdentityCandidateKind
    value: str = Field(min_length=1, description="Endpoint identity that matched exactly.")


class LinkedModelService(BaseModel):
    """Listed Unity Gateway model service that serves the same public record as a serving endpoint."""

    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, description="Model service name, as listed in effective endpoints.")
    api_types: list[str] | None = Field(
        default=None, description="The model service's supported Unity Gateway API types."
    )


class EffectiveEndpoint(WorkspaceEndpoint):
    """Accessible endpoint: normalized live metadata, public match, and field provenance."""

    match: MatchedPublicIdentity | None = None
    model_service: LinkedModelService | None = Field(
        default=None,
        description=(
            "Serving endpoints only: the listed model service matched to the same public "
            "record. Absent for model services and when no listed service matches."
        ),
    )
    fields: dict[str, FieldOrigin] = Field(
        description=(
            "Origin of each overlay or placeholder field (dotted path). Matched "
            "records inherit every unlisted field from the public record, attributed "
            "by the record's sources; placeholder values are schema-required, not facts."
        )
    )


class EffectiveModelCatalog(BaseModel):
    """Public catalog merged with one workspace's accessible endpoints."""

    model_config = ConfigDict(extra="forbid")

    contract_version: int
    catalog: ModelCatalog
    workspace: WorkspaceRefresh
    endpoints: dict[str, EffectiveEndpoint] = Field(
        description=(
            "Accessible endpoints keyed by invocable endpoint name, which is also "
            "the record id in catalog.models when the endpoint has a record. An "
            "unmatched endpoint whose task maps to no catalog type is listed here "
            "only. Records without an entry are public references not confirmed "
            "accessible in the workspace."
        )
    )

    def is_accessible(self, model_id: str) -> bool:
        """True when the workspace listed ``model_id`` as an invocable endpoint."""
        return model_id in self.endpoints


def build_effective_catalog(
    public: ModelCatalog,
    endpoints: Iterable[WorkspaceEndpoint] = (),
    *,
    workspace: WorkspaceRefresh | None = None,
) -> EffectiveModelCatalog:
    """Merge normalized endpoints over ``public`` with live-over-public precedence.

    Rules, in order:

    * Endpoints are processed by name; a repeated name keeps its first entry.
    * The documentation wins for gateway-only models: a serving endpoint named
      like its matched record's documented name is dropped when the record
      publishes that name as no cloud's ``endpoint_name`` and documents an
      active deployment reachable only through Unity Gateway (a
      ``service_name`` without an ``endpoint_name``). Direct queries to it are
      rejected; the model service is the invocable entry.
    * An endpoint matches the first of its identity candidates that the public
      identity index resolves exactly (case-insensitive) or by normalized identity.
    * Endpoints for the same model are peers: those matching the same public
      record, or, when unmatched, sharing an identity value. Each overlay field
      takes the first value in ``endpoint_kind_precedence`` order (a Unity
      Gateway model service, then a serving endpoint, by name within a kind),
      so a serving endpoint fills fields its model service leaves empty and a
      model service overrides its serving endpoint. Peers of the same kind are
      separate deployments and never fill each other's fields.
    * A matched endpoint's record copies the public record, then each merged
      overlay field replaces the public value (origin ``workspace``) and drops
      ``sources[target]``; omitted fields keep the public value and sources
      (origin ``public``).
    * An unmatched endpoint gets a sparse record of placeholders (origin
      ``placeholder``) overlaid with its live fields, including task-derived type
      and modalities. An unmatched endpoint whose task maps to no type gets no
      record (and so no search document): it is listed in ``endpoints`` only,
      with no field origins, because any type would be invented.
    * The record id is always the endpoint name. Public order is kept, an endpoint
      named like a public id replaces that record in place, and other endpoint
      records follow sorted by name. Public records stay without access claims.
    * A matched serving endpoint links ``model_service`` to the listed model
      service matched to the same public record: one named like the record (its
      id or an alias) first, then by name. Linking never uses names alone.
    * Endpoint identity candidates other than the name become aliases only when
      the public identity index does not resolve them and no public record or
      earlier endpoint already claims them (case-insensitive).
    """
    rules = WORKSPACE_OVERLAY_RULES
    refresh = workspace or WorkspaceRefresh(status=WorkspaceRefreshStatus.disabled)
    index = CatalogIdentityIndex(_records(public))
    unique: dict[str, WorkspaceEndpoint] = {}
    for endpoint in endpoints:
        unique.setdefault(endpoint.name, endpoint)
    for name in [name for name, endpoint in unique.items() if _gateway_only(endpoint, public, index)]:
        del unique[name]
    claimed = {
        identity.lower()
        for model_id, model in public.models.items()
        for identity in (model_id, *model.aliases)
    } | {name.lower() for name in unique}

    matches = {name: _match(endpoint, index) for name, endpoint in unique.items()}
    groups = _peer_groups(unique, matches, rules)

    overlays: dict[str, EffectiveEndpoint] = {}
    endpoint_models: dict[str, CatalogModel] = {}
    for name in sorted(unique):
        endpoint = unique[name]
        match = matches[name]
        peers = groups[name]
        if match is None and _merged(peers, "type") is None:
            overlays[name] = EffectiveEndpoint(**endpoint.model_dump(), fields={})
            continue
        matched = public.models[match.id] if match else None
        data, fields = _overlay(endpoint, peers, matched, rules)
        extra = []
        for candidate in endpoint.identities:
            key = candidate.value.lower()
            if (
                candidate.value != name
                and key not in claimed
                and index.resolve(candidate.value) is None
            ):
                claimed.add(key)
                extra.append(candidate.value)
        own_public = match is not None and match.id == name
        data["aliases"] = [*(data["aliases"] if own_public else []), *extra]
        endpoint_models[name] = CatalogModel.model_validate(data)
        overlays[name] = EffectiveEndpoint(
            **endpoint.model_dump(), match=match, fields=fields
        )

    _link_model_services(overlays, public)
    models: dict[str, CatalogModel] = {
        model_id: endpoint_models.get(model_id, model)
        for model_id, model in public.models.items()
    }
    for name in sorted(endpoint_models):
        models.setdefault(name, endpoint_models[name])
    return EffectiveModelCatalog(
        contract_version=EFFECTIVE_CATALOG_CONTRACT_VERSION,
        catalog=(
            ModelCatalog(
                schema_version=public.schema_version,
                updated_at=public.updated_at,
                models=models,
                selection=public.selection,
            )
            if endpoint_models
            else public
        ),
        workspace=refresh,
        endpoints=overlays,
    )


def build_effective_search_index(
    effective: EffectiveModelCatalog,
    public: ModelCatalog,
) -> CatalogSearchIndexPayload:
    """Search documents for every effective record.

    Text fields come from the effective record. Quality scores come from the
    public index built over ``public``: an unchanged public record keeps its
    own, an endpoint record inherits its matched public record's, and an
    unmatched endpoint uses ``runtime_search_quality``.
    """
    catalog = effective.catalog
    public_quality = CatalogSearchIndex.from_catalog(public).quality_scores
    return effective_search_index(effective, public_quality).payload(
        catalog_schema_version=catalog.schema_version,
        updated_at=catalog.updated_at,
    )


def effective_search_index(
    effective: EffectiveModelCatalog,
    public_quality: Mapping[str, CatalogSearchQualityScores],
) -> CatalogSearchIndex:
    """In-memory search index over effective records with reused public quality."""
    runtime = CatalogSearchQualityScores(
        **WORKSPACE_OVERLAY_RULES.runtime_search_quality.model_dump()
    )
    quality: dict[str, CatalogSearchQualityScores] = {}
    for model_id in effective.catalog.models:
        endpoint = effective.endpoints.get(model_id)
        if endpoint is not None:
            source_id = endpoint.match.id if endpoint.match else None
        else:
            source_id = model_id
        quality[model_id] = public_quality.get(source_id or "", runtime)
    return CatalogSearchIndex(
        _records(effective.catalog),
        reference_date=effective.catalog.updated_at.date(),
        quality=quality,
    )


def _records(catalog: ModelCatalog) -> list[CatalogModelRecord]:
    return [
        CatalogModelRecord(id=model_id, **model.model_dump())
        for model_id, model in catalog.models.items()
    ]


def _match(
    endpoint: WorkspaceEndpoint, index: CatalogIdentityIndex
) -> MatchedPublicIdentity | None:
    match = None
    for candidate in endpoint.identities:
        if (resolved := index.resolve(candidate.value)) is not None:
            if match is not None and match.id != resolved.record.id:
                return None
            if match is None:
                match = MatchedPublicIdentity(
                    id=resolved.record.id, kind=candidate.kind, value=candidate.value
                )
    return match


def _link_model_services(overlays: dict[str, EffectiveEndpoint], public: ModelCatalog) -> None:
    """Set ``model_service`` on each matched serving endpoint; see ``build_effective_catalog``."""
    services: dict[str, list[EffectiveEndpoint]] = {}
    for endpoint in overlays.values():
        if endpoint.kind == "model_service" and endpoint.match is not None:
            services.setdefault(endpoint.match.id, []).append(endpoint)
    for endpoint in overlays.values():
        if endpoint.kind != "serving_endpoint" or endpoint.match is None:
            continue
        candidates = services.get(endpoint.match.id)
        if not candidates:
            continue
        record = public.models[endpoint.match.id]
        names = {value.lower() for value in (endpoint.match.id, *record.aliases)}
        service = min(candidates, key=lambda item: (item.name.lower() not in names, item.name))
        endpoint.model_service = LinkedModelService(name=service.name, api_types=service.api_types)


def _gateway_only(endpoint: WorkspaceEndpoint, public: ModelCatalog, index: CatalogIdentityIndex) -> bool:
    """True for a serving endpoint the documentation makes unusable: see ``build_effective_catalog``."""
    if endpoint.kind != "serving_endpoint" or (match := _match(endpoint, index)) is None:
        return False
    record = public.models[match.id]
    name = endpoint.name.lower()
    if name not in {value.lower() for value in (match.id, *record.aliases)}:
        return False
    deployments = record.availability.values()
    if any(item.endpoint_name and item.endpoint_name.lower() == name for item in deployments):
        return False
    return any(
        item.service_name and not item.endpoint_name and item.status.value != "retired"
        for item in deployments
    )


def _peer_groups(
    unique: Mapping[str, WorkspaceEndpoint],
    matches: Mapping[str, MatchedPublicIdentity | None],
    rules: WorkspaceOverlayRules,
) -> dict[str, list[WorkspaceEndpoint]]:
    """Each endpoint's merge chain: peers of higher-precedence kinds, itself, then lower-precedence kinds.

    Matched endpoints are peers when they match the same public record.
    Unmatched endpoints are peers when they share any identity value
    (case-insensitive), transitively. Peers of the endpoint's own kind are
    separate deployments and stay out of its chain; other kinds are ordered by
    ``endpoint_kind_precedence``, then by name.
    """
    parent = {name: name for name in unique}

    def find(name: str) -> str:
        while parent[name] != name:
            parent[name] = parent[parent[name]]
            name = parent[name]
        return name

    owners: dict[str, str] = {}
    for name in sorted(unique):
        match = matches[name]
        keys = (
            [f"public:{match.id}"]
            if match is not None
            else [f"identity:{value.lower()}" for value in (name, *(item.value for item in unique[name].identities))]
        )
        for key in keys:
            if key in owners:
                parent[find(name)] = find(owners[key])
            else:
                owners[key] = name
    precedence = {kind: position for position, kind in enumerate(rules.endpoint_kind_precedence)}
    members: dict[str, list[WorkspaceEndpoint]] = {}
    for name in sorted(unique):
        members.setdefault(find(name), []).append(unique[name])
    chains: dict[str, list[WorkspaceEndpoint]] = {}
    for name, endpoint in unique.items():
        others = sorted(
            (peer for peer in members[find(name)] if peer.kind != endpoint.kind),
            key=lambda item: (precedence.get(item.kind, len(precedence)), item.name),
        )
        rank = precedence.get(endpoint.kind, len(precedence))
        chains[name] = [
            *(peer for peer in others if precedence.get(peer.kind, len(precedence)) < rank),
            endpoint,
            *(peer for peer in others if precedence.get(peer.kind, len(precedence)) > rank),
        ]
    return chains


def _merged(peers: Iterable[WorkspaceEndpoint], path: str) -> Any:
    """First non-null value at ``path`` across peers in precedence order."""
    for peer in peers:
        if (value := _get(peer.model_dump(mode="json"), path)) is not None:
            return value
    return None


def _overlay(
    endpoint: WorkspaceEndpoint,
    peers: list[WorkspaceEndpoint],
    matched: CatalogModel | None,
    rules: WorkspaceOverlayRules,
) -> tuple[dict[str, Any], dict[str, FieldOrigin]]:
    fields: dict[str, FieldOrigin] = {}
    if matched is not None:
        data = matched.model_dump(mode="json")
    else:
        data = {
            "name": endpoint.name,
            "aliases": [],
            "capabilities": {},
            "tasks": [],
            "use_cases": [],
            "availability": {},
            "price": {},
            "average_price": {},
            "sources": {},
            "notices": [],
            "rankings": [],
            "benchmarks": [],
        }
        fields["name"] = FieldOrigin.workspace
        for target, value in rules.placeholders.items():
            _set(data, target, copy.deepcopy(value))
            fields[target] = FieldOrigin.placeholder
    for rule in rules.overlay_fields:
        if rule.unmatched_only and matched is not None:
            continue
        value = _merged(peers, rule.source)
        if value is not None:
            _set(data, rule.target, value)
            data["sources"].pop(rule.target, None)
            fields[rule.target] = FieldOrigin.workspace
        elif matched is not None and _get(data, rule.target) is not None:
            fields[rule.target] = FieldOrigin.public
    return data, dict(sorted(fields.items()))


def _get(data: Mapping[str, Any], path: str) -> Any:
    node: Any = data
    for part in path.split("."):
        if not isinstance(node, Mapping):
            return None
        node = node.get(part)
    return node


def _set(data: dict[str, Any], path: str, value: Any) -> None:
    *parents, leaf = path.split(".")
    node = data
    for part in parents:
        node = node.setdefault(part, {})
    node[leaf] = value


__all__ = [
    "EFFECTIVE_CATALOG_CONTRACT_VERSION",
    "EffectiveEndpoint",
    "EffectiveModelCatalog",
    "FieldOrigin",
    "LinkedModelService",
    "MatchedPublicIdentity",
    "WorkspaceRefresh",
    "WorkspaceRefreshStatus",
    "build_effective_catalog",
    "build_effective_search_index",
    "effective_search_index",
]
