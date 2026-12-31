"""LM Arena rankings, LiveBench benchmarks, and the use cases they support."""

from __future__ import annotations

import re
from datetime import date
from typing import Any

from dbx_model_catalog.identity import normalize_model_identity

from .matching import _evaluation_identities
from .models import (
    DatabricksSupportedModel,
    LMArenaCatalogData,
    LMArenaRow,
    LiveBenchCatalogData,
    LiveBenchRow,
)
from .source_links import _dedupe_sources, _source_link

LM_ARENA_LEADERBOARD_URL = "https://arena.ai/leaderboard"
LIVE_BENCH_USE_CASES = {
    "Agentic Coding": ("coding", "agentic workflows"),
    "Coding": ("coding",),
    "Data Analysis": ("data analysis",),
    "IF": ("instruction following",),
    "Language": ("language understanding",),
    "Mathematics": ("mathematics",),
    "Reasoning": ("reasoning",),
}
LM_ARENA_USE_CASES = {
    "agent": ("agentic workflows", "tool use"),
    "document": ("document analysis",),
    "image_edit": ("image editing",),
    "image_to_video": ("image generation", "video generation"),
    "search": ("search",),
    "text": ("chat",),
    "text_to_image": ("image generation",),
    "text_to_video": ("video generation",),
    "video_edit": ("video editing",),
}


def _evaluation_variant(value: str) -> dict[str, Any] | None:
    identity = normalize_model_identity(value)
    parts = set(identity.split("-"))
    variant: dict[str, Any] = {}
    effort = next(
        (value for value in ("xhigh", "max", "high", "medium", "low", "minimal", "none", "default") if value in parts),
        None,
    )
    if effort:
        variant["reasoning_effort"] = effort
    if "thinking" in parts:
        variant.update(reasoning=True, reasoning_mode="thinking")
    elif "auto" in parts:
        variant.update(reasoning=True, reasoning_mode="auto")
    context = next(
        (int(match.group(1)) * 1000 for part in parts if (match := re.fullmatch(r"(\d+)k", part))),
        None,
    )
    if context:
        variant["context"] = context
    return variant or None


def _lm_arena_results(
    data: LMArenaCatalogData,
) -> dict[str, list[tuple[str, dict[str, Any]]]]:
    latest: dict[str, dict[tuple[str, str, str], tuple[str, dict[str, Any]]]] = {}
    for domain, configuration in data.configurations.items():
        for row in configuration.rows:
            ranking = _lm_arena_ranking(domain, row)
            if ranking:
                for identity in _evaluation_identities(row.model_name):
                    key = (domain, ranking["category"], row.model_name)
                    current = latest.setdefault(identity, {}).get(key)
                    if current is None or _ranking_sort_key(ranking) > _ranking_sort_key(current[1]):
                        latest[identity][key] = (domain, ranking)
    results: dict[str, list[tuple[str, dict[str, Any]]]] = {}
    for identity, rankings in latest.items():
        by_domain: dict[str, list[tuple[str, dict[str, Any]]]] = {}
        for domain, ranking in rankings.values():
            by_domain.setdefault(domain, []).append((domain, ranking))
        results[identity] = [item for domain_rankings in by_domain.values()
            for item in (
                [item for item in domain_rankings if item[1]["category"] == "overall"]
                or domain_rankings
            )]
    return results


def _ranking_sort_key(ranking: dict[str, Any]) -> tuple[date, int]:
    return ranking.get("published_at", date.min), -ranking["rank"]


def _matched_rankings(
    identities: set[str],
    results: dict[str, list[tuple[str, dict[str, Any]]]],
) -> list[tuple[str, dict[str, Any]]]:
    matches: list[tuple[str, dict[str, Any]]] = []
    seen: set[tuple[str, str, int, str, str | None]] = set()
    for identity in identities:
        for domain, ranking in results.get(identity, []):
            key = (domain, ranking["category"], ranking["rank"], ranking["metric"], ranking.get("source_model"))
            if key not in seen:
                matches.append((domain, ranking))
                seen.add(key)
    return sorted(matches, key=lambda item: item[1]["rank"])


def _lm_arena_ranking(
    domain: str,
    row: LMArenaRow,
) -> dict[str, Any] | None:
    if row.rank is None:
        return None
    common: dict[str, Any] = {
        "source_model": row.model_name,
        "domain": domain,
        "category": row.category or "overall",
        "rank": row.rank,
        "sources": _dedupe_sources(
            [
                _source_link("LM Arena", LM_ARENA_LEADERBOARD_URL),
                _source_link("LM Arena dataset", row.source_url or ""),
            ]
        ),
    }
    if row.leaderboard_publish_date:
        common["published_at"] = row.leaderboard_publish_date.date()
    if variant := _evaluation_variant(row.model_name):
        common["variant"] = variant
    if None not in (row.rating, row.rating_lower, row.rating_upper, row.variance, row.vote_count):
        return {
            **common,
            "metric": "rating",
            "rating": row.rating,
            "lower": row.rating_lower,
            "upper": row.rating_upper,
            "variance": row.variance,
            "votes": row.vote_count,
        }
    if None not in (row.score, row.score_ci_lower, row.score_ci_upper, row.observation_count):
        return {
            **common,
            "metric": "score",
            "score": row.score,
            "lower": row.score_ci_lower,
            "upper": row.score_ci_upper,
            "observations": row.observation_count,
            "sessions": row.session_count,
        }
    return None


def _live_bench_results(data: LiveBenchCatalogData) -> dict[str, list[dict[str, Any]]]:
    category_scores: dict[str, list[tuple[LiveBenchRow, float]]] = {}
    for category, tasks in data.categories.items():
        category_scores[category] = [
            (row, sum(scores) / len(scores))
            for row in data.rows
            if (scores := [row.scores[task] for task in tasks if row.scores.get(task) is not None])
        ]

    results: dict[str, list[dict[str, Any]]] = {}
    for category, rows in category_scores.items():
        ranked = sorted(rows, key=lambda item: item[1], reverse=True)
        tasks = data.categories[category]
        for rank, (row, score) in enumerate(ranked, start=1):
            benchmark: dict[str, Any] = {
                "source_model": row.model,
                "name": category,
                "rank": rank,
                "score": round(score, 3),
                "task_count": len(tasks),
                "published_at": date.fromisoformat(data.release),
                "sources": _dedupe_sources(
                    [_source_link("LiveBench", row.source_url or "")]
                ),
            }
            if variant := _evaluation_variant(row.model):
                benchmark["variant"] = variant
            for identity in _evaluation_identities(row.model):
                results.setdefault(identity, []).append(benchmark)
    return results


def _matched_benchmarks(
    identities: set[str],
    results: dict[str, list[dict[str, Any]]],
) -> list[dict[str, Any]]:
    matches: list[dict[str, Any]] = []
    seen: set[tuple[str, int, float, str | None]] = set()
    for identity in identities:
        for benchmark in results.get(identity, []):
            key = (benchmark["name"], benchmark["rank"], benchmark["score"], benchmark.get("source_model"))
            if key not in seen:
                matches.append(benchmark)
                seen.add(key)
    return sorted(matches, key=lambda benchmark: benchmark["rank"])


def _use_cases(
    documented: DatabricksSupportedModel,
    model_type: str,
    modalities: dict[str, list[str]],
    capabilities: dict[str, Any],
    rankings: list[tuple[str, dict[str, Any]]],
    benchmarks: list[dict[str, Any]],
) -> list[str]:
    values = list(documented.use_cases)
    if model_type == "chat":
        values.append("chat")
    elif model_type == "embedding":
        values.extend(("embeddings", "retrieval"))
    elif model_type == "reranking":
        values.extend(("reranking", "retrieval"))
    elif model_type == "transcription":
        values.append("transcription")
    elif model_type == "speech":
        values.append("speech generation")
    if capabilities.get("reasoning"):
        values.append("reasoning")
    if capabilities.get("tools"):
        values.extend(("tool use", "agentic workflows"))
    if capabilities.get("web_search"):
        values.append("search")
    if capabilities.get("attachments") or "application/pdf" in modalities["input"]:
        values.append("document analysis")
    if "image" in modalities["input"] and "text" in modalities["output"]:
        values.append("image understanding")
    if "image" in modalities["output"]:
        values.append("image generation")
    for domain, _ in rankings:
        base_domain = next((prefix for prefix in LM_ARENA_USE_CASES if domain.startswith(prefix)), None)
        if base_domain:
            values.extend(LM_ARENA_USE_CASES[base_domain])
    for benchmark in benchmarks:
        values.extend(LIVE_BENCH_USE_CASES.get(benchmark["name"], ()))
    return list(dict.fromkeys(value.strip().lower() for value in values if value.strip()))
