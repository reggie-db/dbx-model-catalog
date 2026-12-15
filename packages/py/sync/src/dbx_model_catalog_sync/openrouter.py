"""Read OpenRouter observations and join them to documented Databricks records."""

from __future__ import annotations

import json
import math
import os
from datetime import UTC, date, datetime, timedelta
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode

from pydantic import BaseModel, Field

from dbx_model_catalog.identity import normalize_model_identity
from dbx_model_catalog.models import EvidenceSourceStatus, ModelCatalog, ModelEvidence, SourceLink
from .clients import Fetcher, SyncClient, SyncClientOptions, fetch_url

OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1"
OPENROUTER_DOCS_URL = "https://openrouter.ai/docs/cookbook/administration/data-api"
OPENROUTER_MODELS_URL = f"{OPENROUTER_BASE_URL}/models?sort=intelligence-high-to-low&output_modalities=all"


class OpenRouterData(BaseModel):
    models: list[dict[str, Any]] = Field(default_factory=list)
    benchmarks: list[dict[str, Any]] = Field(default_factory=list)
    usage: list[dict[str, Any]] = Field(default_factory=list)
    sources: list[EvidenceSourceStatus] = Field(default_factory=list)


class OpenRouterSyncClient(SyncClient[OpenRouterData]):
    model = OpenRouterData

    def __init__(self, fetcher: Fetcher | None = None, options: SyncClientOptions | None = None) -> None:
        super().__init__(options)
        self.fetcher = fetcher or fetch_url

    def read(self) -> OpenRouterData:
        now = datetime.now(UTC)
        result = OpenRouterData()
        public = self._read_dataset(OPENROUTER_MODELS_URL, "openrouter-models", {}, result, now)
        result.models = public
        key = os.environ.get("OPENROUTER_API_KEY", "").strip()
        if not key:
            result.sources.append(EvidenceSourceStatus(
                source="openrouter-data", status="disabled", url=OPENROUTER_DOCS_URL,
                detail="OPENROUTER_API_KEY is not configured.",
            ))
            return result
        headers = {"Authorization": f"Bearer {key}"}
        result.benchmarks = self._read_dataset(
            f"{OPENROUTER_BASE_URL}/benchmarks", "openrouter-benchmarks", headers, result, now,
        )
        end = now.date() - timedelta(days=1)
        query = urlencode({"start_date": end - timedelta(days=6), "end_date": end, "period": "day"})
        result.usage = self._read_dataset(
            f"{OPENROUTER_BASE_URL}/datasets/rankings-daily?{query}",
            "openrouter-usage", headers, result, now,
        )
        return result

    def _read_dataset(
        self, url: str, source: str, headers: dict[str, str], result: OpenRouterData, now: datetime,
    ) -> list[dict[str, Any]]:
        try:
            # Authenticated responses share the documented public dataset. Keys never enter cache values.
            payload = self.cache_get_or_set(url, lambda: {
                "fetched_at": now.isoformat(),
                "payload": json.loads(self.fetcher(url, {"accept": "application/json", **headers})),
            })
            data = payload["payload"]
            if not isinstance(data, dict) or not isinstance(data.get("data"), list):
                raise ValueError("Expected a dataset object with a data array")
            rows = data["data"]
            if not all(isinstance(row, dict) for row in rows):
                raise ValueError("Dataset rows must be objects")
            links = data.get("links") or {}
            if not isinstance(links, dict) or links.get("next"):
                raise ValueError("Expected a complete unpaginated dataset")
            meta = data.get("meta") or {}
            if not isinstance(meta, dict):
                raise ValueError("Expected dataset metadata to be an object")
            result.sources.append(EvidenceSourceStatus(
                source=source, status="current", url=url, fetched_at=payload["fetched_at"],
                citation=meta.get("citation") or (
                    f"Source: OpenRouter (openrouter.ai/rankings), as of {meta.get('as_of')}."
                    if source == "openrouter-usage" else None
                ),
                license="CC BY 4.0" if headers else None,
                metadata=meta,
            ))
            return rows
        except (HTTPError, URLError, TimeoutError, ValueError, KeyError, TypeError) as error:
            detail = f"HTTP {error.code}" if isinstance(error, HTTPError) else type(error).__name__
            result.sources.append(EvidenceSourceStatus(
                source=source, status="unavailable", url=url, detail=detail,
            ))
            return []


def enrich_openrouter(
    catalog: ModelCatalog, data: OpenRouterData, provider_namespaces: dict[str, str],
) -> None:
    """Add evidence to existing records only, preserving provider, version and snapshot."""
    candidates: dict[tuple[str, str], dict[str, dict[str, Any]]] = {}
    for row in data.models:
        identity = row.get("id", "")
        if not isinstance(identity, str) or "/" not in identity or ":" in identity or identity.startswith("~"):
            continue
        provider, leaf = identity.split("/", 1)
        publisher = provider_namespaces.get(provider)
        if not publisher:
            continue
        canonical = row.get("canonical_slug")
        for value in (leaf, canonical.split("/")[-1] if isinstance(canonical, str) else ""):
            if value:
                key = (publisher.casefold(), normalize_model_identity(value))
                candidates.setdefault(key, {})[identity] = row

    public_status = next((s for s in data.sources if s.source == "openrouter-models" and s.status == "current"), None)
    for model_id, model in catalog.models.items():
        if not model.publisher:
            continue
        publisher = model.publisher.casefold()
        identities = [model_id, *model.aliases]
        matches: dict[str, dict[str, Any]] = {}
        for value in identities:
            normalized = normalize_model_identity(value.split("/")[-1])
            prefix = normalize_model_identity(model.publisher) + "-"
            matches.update(candidates.get((publisher, normalized), {}))
            if normalized.startswith(prefix):
                matches.update(candidates.get((publisher, normalized.removeprefix(prefix)), {}))
        exact = {key: row for key, row in matches.items() if key in identities}
        choices = exact or matches
        if len(choices) != 1:
            continue
        row = next(iter(choices.values()))
        source_model = row["id"]
        accepted = {source_model}
        if isinstance(row.get("canonical_slug"), str):
            accepted.add(row["canonical_slug"])
        fetched = public_status.fetched_at if public_status and public_status.fetched_at else catalog.updated_at
        observations = _public_benchmarks(row, fetched)
        for item in data.benchmarks:
            if item.get("model_permaslug") in accepted:
                observations.extend(_authenticated_benchmarks(item, data, catalog.updated_at))
        for item in data.usage:
            if item.get("model_permaslug") not in accepted:
                continue
            when = _date(item.get("date"))
            count = _number(item.get("total_tokens"))
            if when and count is not None and count >= 0:
                observations.append(ModelEvidence(
                    id=f"openrouter:usage:{source_model}:{when}", source="OpenRouter",
                    dataset="openrouter-usage-daily", name="total_tokens", source_model=source_model,
                    score=count, unit="tokens", published_at=when, period_start=when, period_end=when,
                    fetched_at=_fetched(data, "openrouter-usage", catalog.updated_at),
                    sources=[{"label": "OpenRouter rankings", "url": "https://openrouter.ai/rankings"}],
                ))
        unique = {item.id: item for item in observations}
        for item in unique.values():
            if isinstance(row.get("canonical_slug"), str):
                item.metadata = {**(item.metadata or {}), "canonical_slug": row["canonical_slug"]}
        model.evidence = [*(model.evidence or []), *unique.values()]


def _public_benchmarks(row: dict[str, Any], fetched: datetime) -> list[ModelEvidence]:
    evidence = []
    source_model = row["id"]
    benchmarks = row.get("benchmarks") or {}
    if not isinstance(benchmarks, dict):
        return []
    artificial = benchmarks.get("artificial_analysis") or {}
    for name, value in (artificial.items() if isinstance(artificial, dict) else []):
        score = _number(value)
        if score is not None:
            evidence.append(ModelEvidence(
                id=f"artificial-analysis:{source_model}:{name}", source="Artificial Analysis",
                dataset="artificial-analysis", name=name, source_model=source_model,
                score=score, unit="index", fetched_at=fetched,
                sources=[{"label": "Artificial Analysis", "url": "https://artificialanalysis.ai/"},
                         {"label": "OpenRouter models API", "url": OPENROUTER_MODELS_URL}],
            ))
    design = benchmarks.get("design_arena") or []
    for item in (design if isinstance(design, list) else []):
        if not isinstance(item, dict):
            continue
        score, rank = _number(item.get("elo")), _number(item.get("rank"))
        if score is None or not isinstance(item.get("arena"), str) or not isinstance(item.get("category"), str):
            continue
        name = f"{item.get('arena')}/{item.get('category')}"
        evidence.append(ModelEvidence(
            id=f"design-arena:{source_model}:{name}", source="Design Arena", dataset="design-arena",
            name=name, source_model=source_model, score=score, rank=int(rank) if rank and rank > 0 else None,
            unit="elo", fetched_at=fetched,
            sources=[{"label": "Design Arena", "url": "https://www.designarena.ai/"},
                     {"label": "OpenRouter models API", "url": OPENROUTER_MODELS_URL}],
        ))
    return evidence


def _authenticated_benchmarks(row: dict[str, Any], data: OpenRouterData, fallback: datetime) -> list[ModelEvidence]:
    source = row.get("source")
    model_id = row["model_permaslug"]
    fetched = _fetched(data, "openrouter-benchmarks", fallback)
    if source == "artificial-analysis":
        evidence = _public_benchmarks({"id": model_id, "benchmarks": {"artificial_analysis": {
            key: value for key, value in row.items() if key.endswith("_index")
        }}}, fetched)
    elif source == "design-arena":
        evidence = _public_benchmarks({"id": model_id, "benchmarks": {"design_arena": [row]}}, fetched)
    else:
        score = _number(row.get("accuracy", row.get("score")))
        if score is None:
            return []
        name = row.get("benchmark_type") or row.get("task_type") or "evaluation"
        evidence = [ModelEvidence(
            id=f"openrouter:{model_id}:{name}", source="OpenRouter", dataset="openrouter-benchmarks",
            name=name, source_model=model_id, score=score, unit="accuracy",
            published_at=_date(row.get("last_run_timestamp")), fetched_at=fetched,
            metadata={key: row[key] for key in ("total_tasks",) if isinstance(row.get(key), (int, float))},
            sources=[{"label": "OpenRouter benchmarks", "url": f"{OPENROUTER_BASE_URL}/benchmarks"}],
        )]
    for item in evidence:
        item.sources.append(SourceLink(label="OpenRouter Data API", url=OPENROUTER_DOCS_URL))
    return evidence


def _fetched(data: OpenRouterData, name: str, fallback: datetime) -> datetime:
    return next((s.fetched_at for s in data.sources if s.source == name and s.fetched_at), fallback)


def _date(value: Any) -> date | None:
    try:
        return date.fromisoformat(str(value)[:10])
    except ValueError:
        return None


def _number(value: Any) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    try:
        number = float(value)
        return number if math.isfinite(number) else None
    except (TypeError, ValueError):
        return None
