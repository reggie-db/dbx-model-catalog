"""Model identity, version, publisher, and family matching across sources."""

from __future__ import annotations

import re
from functools import lru_cache
from typing import Any

from dbx_model_catalog.identity import normalize_model_identity

from .models import DatabricksSupportedModel, ModelsDevModel

EVALUATION_SUFFIXES = {
    "auto",
    "default",
    "effort",
    "high",
    "low",
    "max",
    "medium",
    "minimal",
    "none",
    "preview",
    "thinking",
    "xhigh",
}
PUBLISHER_NAME_PREFIXES = (
    ("amazon ", "Amazon"),
    ("openai ", "OpenAI"),
    ("anthropic ", "Anthropic"),
    ("google ", "Google"),
    ("meta ", "Meta"),
    ("alibaba cloud ", "Alibaba Cloud"),
    ("xai ", "xAI"),
    ("zhipu ai ", "Zhipu AI"),
    ("moonshot ai ", "Moonshot AI"),
    ("deepseek ", "DeepSeek"),
    ("typesafe ai ", "TypeSafe AI"),
    ("openjev ", "OpenJev"),
    ("gte ", "Alibaba Cloud"),
    ("bge ", "BAAI"),
)
PUBLISHER_NAMESPACES = {
    "amazon": "Amazon",
    "alibaba": "Alibaba Cloud",
    "anthropic": "Anthropic",
    "deepseek": "DeepSeek",
    "deepseek-ai": "DeepSeek",
    "google": "Google",
    "meta": "Meta",
    "meta-llama": "Meta",
    "moonshotai": "Moonshot AI",
    "openai": "OpenAI",
    "qwen": "Alibaba Cloud",
    "xai": "xAI",
    "x-ai": "xAI",
    "z-ai": "Zhipu AI",
    "zhipuai": "Zhipu AI",
}


def _catalog_identities(
    model_id: str,
    documented: DatabricksSupportedModel,
    source: ModelsDevModel | None,
) -> set[str]:
    values = [model_id, documented.name, documented.endpoint_name, documented.service_name]
    if source:
        values.extend((source.id, source.name, source.canonical_model_id))
    identities = {
        identity
        for value in values
        if value
        for identity in _evaluation_identities(value.split("/")[-1])
    }
    for publisher in PUBLISHER_NAMESPACES.values():
        prefix = normalize_model_identity(publisher)
        identities.update(
            identity.removeprefix(f"{prefix}-")
            for identity in tuple(identities)
            if identity.startswith(f"{prefix}-")
        )
    snapshots = {match.group() for value in (documented.endpoint_name, documented.service_name)
                 if value for match in re.finditer(r"\b\d{8}\b", value)}
    if snapshots:
        identities = {identity for identity in identities if any(snapshot in identity.split("-") for snapshot in snapshots)}
    return identities


@lru_cache(maxsize=16384)
def _publisher_stripped(value: str) -> frozenset[str]:
    identity = normalize_model_identity(value)
    values = {identity}
    for publisher in PUBLISHER_NAMESPACES.values():
        prefix = f"{normalize_model_identity(publisher)}-"
        if identity.startswith(prefix):
            values.add(identity.removeprefix(prefix))
    return frozenset(values)


def _is_embedding_identity(identity: str) -> bool:
    return not {"bge", "gte", "embedding"}.isdisjoint(identity.split("-"))


def _matches_public_set(
    identities: set[str],
    values: Any,
    *,
    inherit: bool = False,
) -> bool:
    documented = {normalize_model_identity(str(value)) for value in values}
    if identities & documented:
        return True
    if not inherit:
        return False
    for identity in identities:
        family, version, _ = _model_version(identity)
        if not family or not version or "gpt-oss" in identity:
            continue
        floors = [
            candidate_version
            for candidate in documented
            if _model_version(candidate)[0] == family
            and (candidate_version := _model_version(candidate)[1])
            and "gpt-oss" not in candidate
        ]
        if floors and version >= min(floors):
            return True
    return False


def _matched_public_value(
    identities: set[str],
    values: dict[str, dict[str, Any]],
    *,
    inherit: bool = False,
) -> dict[str, Any] | None:
    normalized = {normalize_model_identity(key): value for key, value in values.items()}
    for identity in identities:
        if identity in normalized:
            return normalized[identity]
    if not inherit:
        return None
    matches: list[tuple[tuple[int, ...], dict[str, Any]]] = []
    for identity in identities:
        family, version, variant = _model_version(identity)
        if not family or not version:
            continue
        for candidate, value in normalized.items():
            candidate_family, candidate_version, candidate_variant = _model_version(candidate)
            if candidate_family != family or candidate_variant != variant:
                continue
            if candidate_version <= version:
                matches.append((candidate_version, value))
    return max(matches, key=lambda item: item[0])[1] if matches else None


def _model_version(value: str) -> tuple[str | None, tuple[int, ...], tuple[str, ...]]:
    tokens = normalize_model_identity(value).split("-")
    family = next(
        (
            token
            for token in tokens
            if token
            in {
                "gpt",
                "claude",
                "gemini",
                "gemma",
                "grok",
                "llama",
                "deepseek",
                "qwen",
                "glm",
                "kimi",
                "bge",
                "gte",
            }
        ),
        None,
    )
    if family is None:
        return None, (), ()
    start = tokens.index(family)
    tail = tokens[start + 1 :]
    version = tuple(int(token) for token in tail if token.isdigit())
    variant = tuple(token for token in tail if not token.isdigit() and token not in {"preview", "legacy"})
    return family, version, variant


def _model_family_from_name(value: str) -> str | None:
    family, _, _ = _model_version(value)
    return family


def _evaluation_identities(value: str) -> set[str]:
    identity = normalize_model_identity(value)
    identities = {identity}
    parts = identity.split("-")
    while parts:
        if re.fullmatch(r"\d+k", parts[-1]) or parts[-1] in EVALUATION_SUFFIXES:
            parts.pop()
        else:
            break
        if parts:
            identities.add("-".join(parts))
    return identities


def _model_publisher(
    documented: DatabricksSupportedModel,
    source: ModelsDevModel | None,
) -> str | None:
    if documented.publisher:
        return documented.publisher

    name = documented.name.replace("\u200b", "").strip().casefold()
    for prefix, publisher in PUBLISHER_NAME_PREFIXES:
        if name.startswith(prefix):
            return publisher

    identities = (
        source.canonical_model_id if source else None,
        source.id if source else None,
        documented.service_name,
        documented.endpoint_name,
    )
    for identity in identities:
        if not identity or "/" not in identity:
            continue
        namespace = identity.split("/", 1)[0].casefold()
        if publisher := PUBLISHER_NAMESPACES.get(namespace):
            return publisher
    return None


def _model_family(documented: DatabricksSupportedModel) -> str | None:
    identity = normalize_model_identity(
        documented.service_name or documented.endpoint_name or documented.name
    )
    for family in ("bge", "gte", "jev"):
        if family in identity:
            return family
    return None
