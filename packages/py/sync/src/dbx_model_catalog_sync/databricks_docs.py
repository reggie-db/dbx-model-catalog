"""Parsers for the public Databricks model documentation and latency benchmark."""

from __future__ import annotations

import re
from datetime import datetime
from statistics import median
from typing import Any
from urllib.parse import urljoin

from bs4 import BeautifulSoup, Tag

from .html_extract import _html_tables, _html_tables_with_headings, _section_elements, _text
from .models import (
    DatabricksNotice,
    DatabricksOutputTokenLimit,
    DatabricksSupportedModel,
    DatabricksSupportedModelsPage,
)
from .source_urls import DATABRICKS_RATE_LIMITS_URL


def parse_databricks_supported_models_page(html: str, source_url: str) -> DatabricksSupportedModelsPage:
    soup = BeautifulSoup(html, "html.parser")
    canonical = soup.select_one('link[rel="canonical"]')
    page_url = canonical.get("href") if canonical else source_url
    title = _text(soup.find("h1")) or "Supported models"
    description = soup.select_one('meta[name="description"]')
    modified = soup.select_one('meta[property="article:modified_time"]')
    models: list[DatabricksSupportedModel] = []
    documented_identities: set[str] = set()
    introduction: list[str] = []
    current: DatabricksSupportedModel | None = None
    content = soup.find("article") or soup.find("main") or soup
    headings = ("h2", "h3")
    for element in content.find_all([*headings, "p", "li", "div"]):
        if any(_notice_kind(parent) for parent in element.find_parents("div")):
            continue
        if element.name in headings:
            if (element.get("id") or "") == "additional-resources":
                break
            current = DatabricksSupportedModel(
                sectionId=element.get("id") or _slug(_text(element)),
                name=_text(element),
            )
            models.append(current)
            continue
        if element.name == "div" and _notice_kind(element):
            if current is not None:
                notice = _parse_notice(element, page_url)
                if notice:
                    current.notices.append(DatabricksNotice.model_validate(notice))
            continue
        if element.name == "div":
            continue
        # A list item can wrap paragraphs or another list. Process those leaves
        # instead, so one metadata declaration is not read twice or concatenated.
        if element.name == "li" and element.find(["p", "li"]) is not None:
            continue
        if element.find_parent("p") is not None:
            continue
        text = _text(element)
        if not text:
            continue
        key, separator, value = text.partition(":")
        normalized = key.casefold()
        if separator and (
            "model service name" in normalized or "endpoint name" in normalized
        ):
            documented_identities.add(value.strip())
        if current is None:
            introduction.append(text)
            continue
        model = current
        if separator:
            if "model service name" in normalized:
                model.service_name = value.strip()
            elif "endpoint name" in normalized:
                model.endpoint_name = value.strip()
            elif "supported inputs" in normalized:
                model.supported_inputs = [item.strip() for item in value.split(",") if item.strip()]
            elif "publisher" in normalized:
                model.publisher = value.strip()
            elif "status" in normalized:
                model.status = value.strip()
            else:
                model.paragraphs.append(text)
        else:
            model.paragraphs.append(text)
    delegations = parse_databricks_limit_delegations(soup.get_text(" "))
    for model in models:
        model.description = _join_paragraphs(model.paragraphs)
        model.context_window = extract_databricks_context_window(model.description)
        model.limit_delegations = delegations
    models = [model for model in models if model.endpoint_name or model.service_name]
    parsed_identities = {
        identity
        for model in models
        for identity in (model.endpoint_name, model.service_name)
        if identity
    }
    missing = documented_identities - parsed_identities
    if missing:
        raise ValueError(
            f"Supported-model identities were not parsed from {source_url}: "
            + ", ".join(sorted(missing))
        )
    return DatabricksSupportedModelsPage(
        metadata={
            "sourceUrl": page_url,
            "title": title,
            "description": description.get("content") if description else None,
            "modifiedAt": modified.get("content") if modified else None,
        },
        introduction=introduction,
        models=models,
        additionalResources=[],
    )


def parse_databricks_reasoning_models(html: str) -> list[dict[str, Any]]:
    """Rows of the "Query reasoning models" tables: model names, type, details, and parameters.

    Each row lists every model name it documents as code in its first cell. The
    page omits optional closing tags, so rows and cells split on their opening tags.
    """
    rows: list[dict[str, Any]] = []
    seen: set[tuple[str, ...]] = set()
    for table in re.findall(r"<table\b.*?</table>", html, flags=re.S | re.I):
        head, _, body = table.partition("<tbody")
        headers = [
            _text(BeautifulSoup(cell, "html.parser")).casefold()
            for cell in re.split(r"<th\b[^>]*>", head, flags=re.I)[1:]
        ]
        if not headers or headers[0] != "models" or "parameters" not in headers:
            continue
        for row in re.split(r"<tr\b[^>]*>", body, flags=re.I)[1:]:
            cells = [BeautifulSoup(cell, "html.parser") for cell in re.split(r"<td\b[^>]*>", row, flags=re.I)[1:]]
            if len(cells) < 4:
                continue
            models = tuple(dict.fromkeys(
                value for code in cells[0].find_all("code")
                if (value := _text(code)) and re.fullmatch(r"[A-Za-z0-9_.\-]+", value)
            ))
            if not models or models in seen:
                continue
            seen.add(models)
            rows.append({
                "models": list(models),
                "type": _text(cells[1]),
                "details": _text(cells[2]),
                "parameters": _text(cells[3]),
            })
    if not rows:
        raise ValueError("Databricks documentation contained no reasoning model rows")
    return rows


def parse_thinking_rejects_forced_tool_choice(markdown: str) -> bool:
    """True when the provider documents that forcing a tool call fails while thinking is on."""
    text = re.sub(r"\s+", " ", markdown)
    return any(
        re.search(pattern, sentence, re.I)
        for sentence in re.split(r"(?<=[.!?])\s+", text)
        if re.search(r"\bthinking\b", sentence, re.I)
        for pattern in (
            r"\bforced tool (?:calls?|use)\b[^.]*\b(?:error|not supported|rejected|incompatible)",
            r"tool_choice[^.]*\b(?:any|tool)\b[^.]*\b(?:error|not supported|rejected|incompatible)",
        )
    )


def parse_databricks_capabilities(
    responses_html: str, web_search_html: str
) -> dict[str, list[str]]:
    responses_soup = BeautifulSoup(responses_html, "html.parser")
    response_models = _section_code_values(
        responses_soup, "databricks-hosted-foundation-models"
    )
    if not response_models:
        raise ValueError("Databricks documentation contained no Responses models")
    input_text = " ".join(
        _text(element)
        for element in _section_elements(responses_soup, "supported-input-types")
    ).casefold()
    limitations = {
        _text(code)
        for element in _section_elements(responses_soup, "limitations")
        for code in element.find_all("code")
    }
    web_search_soup = BeautifulSoup(web_search_html, "html.parser")
    web_search_models = _section_code_values(web_search_soup, "supported-models")
    if not web_search_models:
        raise ValueError("Databricks documentation contained no native web-search models")
    return {
        "responses": response_models,
        "image_input": response_models if {"text", "image"} <= set(re.findall(r"[a-z]+", input_text)) else [],
        "apply_patch": response_models if "apply_patch" in limitations else [],
        "web_search": web_search_models,
    }


def parse_databricks_rate_limits(html: str) -> dict[str, dict[str, int | None]]:
    result: dict[str, dict[str, int | None]] = {}
    for rows in _html_tables(html):
        if not rows:
            continue
        headers = [value.casefold() for value in rows[0]]
        if not headers or not any("itpm" in value for value in headers):
            continue
        if not any("otpm" in value for value in headers):
            continue
        input_index = next(i for i, value in enumerate(headers) if "itpm" in value)
        output_index = next(i for i, value in enumerate(headers) if "otpm" in value)
        queries_index = next(
            (i for i, value in enumerate(headers) if "rph" in value or "qph" in value),
            None,
        )
        for row in rows[1:]:
            if not row:
                continue
            key = _public_model_key(row[0])
            if not key:
                continue
            result[key] = {
                "input_tokens_per_minute": _documented_integer(row[input_index] if input_index < len(row) else ""),
                "output_tokens_per_minute": _documented_integer(row[output_index] if output_index < len(row) else ""),
                "queries_per_hour": _documented_integer(row[queries_index] if queries_index is not None and queries_index < len(row) else ""),
            }
    if not result:
        raise ValueError("Databricks documentation contained no model rate limits")
    return result


_LIMIT_DELEGATION = re.compile(
    r"For\s+(?P<families>[^.]+?)\s+models,\s+the\s+context\s+window\s+and\s+maximum\s+output\s+tokens\s+"
    r"match\s+the\s+values\s+published\s+by\s+the\s+respective\s+model\s+provider",
    re.IGNORECASE,
)


def parse_databricks_limit_delegations(text: str) -> list[str]:
    """Model families whose context window and maximum output Databricks delegates to the provider.

    Parsed from the supported-models statement, for example
    "For OpenAI, Google Gemini, and Anthropic models, the context window and maximum
    output tokens match the values published by the respective model provider."
    Returns an empty list when the statement is absent, so no provider limits are trusted.
    """
    match = _LIMIT_DELEGATION.search(re.sub(r"\s+", " ", text))
    if not match:
        return []
    families = re.split(r"\s*,\s*(?:and\s+)?|\s+and\s+", match.group("families"))
    return [family.strip() for family in families if family.strip()]


def parse_databricks_output_token_limits(
    html: str, source_url: str = DATABRICKS_RATE_LIMITS_URL
) -> dict[str, DatabricksOutputTokenLimit]:
    """Parse per-request maximum output tokens, keyed by public model identity.

    Only tables with a "Maximum output tokens" or "Output token limit" column are
    read. ITPM/OTPM tables are per-minute throughput quotas, never request limits.
    Earlier tables win, so the pay-per-token table precedes provisioned throughput.
    """
    result: dict[str, DatabricksOutputTokenLimit] = {}
    for heading, rows in _html_tables_with_headings(html):
        headers = [value.casefold() for value in rows[0]]
        if any("tpm" in value or "per minute" in value for value in headers):
            continue
        column = next(
            (
                index
                for index, value in enumerate(headers)
                if re.search(r"\b(?:max(?:imum)? output tokens?|output tokens? limit)\b", value)
            ),
            None,
        )
        if not column:  # Column 0 names the model; None means no output-limit column.
            continue
        url = f"{source_url.split('#', 1)[0]}#{heading}" if heading else source_url
        for row in rows[1:]:
            key = _public_model_key(row[0]) if row else ""
            value = _documented_integer(row[column]) if column < len(row) else None
            if key and value:
                result.setdefault(
                    key, DatabricksOutputTokenLimit(output=value, sourceUrl=url)
                )
    if not result:
        raise ValueError("Databricks documentation contained no maximum output-token limits")
    return result


_TOKEN_COUNT = r"(?P<count>\d[\d,]*(?:\.\d+)?)\s*(?P<unit>k|m|million|thousand)?\b"
_CONTEXT_WINDOW_PATTERNS = (
    # "256K context window", "500,000-token context window", "128K token context"
    re.compile(rf"(?<![~\w.,]){_TOKEN_COUNT}(?:[\s-]*tokens?)?[\s-]+context\b", re.I),
    # "context window of up to 1,048,576 tokens", "context length of 1 million tokens"
    re.compile(
        rf"\bcontext(?:\s+(?:window|length))?\s+of\s+(?:up\s+to\s+)?{_TOKEN_COUNT}\s+tokens\b",
        re.I,
    ),
)
_TOKEN_UNITS = {"k": 1_000, "thousand": 1_000, "m": 1_000_000, "million": 1_000_000}


def extract_databricks_context_window(description: str) -> int | None:
    """Return the context window a Databricks model description states explicitly.

    Approximate (``~``) values and descriptions with conflicting values yield None.
    """
    values = {
        round(float(match["count"].replace(",", "")) * _TOKEN_UNITS.get((match["unit"] or "").casefold(), 1))
        for pattern in _CONTEXT_WINDOW_PATTERNS
        for match in pattern.finditer(description)
    }
    return values.pop() if len(values) == 1 else None


def parse_databricks_retired_models(html: str) -> list[dict[str, Any]]:
    result: dict[str, dict[str, Any]] = {}
    for rows in _html_tables(html):
        if not rows:
            continue
        headers = [value.casefold() for value in rows[0]]
        if not headers or headers[0] not in {"open model", "partner model"}:
            continue
        for row in rows[1:]:
            if len(row) < 2:
                continue
            replacement = row[2].strip() if len(row) > 2 else None
            schedules = _retirement_schedules(row[1])
            for name in (part.strip() for part in row[0].split("/")):
                if not name:
                    continue
                key = _public_model_key(name)
                if key:
                    result[key] = {
                        "name": name,
                        "schedules": schedules,
                        "replacement_name": replacement or None,
                    }
    if not result:
        raise ValueError("Databricks documentation contained no retired models")
    return list(result.values())


def parse_model_latency_benchmark(payload: object) -> dict[str, dict[str, Any]]:
    if not isinstance(payload, dict):
        raise ValueError("Latency benchmark payload must be an object")
    generated_at = payload.get("generated_at")
    completion_tokens = payload.get("max_tokens")
    results = payload.get("results")
    if not isinstance(generated_at, str) or not isinstance(completion_tokens, int) or not isinstance(results, list):
        raise ValueError("Latency benchmark payload is missing required fields")
    groups: dict[str, dict[str, Any]] = {}
    for row in results:
        if not isinstance(row, dict) or row.get("ok") is not True:
            continue
        model = row.get("model")
        throughput = row.get("tokens_per_second")
        ttft = row.get("ttft_millis")
        runs = row.get("successful_runs")
        if not isinstance(model, str) or not isinstance(throughput, (int, float)) or throughput <= 0:
            continue
        if not isinstance(ttft, (int, float)) or not isinstance(runs, int) or runs <= 0:
            continue
        key = _public_model_key(model.rsplit("/", 1)[-1])
        if not key:
            continue
        group = groups.setdefault(key, {"ttft": [], "throughput": [], "response": [], "runs": 0})
        group["ttft"].append(float(ttft))
        group["throughput"].append(float(throughput))
        group["response"].append(float(ttft) + completion_tokens / float(throughput) * 1000)
        group["runs"] += runs
    models = {
        key: {
            "score": round(median(group["response"])),
            "measurements": {
                "time_to_first_token_ms": round(median(group["ttft"]), 3),
                "output_tokens_per_second": round(median(group["throughput"]), 3),
                "successful_run_count": group["runs"],
                "completion_token_count": completion_tokens,
                "measured_at": generated_at,
            },
        }
        for key, group in groups.items()
    }
    if not models:
        raise ValueError("Latency benchmark contained no successful model runs")
    return models


def _section_code_values(soup: BeautifulSoup, heading_id: str) -> list[str]:
    values = []
    for element in _section_elements(soup, heading_id):
        if element.name == "code":
            values.append(_text(element))
        values.extend(_text(code) for code in element.find_all("code"))
    return list(dict.fromkeys(value for value in values if _public_model_key(value)))


def _public_model_key(value: str) -> str:
    normalized = value.strip().rstrip("*").strip()
    normalized = re.sub(r"\s*\((?:public\s+)?(?:preview|beta|legacy)\)\s*$", "", normalized, flags=re.I)
    normalized = re.sub(r"^system\.ai[.-]", "", normalized, flags=re.I)
    normalized = re.sub(r"^databricks-", "", normalized, flags=re.I)
    normalized = re.sub(r"([a-z])([0-9])", r"\1-\2", normalized.casefold())
    normalized = re.sub(r"([0-9])([a-z])", r"\1-\2", normalized)
    return re.sub(r"[^a-z0-9]+", "-", normalized).strip("-")


def _documented_integer(value: str) -> int | None:
    normalized = value.strip().replace(",", "")
    return int(normalized) if normalized.isdigit() else None


def _retirement_schedules(value: str) -> list[dict[str, Any]]:
    matches = list(
        re.finditer(
            r"(?P<offering>Pay-per-token|Provisioned throughput):\s*"
            r"(?P<date>[A-Z][a-z]+\s+\d{1,2},\s+\d{4})",
            value,
        )
    )
    schedules: dict[str, list[str]] = {}
    for match in matches:
        parsed = datetime.strptime(match.group("date"), "%B %d, %Y").date().isoformat()
        offering = (
            "pay_per_token"
            if match.group("offering") == "Pay-per-token"
            else "provisioned_throughput"
        )
        schedules.setdefault(offering, []).append(parsed)
    return [
        {"offering": offering, "dates": list(dict.fromkeys(dates))}
        for offering, dates in schedules.items()
    ]


def _join_paragraphs(values: list[str]) -> str:
    paragraphs = dict.fromkeys(value for value in values if value)
    return " ".join(
        value if value.endswith((".", "!", "?")) else f"{value}."
        for value in paragraphs
    )


def _slug(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", value.casefold()).strip("-")


def _notice_kind(tag: Tag | None) -> str | None:
    if tag is None:
        return None
    classes = " ".join(tag.get("class", []))
    match = re.search(r"(?:admonition[-_ ]?)?(note|important|warning|tip|caution|info)", classes, re.I)
    return match.group(1).lower() if match else None


def _parse_notice(tag: Tag, source_url: str) -> dict[str, object] | None:
    kind = _notice_kind(tag)
    if not kind:
        return None
    parts = []
    for paragraph in tag.find_all("p"):
        if paragraph.find_parent("p") is not None:
            continue
        value = _text(paragraph)
        if value.casefold() == kind:
            continue
        parts.append(value)
    text = " ".join(dict.fromkeys(parts))
    links = [
        {
            "label": _text(link) or "Linked documentation",
            "url": urljoin(source_url, link["href"]),
        }
        for link in tag.find_all("a", href=True)
        if urljoin(source_url, link["href"]).startswith(("http://", "https://"))
    ]
    return {"kind": kind, "text": text, "links": links} if text else None
