"""Retired models and their replacements."""

from __future__ import annotations

from datetime import date
from typing import Any

from dbx_model_catalog.identity import normalize_model_identity

from .matching import _is_embedding_identity, _model_family_from_name
from .source_links import _add_field_sources, _source_link
from .source_urls import DATABRICKS_RETIRED_MODELS_URL


def _add_retired_models(
    models: dict[str, dict[str, Any]],
    retired_models: list[dict[str, Any]],
) -> None:
    for retired in retired_models:
        name = str(retired.get("name") or "").strip()
        if not name:
            continue
        schedules = list(retired.get("schedules") or [])
        replacement_name = str(retired.get("replacement_name") or "").strip() or None
        existing_id = _find_model_id(models, name)
        model_id = existing_id or f"databricks-{normalize_model_identity(name)}"
        retirement = {
            "schedules": schedules,
            **({"replacement_name": replacement_name} if replacement_name else {}),
        }
        status = _retirement_status(schedules)
        source = _source_link("Databricks retirement documentation", DATABRICKS_RETIRED_MODELS_URL)
        if existing_id:
            model = models[existing_id]
            model["retirement"] = retirement
            if status == "retired" or model.get("status") == "active":
                model["status"] = status
            _add_field_sources(model["sources"], ("retirement", "status"), [source])
            continue
        model_type = "embedding" if _is_embedding_identity(normalize_model_identity(name)) else "chat"
        models[model_id] = {
            "name": name,
            "description": "Retired Databricks model listed in the public model retirement policy.",
            "aliases": [],
            "type": model_type,
            "family": _model_family_from_name(name),
            "status": status,
            "retirement": retirement,
            "modalities": {
                "input": ["text"],
                "output": ["embedding" if model_type == "embedding" else "text"],
            },
            "capabilities": {
                "responses": False,
                "apply_patch": False,
                "web_search": False,
            },
            "tasks": [],
            "use_cases": ["embeddings", "retrieval"] if model_type == "embedding" else ["chat"],
            "availability": {},
            "price": {},
            "average_price": {},
            "sources": {
                "name": [source] if source else [],
                "description": [source] if source else [],
                "status": [source] if source else [],
                "retirement": [source] if source else [],
            },
            "notices": [],
            "rankings": [],
            "benchmarks": [],
        }


def _find_model_id(models: dict[str, dict[str, Any]], value: str) -> str | None:
    target = normalize_model_identity(value)
    matches = [
        model_id
        for model_id, model in models.items()
        if target
        in {
            normalize_model_identity(str(identity))
            for identity in (model_id, model.get("name"), *model.get("aliases", []))
            if identity
        }
    ]
    return sorted(matches)[0] if matches else None


def _retirement_status(schedules: list[dict[str, Any]]) -> str:
    dates = [
        date.fromisoformat(str(value))
        for schedule in schedules
        for value in schedule.get("dates", [])
    ]
    return "retired" if dates and max(dates) <= date.today() else "deprecated"


def _link_retirement_replacements(models: dict[str, dict[str, Any]]) -> None:
    for model in models.values():
        retirement = model.get("retirement")
        if not retirement or not retirement.get("replacement_name"):
            continue
        replacement = _find_model_id(models, retirement["replacement_name"])
        if replacement:
            retirement["replacement"] = replacement
