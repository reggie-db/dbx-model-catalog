"""Exact catalog identity normalization shared with ``identity.ts``."""

from __future__ import annotations

import re
from collections.abc import Iterable
from dataclasses import dataclass
from typing import Literal

from .models import CatalogModelRecord
from .workspace_rules import WORKSPACE_OVERLAY_RULES

ModelIdentityKind = Literal["endpoint", "model-service", "provider", "alias"]


@dataclass(frozen=True)
class ModelIdentity:
    kind: ModelIdentityKind
    value: str
    provider: str | None = None


@dataclass(frozen=True)
class CatalogIdentityMatch:
    identity: ModelIdentity
    record: CatalogModelRecord


def normalize_model_identity(value: str) -> str:
    """Normalize endpoint, system-service, and provider identities for exact joins."""
    normalized = value.strip().lower()
    normalized = re.sub(r"^system\.ai[.-]", "", normalized)
    normalized = re.sub(r"^databricks-", "", normalized)
    normalized = re.sub(r"([a-z])(\d)", r"\1-\2", normalized)
    normalized = re.sub(r"(\d)([a-z])", r"\1-\2", normalized)
    return re.sub(r"[^a-z0-9]+", "-", normalized).strip("-")


def model_provider_family(value: str) -> str | None:
    """Return the broad provider family used for serving and routing policy."""
    tokens = normalize_model_identity(value).split("-")
    return next(
        (family for family in WORKSPACE_OVERLAY_RULES.provider_families if family in tokens),
        None,
    )


def model_identities(record: CatalogModelRecord) -> list[ModelIdentity]:
    """Classify every published identity without losing the aliases array."""
    identities = []
    for index, value in enumerate([record.id, *record.aliases]):
        if index == 0 or value.startswith("databricks-"):
            identities.append(ModelIdentity("endpoint", value))
        elif value.startswith("system.ai."):
            identities.append(ModelIdentity("model-service", value))
        elif (separator := value.find("/")) > 0 and (
            provider := value[:separator].lower()
        ) in WORKSPACE_OVERLAY_RULES.provider_prefixes:
            identities.append(ModelIdentity("provider", value, provider))
        else:
            identities.append(ModelIdentity("alias", value))
    return identities


class CatalogIdentityIndex:
    """Exact (case-insensitive) then normalized identity lookup; never fuzzy.

    A normalized key is ambiguous, and resolves to nothing, only when identities
    of two different records normalize to it. Identities of one record that
    normalize alike (``databricks-gpt-5-2`` and ``system.ai.gpt-5-2``) keep the
    first identity's match.
    """

    def __init__(self, records: Iterable[CatalogModelRecord]) -> None:
        self._exact: dict[str, CatalogIdentityMatch] = {}
        self._normalized: dict[str, CatalogIdentityMatch | None] = {}
        for record in records:
            for identity in model_identities(record):
                match = CatalogIdentityMatch(identity, record)
                self._exact[identity.value.lower()] = match
                key = normalize_model_identity(identity.value)
                if key not in self._normalized:
                    self._normalized[key] = match
                elif (current := self._normalized[key]) is not None and (
                    current.record.id != record.id
                ):
                    self._normalized[key] = None

    def resolve(self, value: str) -> CatalogIdentityMatch | None:
        exact = self._exact.get(value.strip().lower())
        if exact is not None:
            return exact
        return self._normalized.get(normalize_model_identity(value))

    def match_any(self, values: Iterable[str]) -> CatalogIdentityMatch | None:
        for value in values:
            if (match := self.resolve(value)) is not None:
                return match
        return None


__all__ = [
    "CatalogIdentityIndex",
    "CatalogIdentityMatch",
    "ModelIdentity",
    "ModelIdentityKind",
    "model_identities",
    "model_provider_family",
    "normalize_model_identity",
]
