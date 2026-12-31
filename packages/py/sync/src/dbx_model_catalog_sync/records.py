"""Build one catalog record from a documented Databricks model."""

from __future__ import annotations

import re
from collections.abc import Mapping
from datetime import date
from typing import Any

from dbx_model_catalog.identity import normalize_model_identity

from .capabilities import (
    _publisher_model_params,
    _reasoning_capability,
    documented_request_capabilities,
)
from .evaluations import _matched_benchmarks, _matched_rankings, _use_cases
from .matching import (
    _catalog_identities,
    _is_embedding_identity,
    _matched_public_value,
    _matches_public_set,
    _model_family,
    _model_publisher,
    _publisher_stripped,
)
from .models import (
    DatabricksCatalogData,
    DatabricksSupportedModel,
    ModelsDevModel,
    ModelsDevProvider,
)
from .source_links import _add_field_sources, _dedupe_sources, _models_dev_source, _source_link
from .source_urls import (
    DATABRICKS_RATE_LIMITS_URL,
    DATABRICKS_RESPONSES_URL,
    DATABRICKS_WEB_SEARCH_URL,
)

MODEL_LATENCY_BENCHMARK_SOURCE_URL = "https://github.com/vicaroai/tokens-per-second"
LIMIT_MEMBERS = ("context", "input", "output")


def _catalog_model(
    model_id: str,
    documented: DatabricksSupportedModel,
    match: tuple[ModelsDevProvider, ModelsDevModel] | None,
    lm_arena_results: dict[str, list[tuple[str, dict[str, Any]]]],
    live_bench_results: dict[str, list[dict[str, Any]]],
    documentation_url: str,
    public_data: DatabricksCatalogData,
    model_params: Mapping[str, list[Any]] | None = None,
) -> dict[str, Any]:
    provider, source = match if match else (None, None)
    aliases = [value for value in (documented.endpoint_name, documented.service_name, source.canonical_model_id if source else None, source.id if source else None) if value and value != model_id]
    model_type = _model_type(documented, source)
    status = "deprecated" if documented.deprecated else _status(documented.status)
    # Databricks documentation first; models.dev adds inputs the documentation omits.
    modalities = {
        "input": list(dict.fromkeys(
            _modality(value)
            for value in (
                *documented.supported_inputs,
                *(source.modalities.input if source else ()),
            )
        )) or ["text"],
        "output": [
            _modality(value) for value in (source.modalities.output if source else ["text"])
        ],
    }
    if model_type == "embedding":
        modalities["output"] = ["embedding"]
    identities = _catalog_identities(model_id, documented, source)
    responses = _matches_public_set(identities, public_data.capabilities.get("responses", ()))
    apply_patch = _matches_public_set(identities, public_data.capabilities.get("apply_patch", ()))
    image_input = _matches_public_set(identities, public_data.capabilities.get("image_input", ()))
    if image_input and "image" not in modalities["input"]:
        modalities["input"].append("image")
    web_search = documented.web_search or _matches_public_set(
        identities,
        public_data.capabilities.get("web_search", ()),
        inherit=True,
    )
    capabilities: dict[str, Any] = {
        "responses": responses,
        "apply_patch": apply_patch,
        "web_search": web_search,
    }
    if source:
        capabilities.update(
            attachments=source.attachment or image_input,
            tools=source.tool_call,
            structured_output=source.structured_output,
            temperature=source.temperature,
        )
    elif image_input:
        capabilities["attachments"] = True
    reasoning = _reasoning_capability(documented, source)
    publisher = _model_publisher(documented, source)
    request = documented_request_capabilities(
        identities,
        publisher=publisher,
        texts=[documented.description, *documented.paragraphs, *(notice.text for notice in documented.notices)],
        documentation_url=documentation_url,
        reasoning_rows=public_data.reasoning_models,
        model_params=_publisher_model_params(identities, publisher, model_params or {}),
        thinking_rejects_forced_tool_choice=public_data.thinking_rejects_forced_tool_choice,
    )
    if "forced_tool_choice" in request:
        capabilities["forced_tool_choice"] = request["forced_tool_choice"]
    if "reasoning_mode" in request and (reasoning is None or reasoning.get("supported")):
        reasoning = {**(reasoning or {"supported": True}), "mode": request["reasoning_mode"]}
    if reasoning:
        capabilities["reasoning"] = reasoning
    ranking_matches = _matched_rankings(identities, lm_arena_results)
    benchmark_matches = _matched_benchmarks(identities, live_bench_results)
    documentation_source = _source_link(
        "Databricks documentation", documentation_url
    )
    models_dev_source = (
        _models_dev_source(provider, source) if provider and source else None
    )
    field_sources: dict[str, list[dict[str, str]]] = {}
    if "forced_tool_choice" in request:
        _add_field_sources(field_sources, ("capabilities.forced_tool_choice",), request["forced_tool_choice_sources"])
    if "reasoning_mode" in request and capabilities.get("reasoning", {}).get("mode"):
        _add_field_sources(field_sources, ("capabilities.reasoning.mode",), request["reasoning_mode_sources"])
    _add_documented_field_sources(
        field_sources,
        model_id,
        documented,
        source,
        documentation_source,
        models_dev_source,
        responses_documented=responses or apply_patch or image_input,
        web_search_documented=web_search,
    )
    limits, limit_sources = _catalog_limits(
        documented,
        source,
        identities,
        public_data,
        documentation_url,
        models_dev_source,
    )
    for member, member_sources in limit_sources.items():
        _add_field_sources(field_sources, (f"limits.{member}", "limits"), member_sources)
    _add_field_sources(
        field_sources,
        ("knowledge_cutoff",),
        [models_dev_source if source and source.knowledge else None],
    )
    rate_limits = _matched_public_value(identities, public_data.rate_limits)
    latency = _matched_public_value(identities, public_data.latency)
    if source:
        release = source.release_date.date()
        ranking_matches = [(domain, row) for domain, row in ranking_matches
                           if not row.get("published_at") or row["published_at"] >= release]
        benchmark_matches = [row for row in benchmark_matches
                             if not row.get("published_at") or row["published_at"] >= release]
        if latency and date.fromisoformat(str(latency["measurements"]["measured_at"])[:10]) < release:
            latency = None
    if model_type == "decision":
        modalities["output"] = ["decision"]
        capabilities = {"responses": False, "apply_patch": False, "web_search": False}
    _add_field_sources(
        field_sources,
        ("rate_limits",),
        [_source_link("Databricks rate-limit documentation", DATABRICKS_RATE_LIMITS_URL) if rate_limits else None],
    )
    _add_field_sources(
        field_sources,
        ("latency",),
        [_source_link("vicaroai/tokens-per-second", MODEL_LATENCY_BENCHMARK_SOURCE_URL) if latency else None],
    )
    model: dict[str, Any] = {
        "name": documented.name,
        "description": documented.description or (source.description if source else documented.name),
        "aliases": list(dict.fromkeys(aliases)),
        "type": model_type if model_type in {"chat", "image", "video", "embedding", "reranking", "decision", "transcription", "speech", "realtime", "extraction", "audio"} else "chat",
        "family": _model_family(documented) or (source.family if source and source.family else None),
        "publisher": _model_publisher(documented, source),
        "open_weights": source.open_weights if source else None,
        "status": status,
        "release_date": source.release_date.date() if source else None,
        "last_updated": source.last_updated.date() if source else None,
        "knowledge_cutoff": source.knowledge.date() if source and source.knowledge else None,
        "modalities": modalities,
        "capabilities": capabilities,
        "limits": limits or None,
        "rate_limits": rate_limits,
        "latency": latency,
        "tasks": documented.task_types,
        "use_cases": _use_cases(
            documented,
            model_type,
            modalities,
            capabilities,
            ranking_matches,
            benchmark_matches,
        ),
        "availability": {},
        "price": {},
        "average_price": {},
        "sources": field_sources,
        "notices": [
            {
                "kind": notice.kind,
                "text": notice.text,
                "sources": _dedupe_sources(
                    [
                        documentation_source,
                        *(
                            _source_link(
                                link.get("label") or "Linked documentation",
                                link.get("url") or "",
                            )
                            for link in notice.links
                        ),
                    ]
                ),
            }
            for notice in documented.notices
        ],
        "rankings": [ranking for _, ranking in ranking_matches],
        "benchmarks": benchmark_matches,
    }
    return {key: value for key, value in model.items() if value is not None}


def _add_documented_field_sources(
    field_sources: dict[str, list[dict[str, str]]],
    model_id: str,
    documented: DatabricksSupportedModel,
    source: ModelsDevModel | None,
    documentation_source: dict[str, str] | None,
    models_dev_source: dict[str, str] | None,
    *,
    responses_documented: bool,
    web_search_documented: bool,
) -> None:
    """Cite Databricks documentation or models.dev for each field that came from it."""
    _add_field_sources(field_sources, ("name",), [documentation_source])
    _add_field_sources(
        field_sources,
        ("description",),
        [documentation_source if documented.description else models_dev_source],
    )
    _add_field_sources(
        field_sources,
        ("aliases",),
        [
            documentation_source if documented.endpoint_name or documented.service_name else None,
            models_dev_source
            if source
            and any(
                value and value != model_id
                for value in (source.canonical_model_id, source.id)
            )
            else None,
        ],
    )
    _add_field_sources(
        field_sources,
        ("type",),
        [models_dev_source if source and source.type else None],
    )
    _add_field_sources(
        field_sources,
        ("family",),
        [
            documentation_source
            if _model_family(documented)
            else models_dev_source
            if source and source.family
            else None
        ],
    )
    _add_field_sources(
        field_sources,
        ("publisher",),
        [
            documentation_source
            if documented.publisher or _model_publisher(documented, None)
            else models_dev_source
        ],
    )
    _add_field_sources(
        field_sources,
        ("status",),
        [documentation_source],
    )
    _add_field_sources(
        field_sources,
        ("modalities",),
        [
            documentation_source if documented.supported_inputs else None,
            models_dev_source if source else None,
        ],
    )
    _add_field_sources(
        field_sources,
        ("capabilities",),
        [
            documentation_source
            if documented.web_search or documented.reasoning
            else None,
            _source_link("Databricks Responses documentation", DATABRICKS_RESPONSES_URL)
            if responses_documented
            else None,
            _source_link("Databricks web-search documentation", DATABRICKS_WEB_SEARCH_URL)
            if web_search_documented
            else None,
            models_dev_source if source else None,
        ],
    )
    _add_field_sources(
        field_sources,
        ("tasks",),
        [documentation_source if documented.task_types else None],
    )
    _add_field_sources(
        field_sources,
        ("open_weights", "release_date", "last_updated"),
        [models_dev_source if source else None],
    )


def delegates_provider_limits(
    documented: DatabricksSupportedModel,
    source: ModelsDevModel | None,
) -> bool:
    """Whether Databricks delegates this model's token limits to its provider.

    Delegated families come from the live supported-models statement (currently
    "For OpenAI, Google Gemini, and Anthropic models, the context window and maximum
    output tokens match the values published by the respective model provider").
    A family names a publisher ("OpenAI") or a publisher plus model family
    ("Google Gemini"). Open-weight models those publishers release (for example
    Gemma or GPT OSS) are Databricks-hosted and only use Databricks-documented limits.
    """
    if source and source.open_weights:
        return False
    publisher = _model_publisher(documented, source)
    if not publisher:
        return False
    tokens = normalize_model_identity(
        documented.endpoint_name or documented.service_name or documented.name
    ).split("-")
    for family in documented.limit_delegations:
        if family.casefold() == publisher.casefold():
            return True
        prefix = f"{publisher} ".casefold()
        if family.casefold().startswith(prefix):
            remainder = normalize_model_identity(family[len(prefix):]).split("-")
            if remainder and all(token in tokens for token in remainder):
                return True
    return False


def _catalog_limits(
    documented: DatabricksSupportedModel,
    source: ModelsDevModel | None,
    identities: set[str],
    public_data: DatabricksCatalogData,
    documentation_url: str,
    models_dev_source: dict[str, str] | None,
) -> tuple[dict[str, int], dict[str, list[dict[str, str] | None]]]:
    """Build token limits member by member; explicit Databricks values override delegated provider values."""
    limits: dict[str, int] = {}
    sources: dict[str, list[dict[str, str] | None]] = {}
    if source and delegates_provider_limits(documented, source):
        delegation = _source_link(
            "Databricks supported-models documentation",
            documentation_url.split("#", 1)[0],
        )
        for member in LIMIT_MEMBERS:
            value = getattr(source.limit, member)
            if isinstance(value, int) and value > 0:
                limits[member] = value
                sources[member] = [models_dev_source, delegation]
    if documented.context_window:
        limits["context"] = documented.context_window
        sources["context"] = [_source_link("Databricks documentation", documentation_url)]
    output = next(
        (
            value
            for key, value in public_data.output_token_limits.items()
            if _publisher_stripped(key) & identities
        ),
        None,
    )
    if output:
        limits["output"] = output.output
        sources["output"] = [
            _source_link("Databricks output-token limit documentation", output.source_url)
        ]
    if "input" in limits and limits["input"] > limits.get("context", limits["input"]):
        # A Databricks context below the provider input limit invalidates that input.
        del limits["input"], sources["input"]
    return limits, sources


def _model_type(
    documented: DatabricksSupportedModel,
    source: ModelsDevModel | None,
) -> str:
    if "system one" in documented.description.casefold() and "probabilities" in documented.description.casefold():
        return "decision"
    identity = normalize_model_identity(
        documented.endpoint_name or documented.service_name or documented.name
    )
    if _is_embedding_identity(identity):
        return "embedding"
    return (source.type if source else None) or "chat"


def _add_availability(
    model: dict[str, Any],
    model_id: str,
    cloud: str,
    documented: DatabricksSupportedModel,
    documentation_url: str,
) -> None:
    for identity in (documented.endpoint_name, documented.service_name):
        if identity and identity != model_id and identity not in model["aliases"]:
            model["aliases"].append(identity)
            _add_field_sources(model["sources"], ("aliases",), [
                _source_link("Databricks documentation", documentation_url)
            ])
    status = _status(documented.status) if documented.status else model["status"]
    modes = ["pay_per_token"]
    for sentence in re.split(r"(?<=[.!?])\s+", documented.description):
        if re.search(r"\bnot supported\b|\bdoes not support\b", sentence, re.I):
            continue
        if re.search(r"supports?|available|including", sentence, re.I):
            for label, mode in (("priority", "priority_pay_per_token"), ("provisioned throughput", "provisioned_throughput"), ("batch inference", "batch")):
                if label in sentence.casefold() and mode not in modes:
                    modes.append(mode)
    requirements = list(dict.fromkeys([
        *[notice.text for notice in documented.notices],
        *[paragraph for paragraph in documented.paragraphs if re.search(
            r"Unity Gateway|Responses API|System One|ADI Service|provider.hosted|cannot be disabled|requires? ",
            paragraph, re.I,
        )],
    ]))
    # A gateway-only deployment rejects direct serving endpoint queries, so its documented
    # endpoint name stays an alias for resolution but is not published as invocable.
    endpoint_name = (
        None
        if unity_gateway_only(requirements, endpoint_name=documented.endpoint_name)
        else documented.endpoint_name
    )
    model["availability"][cloud] = {
        "status": status,
        "serving_modes": modes,
        **({"service_name": documented.service_name} if documented.service_name else {}),
        **({"endpoint_name": endpoint_name} if endpoint_name else {}),
        "requirements": requirements,
    }
    _add_field_sources(
        model["sources"],
        ("availability",),
        [_source_link("Databricks documentation", documentation_url)],
    )


_UNITY_GATEWAY_ONLY = re.compile(
    r"\bonly through Unity Gateway\b"
    r"|\bQuery this model through Unity Gateway\b"
    r"|\bserving endpoint (?:is|are) not supported\b",
    re.I,
)


def unity_gateway_only(requirements: list[str], *, endpoint_name: str | None = None) -> bool:
    """True when the documentation makes the deployment queryable only through Unity Gateway.

    Databricks says so explicitly, or documents the deployment through Unity
    Gateway without a serving endpoint name.
    """
    if any(_UNITY_GATEWAY_ONLY.search(text) for text in requirements):
        return True
    return not endpoint_name and any(re.search(r"\bthrough Unity Gateway\b", text, re.I) for text in requirements)


def _status(value: str | None) -> str:
    normalized = (value or "active").strip().lower()
    aliases = {"experimental": "preview", "public preview": "preview", "ga": "active", "generally available": "active"}
    normalized = aliases.get(normalized, normalized)
    return normalized if normalized in {"active", "preview", "alpha", "beta", "legacy", "deprecated", "retired"} else "active"


def _modality(value: str) -> str:
    normalized = value.strip().lower().rstrip("s")
    return "application/pdf" if normalized == "pdf" else normalized
