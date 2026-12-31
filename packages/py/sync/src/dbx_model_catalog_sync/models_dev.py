"""Match documented Databricks models to models.dev records."""

from __future__ import annotations

import re
from dataclasses import dataclass

from dbx_model_catalog.identity import normalize_model_identity

from .matching import PUBLISHER_NAMESPACES, _model_publisher, _publisher_stripped
from .models import DatabricksSupportedModel, ModelsDevData, ModelsDevModel, ModelsDevProvider


@dataclass(frozen=True)
class ModelsDevMatchIndex:
    records: list[tuple[ModelsDevProvider, ModelsDevModel]]
    exact: dict[str, list[tuple[ModelsDevProvider, ModelsDevModel]]]


def _models_dev_records(data: ModelsDevData) -> list[tuple[ModelsDevProvider, ModelsDevModel]]:
    return [(provider, model) for provider in data.values() for model in provider.models.values()]


def _models_dev_match_index(
    records: list[tuple[ModelsDevProvider, ModelsDevModel]],
) -> ModelsDevMatchIndex:
    exact: dict[str, list[tuple[ModelsDevProvider, ModelsDevModel]]] = {}
    for provider, model in records:
        values = [model.id, model.name]
        if model.canonical_model_id:
            values.append(model.canonical_model_id.split("/")[-1])
        for value in values:
            for identity in _publisher_stripped(value):
                exact.setdefault(identity, []).append((provider, model))
    return ModelsDevMatchIndex(records=records, exact=exact)


def _best_models_dev_match(
    documented: DatabricksSupportedModel,
    records: list[tuple[ModelsDevProvider, ModelsDevModel]] | ModelsDevMatchIndex,
) -> tuple[ModelsDevProvider, ModelsDevModel] | None:
    identities = {
        identity
        for value in (documented.name, documented.endpoint_name, documented.service_name)
        if value
        for identity in _publisher_stripped(value)
    }
    serving_identities = {normalize_model_identity(value) for value in (
        documented.endpoint_name, documented.service_name,
    ) if value}
    index = records if isinstance(records, ModelsDevMatchIndex) else _models_dev_match_index(records)
    exact_records = {
        (provider.id, model.id): (provider, model)
        for identity in identities
        for provider, model in index.exact.get(identity, ())
    }
    candidates = list(exact_records.values())
    matches: list[tuple[int, int, ModelsDevProvider, ModelsDevModel]] = []
    for provider, model in candidates:
        expected_publisher = _model_publisher(documented, None)
        namespace = (model.canonical_model_id or model.id).split("/", 1)[0]
        candidate_publisher = PUBLISHER_NAMESPACES.get(namespace) or PUBLISHER_NAMESPACES.get(provider.id)
        if expected_publisher and candidate_publisher and expected_publisher != candidate_publisher:
            continue
        direct_candidates = {
            normalize_model_identity(model.id),
            normalize_model_identity(model.name),
        }
        canonical_candidates = (
            {normalize_model_identity(model.canonical_model_id.split("/")[-1])}
            if model.canonical_model_id
            else set()
        )
        score = max(
            _identity_match_score(serving_identities, {normalize_model_identity(model.id)}, exact=8),
            _identity_match_score(serving_identities, canonical_candidates, exact=7),
            _identity_match_score(identities, direct_candidates, exact=4),
            _identity_match_score(identities, canonical_candidates, exact=3),
        )
        if any(re.search(r"(?:^|-)\d{8}(?:$|-)", identity) for identity in serving_identities) and score < 7:
            continue
        if score:
            matches.append(
                (score, _provider_priority(documented, provider), provider, model)
            )
    if not matches:
        return None
    _, _, provider, model = min(
        matches,
        key=lambda item: (
            -item[0],
            -item[1],
            item[2].id.casefold(),
            item[3].id.casefold(),
        ),
    )
    return provider, model


def _identity_match_score(
    identities: set[str],
    candidates: set[str],
    *,
    exact: int,
) -> int:
    left = {identity for value in identities for identity in _publisher_stripped(value)}
    right = {identity for value in candidates for identity in _publisher_stripped(value)}
    return exact if left & right else 0


def _provider_priority(
    documented: DatabricksSupportedModel,
    provider: ModelsDevProvider,
) -> int:
    provider_id = provider.id.casefold()
    if provider_id == "databricks":
        return 2
    publisher = _model_publisher(documented, None)
    if publisher is None:
        return 0
    if PUBLISHER_NAMESPACES.get(provider_id) == publisher:
        return 1
    return int(
        normalize_model_identity(provider.name) == normalize_model_identity(publisher)
    )
