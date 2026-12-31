"""Documented and probed request capabilities."""

from __future__ import annotations

import re
from collections.abc import Mapping
from typing import Any

from dbx_model_catalog.models import EffortEnum

from .matching import PUBLISHER_NAMESPACES, _evaluation_identities
from .models import DatabricksSupportedModel, ModelsDevModel
from .probes import FORCED_TOOL_CHOICE_PROBES_URL, PROBE_API_TYPES
from .source_links import _add_field_sources, _source_link
from .source_urls import ANTHROPIC_EXTENDED_THINKING_URL, DATABRICKS_REASONING_URL, MODEL_PARAMS_URL

REASONING_EFFORTS = {effort.value for effort in EffortEnum}


def apply_forced_tool_choice_probes(models: dict[str, dict[str, Any]], probes: Mapping[str, Any]) -> None:
    """Publish committed probe results as ``capabilities.forced_tool_choice_by_api``.

    A record takes the probe entry for its id or any documented service name,
    limited to the probed Responses API types. A documented ``false`` is settled
    and keeps its sources; a documented ``true`` only says the parameter is
    accepted, so a probe result replaces it. The summary ``forced_tool_choice``
    becomes false when any probed API rejects or ignores a forced call, and true
    when every probed API supports it.
    """
    entries: Mapping[str, Any] = probes.get("models") or {}
    if not entries:
        return
    probed_at = str(probes.get("probed_at") or "")[:10]
    label = "Unity Gateway forced tool choice probe" + (
        f" ({probed_at}, {probes['cloud']})" if probed_at and probes.get("cloud") else ""
    )
    source = _source_link(label, FORCED_TOOL_CHOICE_PROBES_URL)
    for model_id, model in models.items():
        capabilities = model["capabilities"]
        if capabilities.get("forced_tool_choice") is False:
            continue
        names = [model_id, *(item.get("service_name") for item in model.get("availability", {}).values())]
        entry = next((entries[name] for name in names if name and name in entries), None)
        if not entry:
            continue
        by_api = {
            api_type: result["result"]
            for api_type, result in sorted(entry.items())
            if api_type in PROBE_API_TYPES
            and isinstance(result, Mapping)
            and result.get("result") in {"supported", "rejected", "ignored"}
        }
        if not by_api:
            continue
        summary = all(value == "supported" for value in by_api.values())
        capabilities["forced_tool_choice_by_api"] = by_api
        _add_field_sources(model["sources"], ("capabilities.forced_tool_choice_by_api",), [source])
        # The probe replaces a documented true, so its sources no longer apply.
        model["sources"].pop("capabilities.forced_tool_choice", None)
        capabilities["forced_tool_choice"] = summary
        _add_field_sources(model["sources"], ("capabilities.forced_tool_choice",), [source])


_ADAPTIVE_RECOMMENDED = re.compile(
    r"budget_tokens is deprecated for (?P<models>(?:[^.]|\.(?!\s))+)\.\s*For these models, Databricks recommends"
    r" adaptive thinking(?:[^.]|\.(?!\s))*\.?",
    re.I,
)
_THINKING_ALWAYS_ON = re.compile(
    r"\b(?:reasoning|thinking) cannot be disabled\b"
    r"|\badaptive thinking (?:for every request|is always enabled)\b"
    r"|\balways uses adaptive thinking\b"
    r"|\bdisabled thinking\b[^.]*\brejected\b",
    re.I,
)
_FORCED_TOOL_CHOICE_REJECTED = re.compile(
    r"tool_choice[^.]*\b(?:any|tool|required|forced)\b[^.]*\b(?:not supported|rejected|returns? an? (?:HTTP )?400|error)\b"
    r"|\bforced tool (?:calls?|use)\b[^.]*\b(?:not supported|rejected|error)\b",
    re.I,
)
_FORCING_TOOL_CHOICES = {"required", "any", "tool", "function"}
# The sync reads the markdown rendering; citations link to the page itself.
ANTHROPIC_EXTENDED_THINKING_DOCS_URL = ANTHROPIC_EXTENDED_THINKING_URL.removesuffix(".md")


def _reasoning_mode_from_text(text: str) -> str | None:
    if re.search(r"\badaptive thinking\b|\btype to adaptive\b|\bthinking\.type to adaptive\b", text, re.I):
        return "adaptive"
    if re.search(r"\bbudget_tokens\b", text, re.I) and not re.search(r"budget_tokens[^.]*\brejected\b", text, re.I):
        return "budget"
    if re.search(r"\breasoning[_.]effort\b|\boutput_config\.effort\b|\bthinkingLevel\b", text, re.I):
        return "effort"
    return None


def documented_request_capabilities(
    identities: set[str],
    *,
    publisher: str | None,
    texts: list[str],
    documentation_url: str | None,
    reasoning_rows: list[dict[str, Any]],
    model_params: list[Any],
    thinking_rejects_forced_tool_choice: Mapping[str, bool],
) -> dict[str, Any]:
    """Documented request limits: ``reasoning_mode`` and ``forced_tool_choice``, each with sources.

    Values come only from documentation that states them; anything unstated
    stays absent. ``identities`` are normalized model identities.

    Reasoning mode, first match wins: the Databricks reasoning table row for the
    model (its per-model "budget_tokens is deprecated ... recommends adaptive
    thinking" sentence applies only to the models it names), then the Databricks
    supported-models text, then modelparams.dev ``thinking.type`` values when
    they leave one mode.

    Forced tool choice, first match wins: an explicit Databricks statement
    (false); the provider's rule that forcing a tool call fails while thinking
    is on, applied only where Databricks documents that the model's thinking
    cannot be disabled (false); modelparams.dev ``tool_choice`` values (true
    when they include a forcing choice, else false).
    """
    result: dict[str, Any] = {}
    databricks_source = _source_link("Databricks documentation", documentation_url) if documentation_url else None
    reasoning_source = _source_link("Databricks reasoning documentation", DATABRICKS_REASONING_URL)
    row_text = ""
    for row in reasoning_rows:
        if any(_evaluation_identities(name.split("/")[-1]) & identities for name in row.get("models", [])):
            row_text = " ".join(str(row.get(key) or "") for key in ("details", "parameters"))
            break
    model_text = " ".join(texts)

    mode = None
    mode_sources: list[dict[str, str] | None] = []
    if row_text:
        recommended = _ADAPTIVE_RECOMMENDED.search(row_text)
        if recommended and any(
            _evaluation_identities(name.split("/")[-1]) & identities
            for name in re.findall(r"[A-Za-z0-9_.\-]+", recommended.group("models"))
        ):
            mode = "adaptive"
        else:
            mode = _reasoning_mode_from_text(_ADAPTIVE_RECOMMENDED.sub("", row_text))
        mode_sources = [reasoning_source]
    if mode is None and (mode := _reasoning_mode_from_text(model_text)):
        mode_sources = [databricks_source]
    params_thinking = [
        set(parameter.values or [])
        for record in model_params
        for parameter in record.params
        if parameter.path == "thinking.type" and parameter.values
    ]
    if mode is None and params_thinking:
        values = set().union(*params_thinking)
        mode = (
            "adaptive" if "adaptive" in values and "enabled" not in values
            else "budget" if "enabled" in values and "adaptive" not in values
            else None
        )
        mode_sources = [_source_link("modelparams.dev", MODEL_PARAMS_URL)] if mode else []
    if mode:
        result["reasoning_mode"] = mode
        result["reasoning_mode_sources"] = [item for item in mode_sources if item]

    always_thinking_text = row_text if _THINKING_ALWAYS_ON.search(row_text) else model_text
    always_thinking_source = reasoning_source if _THINKING_ALWAYS_ON.search(row_text) else databricks_source
    if _FORCED_TOOL_CHOICE_REJECTED.search(f"{row_text} {model_text}"):
        result["forced_tool_choice"] = False
        result["forced_tool_choice_sources"] = [
            item for item in (reasoning_source if _FORCED_TOOL_CHOICE_REJECTED.search(row_text) else databricks_source,) if item
        ]
    elif (
        publisher
        and thinking_rejects_forced_tool_choice.get(publisher)
        and _THINKING_ALWAYS_ON.search(always_thinking_text)
    ):
        result["forced_tool_choice"] = False
        result["forced_tool_choice_sources"] = [
            item
            for item in (
                always_thinking_source,
                _source_link(f"{publisher} extended thinking documentation", ANTHROPIC_EXTENDED_THINKING_DOCS_URL),
            )
            if item
        ]
    else:
        choices = [
            {str(value).casefold() for value in parameter.values or []}
            for record in model_params
            for parameter in record.params
            if parameter.path == "tool_choice" and parameter.values
        ]
        if choices:
            result["forced_tool_choice"] = any(values & _FORCING_TOOL_CHOICES for values in choices)
            result["forced_tool_choice_sources"] = [_source_link("modelparams.dev", MODEL_PARAMS_URL)]
    return result


def _publisher_model_params(
    identities: set[str], publisher: str | None, index: Mapping[str, list[Any]]
) -> list[Any]:
    """modelparams.dev records for ``identities`` from the model's own publisher."""
    records = {id(record): record for identity in identities for record in index.get(identity, [])}
    return [
        record for record in records.values()
        if publisher and PUBLISHER_NAMESPACES.get(record.provider.casefold()) == publisher
    ]


def model_params_index(records: list[Any]) -> dict[str, list[Any]]:
    """modelparams.dev records keyed by normalized model identity."""
    index: dict[str, list[Any]] = {}
    for record in records:
        for identity in _evaluation_identities(record.model.split("/")[-1]):
            index.setdefault(identity, []).append(record)
    return index


def _effort(value: str) -> str:
    normalized = re.sub(r"[^a-z0-9]+", "", value.lower())
    return "xhigh" if normalized in {"xhigh", "extrahigh"} else normalized


def _reasoning_capability(
    documented: DatabricksSupportedModel,
    source: ModelsDevModel | None,
) -> dict[str, Any] | None:
    if not documented.reasoning and not (source and source.reasoning):
        return None

    levels = [
        normalized
        for value in (documented.reasoning.levels if documented.reasoning else [])
        if (normalized := _effort(value)) in REASONING_EFFORTS
    ]
    toggle = False
    budget: dict[str, int] = {}
    options = (source.reasoning_options or []) if source else []
    for option in options:
        option_type = option.get("type")
        if option_type == "effort":
            levels.extend(
                normalized
                for value in option.get("values", [])
                if isinstance(value, str)
                and (normalized := _effort(value)) in REASONING_EFFORTS
            )
        elif option_type == "toggle":
            toggle = True
        elif option_type == "budget_tokens":
            for bound in ("min", "max"):
                value = option.get(bound)
                if isinstance(value, int) and not isinstance(value, bool):
                    budget[bound] = value

    description = (
        " ".join(
            filter(
                None,
                [documented.reasoning.details, documented.reasoning.parameters],
            )
        )
        if documented.reasoning
        else ""
    )
    return {
        "supported": True,
        **({"effort": list(dict.fromkeys(levels))} if levels else {}),
        **({"toggle": True} if toggle else {}),
        **({"budget": budget} if budget else {}),
        **({"description": description} if description else {}),
    }
