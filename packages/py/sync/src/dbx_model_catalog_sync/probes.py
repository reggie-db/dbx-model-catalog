"""Live forced tool choice probes against Unity Gateway model services.

Run locally with Databricks CLI authentication (``databricks auth token`` and
``databricks auth describe``; set ``DATABRICKS_CONFIG_PROFILE`` to choose a
profile). The probes write :data:`FORCED_TOOL_CHOICE_PROBES_PATH`, a committed
file that the catalog build merges into ``capabilities.forced_tool_choice_by_api``.
Publication never calls a workspace; CI reuses the committed results. A release
reruns the probes when the file is older than :data:`PROBE_CACHE_TTL`.

Only the Responses API types in :data:`PROBE_API_TYPES` are probed, and only for
model services the documentation sources don't settle. A documented ``false``
is settled; a documented ``true`` only says the parameter is accepted, so it is
probed, and the probe result replaces it.

Each probe sends a prompt that does not invite tool use, one function tool, and
a forced choice: ``required``, then a named tool. A response that calls the tool
is ``supported``; a 4xx response naming ``tool_choice`` is ``rejected``; any
other success is ``ignored``. Other errors record nothing, and the previous
result for that model service, if any, is kept.

Models are nondeterministic, so each probe repeats up to ``samples`` times: it
is ``supported`` only when every sample calls the tool, and stops at the first
``rejected`` or ``ignored`` sample.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import time
import urllib.error
import urllib.request
from collections.abc import Callable, Mapping, Sequence
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, Literal
from urllib.parse import urlencode

from dbx_model_catalog.serving_endpoints import model_service_name
from dbx_model_catalog.workspace_rules import WORKSPACE_OVERLAY_RULES

ForcedToolChoiceSupport = Literal["supported", "rejected", "ignored"]

FORCED_TOOL_CHOICE_PROBES_PATH = Path(__file__).with_name("data") / "forced-tool-choice-probes.json"
FORCED_TOOL_CHOICE_PROBES_URL = (
    "https://github.com/reggie-db/dbx-model-catalog/blob/main/"
    "packages/py/sync/src/dbx_model_catalog_sync/data/forced-tool-choice-probes.json"
)
PROBE_API_TYPES = (
    "mlflow/v1/responses",
    "codex/v1/responses",
    "openai/v1/responses",
)
PROBE_CACHE_TTL = timedelta(days=7)
# Seconds to wait before each retry of a rate-limited, unavailable, or timed-out request.
PROBE_RETRY_DELAYS = (15.0, 30.0, 60.0, 120.0, 240.0)
PROBE_RETRY_STATUSES = frozenset({0, 429, 500, 502, 503, 504})
PROBE_PROMPT = "Hi, how are you today?"
PROBE_MAX_OUTPUT_TOKENS = 600
PROBE_TOOL = {
    "name": "get_weather",
    "description": "Get the current weather for a city.",
    "parameters": {
        "type": "object",
        "properties": {"city": {"type": "string"}},
        "required": ["city"],
    },
}
Post = Callable[[str, Mapping[str, Any]], tuple[int, Any]]
# One attempt: status (0 for a transport failure), body, and the Retry-After seconds, if any.
Attempt = Callable[[], tuple[int, Any, float | None]]


def probe_request(model: str, mode: Literal["forced", "named"]) -> dict[str, Any]:
    """Responses request body for one probe."""
    name = PROBE_TOOL["name"]
    return {
        "model": model,
        "max_output_tokens": PROBE_MAX_OUTPUT_TOKENS,
        "input": PROBE_PROMPT,
        "tools": [{"type": "function", **PROBE_TOOL}],
        "tool_choice": "required" if mode == "forced" else {"type": "function", "name": name},
    }


def classify_probe(status: int, body: Any) -> ForcedToolChoiceSupport | None:
    """Classify one Responses probe reply; ``None`` when it failed for another reason."""
    if 400 <= status < 500:
        text = body if isinstance(body, str) else json.dumps(body)
        return "rejected" if "tool_choice" in text.casefold() else None
    if not 200 <= status < 300 or not isinstance(body, Mapping):
        return None
    called = any(
        isinstance(item, Mapping) and item.get("type") == "function_call" and item.get("name") == PROBE_TOOL["name"]
        for item in body.get("output") or []
    )
    return "supported" if called else "ignored"


def combine_probes(results: Sequence[ForcedToolChoiceSupport | None]) -> ForcedToolChoiceSupport | None:
    """One value per API: absent if any probe failed, else rejected, then ignored, then supported."""
    if not results or any(result is None for result in results):
        return None
    for value in ("rejected", "ignored"):
        if value in results:
            return value  # type: ignore[return-value]
    return "supported"


def sample_probe(
    api_type: str, name: str, mode: Literal["forced", "named"], post: Post, samples: int
) -> ForcedToolChoiceSupport | None:
    """Repeat one probe: supported only if every sample calls the tool; stop at the first other result."""
    result: ForcedToolChoiceSupport | None = None
    for _ in range(max(1, samples)):
        status, body = post(f"/ai-gateway/{api_type}", probe_request(name, mode))
        result = classify_probe(status, body)
        if result != "supported":
            return result
    return result


def probe_service(
    name: str, api_types: Sequence[str], post: Post, *, samples: int = 1
) -> dict[str, dict[str, Any]]:
    """Probe every Responses API type a model service lists."""
    results: dict[str, dict[str, Any]] = {}
    for api_type in [api for api in PROBE_API_TYPES if api in api_types]:
        probes: dict[str, Any] = {}
        for mode in ("forced", "named"):
            probes[mode] = sample_probe(api_type, name, mode, post, samples)
        if (result := combine_probes([probes["forced"], probes["named"]])) is not None:
            results[api_type] = {"result": result, **probes}
    return results


def _cli_json(args: Sequence[str]) -> Any:
    completed = subprocess.run(["databricks", *args, "-o", "json"], capture_output=True, text=True, check=True)
    return json.loads(completed.stdout)


def _workspace() -> tuple[str, str]:
    token = _cli_json(["auth", "token"])["access_token"]
    host = _cli_json(["auth", "describe"])["details"]["host"].rstrip("/")
    return host, token


def with_retries(
    attempt: Attempt,
    *,
    delays: Sequence[float] = PROBE_RETRY_DELAYS,
    sleep: Callable[[float], None] = time.sleep,
) -> tuple[int, Any]:
    """Retry rate-limited, unavailable, and failed requests, waiting at least Retry-After."""
    for delay in (*delays, None):
        status, body, retry_after = attempt()
        if status not in PROBE_RETRY_STATUSES or delay is None:
            return status, body
        sleep(max(delay, retry_after or 0.0))
    raise AssertionError("unreachable")


def _retry_after(error: urllib.error.HTTPError) -> float | None:
    try:
        return float(error.headers.get("Retry-After", ""))
    except (TypeError, ValueError):
        return None


def _requester(host: str, token: str) -> tuple[Callable[[str], Any], Post]:
    headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}

    def get(path: str) -> Any:
        with urllib.request.urlopen(urllib.request.Request(f"{host}{path}", headers=headers), timeout=60) as response:
            return json.loads(response.read())

    def post(path: str, payload: Mapping[str, Any]) -> tuple[int, Any]:
        data = json.dumps(payload).encode()

        def attempt() -> tuple[int, Any, float | None]:
            request = urllib.request.Request(f"{host}{path}", data=data, headers=headers, method="POST")
            try:
                with urllib.request.urlopen(request, timeout=180) as response:
                    return response.status, json.loads(response.read() or b"{}"), None
            except urllib.error.HTTPError as error:
                return error.code, error.read().decode(errors="replace")[:2000], _retry_after(error)
            except (TimeoutError, urllib.error.URLError, json.JSONDecodeError):
                return 0, None, None

        return with_retries(attempt)

    return get, post


def service_probe_api_types(supported_api_types: Sequence[str]) -> list[str]:
    """Responses API types to probe for a model service, from the types it lists.

    A chat model service gets ``mlflow/v1/responses`` even when it lists only
    Chat Completions, because some such services serve it anyway; one that
    rejects the request records nothing. Other Responses types need a listing.
    """
    listed = set(supported_api_types)
    chat = "mlflow/v1/chat/completions" in listed or bool(listed & set(PROBE_API_TYPES))
    return [api for api in PROBE_API_TYPES if api in listed or (chat and api == "mlflow/v1/responses")]


def responses_model_services(get: Callable[[str], Any]) -> list[tuple[str, list[str]]]:
    """``system.ai`` chat model services, each with the Responses API types to probe."""
    rules = WORKSPACE_OVERLAY_RULES.model_services
    services: list[tuple[str, list[str]]] = []
    for parent in rules.parents:
        token: str | None = None
        while True:
            query = {"parent": parent, **rules.query, **({"page_token": token} if token else {})}
            page = get(f"{rules.path}?{urlencode(query, safe='/')}")
            for service in page.get("model_services") or []:
                name = model_service_name(service.get("name"))
                apis = service_probe_api_types(service.get("supported_api_types") or [])
                if name and apis:
                    services.append((name, apis))
            token = page.get("next_page_token")
            if not token:
                break
    return sorted(services)


def probes_are_fresh(probes: Mapping[str, Any], now: datetime, ttl: timedelta = PROBE_CACHE_TTL) -> bool:
    """True when ``probed_at`` is younger than ``ttl``."""
    try:
        probed_at = datetime.fromisoformat(str(probes.get("probed_at") or "").replace("Z", "+00:00"))
    except ValueError:
        return False
    return now - probed_at < ttl


def merge_probes(
    previous: Mapping[str, Mapping[str, Any]],
    results: Mapping[str, Mapping[str, Any]],
    *,
    keep: Sequence[str] = (),
) -> dict[str, dict[str, Any]]:
    """New results per model service; a service whose probes all failed keeps its previous result.

    Services in ``results`` with no result and no previous result are omitted, as
    is every previous service not in ``results`` unless it is named in ``keep``.
    """
    merged = {name: dict(previous[name]) for name in keep if name in previous}
    for name, apis in results.items():
        if apis:
            merged[name] = dict(apis)
        elif name in previous:
            merged[name] = dict(previous[name])
    return dict(sorted(merged.items()))


def documented_forced_tool_choice_services() -> set[str]:
    """Model ids and service names the documentation sources settle: ``forced_tool_choice`` is false.

    A documented true only says the parameter is accepted, so those are probed.
    """
    from .catalog import CatalogSync, build_model_catalog

    catalog = build_model_catalog(CatalogSync().sync_sources(), forced_tool_choice_probes={"models": {}})
    names: set[str] = set()
    for model_id, model in catalog.model_dump(mode="json", by_alias=True)["models"].items():
        if (model.get("capabilities") or {}).get("forced_tool_choice") is not False:
            continue
        names.add(model_id)
        names.update(
            item["service_name"] for item in (model.get("availability") or {}).values() if item.get("service_name")
        )
    return names


def run_probes(
    *,
    cloud: str,
    previous: Mapping[str, Any],
    workers: int = 3,
    samples: int = 3,
    only: Sequence[str] = (),
) -> dict[str, Any]:
    """Probe undocumented Responses model services and merge them into ``previous``."""
    skip = set() if only else documented_forced_tool_choice_services()
    host, token = _workspace()
    get, post = _requester(host, token)
    services = [
        item for item in responses_model_services(get)
        if (item[0] in only if only else item[0] not in skip)
    ]
    with ThreadPoolExecutor(max_workers=workers) as pool:
        results = dict(pool.map(lambda item: (item[0], probe_service(item[0], item[1], post, samples=samples)), services))
    if services and not any(results.values()):
        raise RuntimeError(f"Every probe of {len(services)} model services failed; nothing was written.")
    previous_models: Mapping[str, Mapping[str, Any]] = previous.get("models") or {}
    keep = [name for name in previous_models if name not in results] if only else []
    return {
        "schema_version": 1,
        "probed_at": (
            previous.get("probed_at") if only and previous.get("probed_at")
            else datetime.now(UTC).replace(microsecond=0).isoformat().replace("+00:00", "Z")
        ),
        "cloud": cloud,
        "prompt": PROBE_PROMPT,
        "max_output_tokens": PROBE_MAX_OUTPUT_TOKENS,
        "samples": samples,
        "api_types": list(PROBE_API_TYPES),
        "models": merge_probes(previous_models, results, keep=keep),
    }


def load_forced_tool_choice_probes(path: Path = FORCED_TOOL_CHOICE_PROBES_PATH) -> dict[str, Any]:
    """Committed probe results, or an empty result set when none were recorded."""
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {"models": {}}


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="dbx-model-catalog-probe-tool-choice",
        description=(
            "Probe forced tool choice on the Unity Gateway Responses APIs of model services the documentation "
            f"leaves unstated. Skips when the results file is younger than {PROBE_CACHE_TTL.days} days."
        ),
    )
    parser.add_argument("--cloud", default="aws", help="Cloud of the probed workspace (recorded, not the host).")
    parser.add_argument("--output", default=str(FORCED_TOOL_CHOICE_PROBES_PATH), help="Results file to read and write.")
    parser.add_argument("--workers", type=int, default=3, help="Concurrent model services.")
    parser.add_argument("--samples", type=int, default=3, help="Repeats per probe; supported needs every sample to call the tool.")
    parser.add_argument(
        "--only", action="append", default=[],
        help="Probe only this model service, even if documented or fresh; repeatable. Keeps the other results.",
    )
    options = parser.parse_args(argv)
    output = Path(options.output)
    previous = load_forced_tool_choice_probes(output)
    if not options.only and probes_are_fresh(previous, datetime.now(UTC)):
        print(f"Probe results from {previous['probed_at']} are younger than {PROBE_CACHE_TTL.days} days; skipping.")
        return 0
    payload = run_probes(
        cloud=options.cloud, previous=previous, workers=options.workers, samples=options.samples, only=options.only,
    )
    output.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote probe results for {len(payload['models'])} model services to {output}.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())


__all__ = [
    "FORCED_TOOL_CHOICE_PROBES_PATH",
    "FORCED_TOOL_CHOICE_PROBES_URL",
    "ForcedToolChoiceSupport",
    "PROBE_API_TYPES",
    "PROBE_CACHE_TTL",
    "PROBE_RETRY_DELAYS",
    "classify_probe",
    "combine_probes",
    "documented_forced_tool_choice_services",
    "load_forced_tool_choice_probes",
    "main",
    "merge_probes",
    "probe_request",
    "probe_service",
    "probes_are_fresh",
    "sample_probe",
    "service_probe_api_types",
    "with_retries",
]
