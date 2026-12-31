"""Live forced tool choice probes against Unity Gateway model services.

Run locally with Databricks CLI authentication (``databricks auth token`` and
``databricks auth describe``; set ``DATABRICKS_CONFIG_PROFILE`` to choose a
profile). The probes write :data:`FORCED_TOOL_CHOICE_PROBES_PATH`, a committed
file that the catalog build merges into ``capabilities.forced_tool_choice_by_api``.
Publication never calls a workspace; CI reuses the committed results.

Each probe sends a prompt that does not invite tool use, one function tool, and
a forced choice: ``required`` (Chat Completions and Responses) or
``{"type": "any"}`` (Anthropic Messages), then a named tool. A response that
calls the tool is ``supported``; a 4xx response naming ``tool_choice`` is
``rejected``; any other success is ``ignored``. Other errors record nothing.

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
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

ForcedToolChoiceSupport = Literal["supported", "rejected", "ignored"]

FORCED_TOOL_CHOICE_PROBES_PATH = Path(__file__).with_name("data") / "forced-tool-choice-probes.json"
FORCED_TOOL_CHOICE_PROBES_URL = (
    "https://github.com/reggie-db/dbx-model-catalog/blob/main/"
    "packages/py/sync/src/dbx_model_catalog_sync/data/forced-tool-choice-probes.json"
)
PROBE_API_TYPES = (
    "anthropic/v1/messages",
    "mlflow/v1/responses",
    "mlflow/v1/chat/completions",
    "codex/v1/responses",
)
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
MODEL_SERVICES_PATH = "/api/2.1/unity-catalog/model-services"
MODEL_SERVICE_PARENT = "schemas/system.ai"

Post = Callable[[str, Mapping[str, Any]], tuple[int, Any]]


def probe_request(api_type: str, model: str, mode: Literal["forced", "named"]) -> dict[str, Any]:
    """Request body for one probe."""
    name = PROBE_TOOL["name"]
    if api_type == "anthropic/v1/messages":
        return {
            "model": model,
            "max_tokens": PROBE_MAX_OUTPUT_TOKENS,
            "messages": [{"role": "user", "content": PROBE_PROMPT}],
            "tools": [{"name": name, "description": PROBE_TOOL["description"], "input_schema": PROBE_TOOL["parameters"]}],
            "tool_choice": {"type": "any"} if mode == "forced" else {"type": "tool", "name": name},
        }
    if api_type == "mlflow/v1/chat/completions":
        return {
            "model": model,
            "max_tokens": PROBE_MAX_OUTPUT_TOKENS,
            "messages": [{"role": "user", "content": PROBE_PROMPT}],
            "tools": [{"type": "function", "function": PROBE_TOOL}],
            "tool_choice": "required" if mode == "forced" else {"type": "function", "function": {"name": name}},
        }
    return {
        "model": model,
        "max_output_tokens": PROBE_MAX_OUTPUT_TOKENS,
        "input": PROBE_PROMPT,
        "tools": [{"type": "function", **PROBE_TOOL}],
        "tool_choice": "required" if mode == "forced" else {"type": "function", "name": name},
    }


def classify_probe(api_type: str, status: int, body: Any) -> ForcedToolChoiceSupport | None:
    """Classify one probe response; ``None`` when it failed for another reason."""
    if 400 <= status < 500:
        text = body if isinstance(body, str) else json.dumps(body)
        return "rejected" if "tool_choice" in text.casefold() else None
    if not 200 <= status < 300 or not isinstance(body, Mapping):
        return None
    name = PROBE_TOOL["name"]
    if api_type == "anthropic/v1/messages":
        called = any(
            isinstance(block, Mapping) and block.get("type") == "tool_use" and block.get("name") == name
            for block in body.get("content") or []
        )
    elif api_type == "mlflow/v1/chat/completions":
        called = any(
            isinstance(call, Mapping) and (call.get("function") or {}).get("name") == name
            for choice in body.get("choices") or []
            if isinstance(choice, Mapping)
            for call in (choice.get("message") or {}).get("tool_calls") or []
        )
    else:
        called = any(
            isinstance(item, Mapping) and item.get("type") == "function_call" and item.get("name") == name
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
        status, body = post(f"/ai-gateway/{api_type}", probe_request(api_type, name, mode))
        result = classify_probe(api_type, status, body)
        if result != "supported":
            return result
    return result


def probe_service(
    name: str, api_types: Sequence[str], post: Post, *, samples: int = 1
) -> dict[str, dict[str, Any]]:
    """Probe every probe-able API a model service lists."""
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


def _requester(host: str, token: str) -> tuple[Callable[[str], Any], Post]:
    headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json", "anthropic-version": "2023-06-01"}

    def get(path: str) -> Any:
        with urllib.request.urlopen(urllib.request.Request(f"{host}{path}", headers=headers), timeout=60) as response:
            return json.loads(response.read())

    def post(path: str, payload: Mapping[str, Any]) -> tuple[int, Any]:
        for attempt in range(4):
            request = urllib.request.Request(f"{host}{path}", data=json.dumps(payload).encode(), headers=headers, method="POST")
            try:
                with urllib.request.urlopen(request, timeout=180) as response:
                    return response.status, json.loads(response.read() or b"{}")
            except urllib.error.HTTPError as error:
                if error.code == 429 and attempt < 3:
                    time.sleep(5 * (attempt + 1))
                    continue
                return error.code, error.read().decode(errors="replace")[:2000]
            except (TimeoutError, urllib.error.URLError, json.JSONDecodeError):
                return 0, None
        return 0, None

    return get, post


def chat_model_services(get: Callable[[str], Any]) -> list[tuple[str, list[str]]]:
    """``system.ai`` model services listing at least one probe-able API, with those APIs."""
    services: list[tuple[str, list[str]]] = []
    token: str | None = None
    while True:
        query = f"?parent={MODEL_SERVICE_PARENT}&view=FULL" + (f"&page_token={token}" if token else "")
        page = get(MODEL_SERVICES_PATH + query)
        for service in page.get("model_services") or []:
            name = str(service.get("name") or "").removeprefix("model-services/")
            apis = [api for api in service.get("supported_api_types") or [] if api in PROBE_API_TYPES]
            if name and apis:
                services.append((name, apis))
        token = page.get("next_page_token")
        if not token:
            return sorted(services)


def run_probes(*, cloud: str, workers: int = 6, samples: int = 3, only: Sequence[str] = ()) -> dict[str, Any]:
    host, token = _workspace()
    get, post = _requester(host, token)
    services = [item for item in chat_model_services(get) if not only or item[0] in only]
    with ThreadPoolExecutor(max_workers=workers) as pool:
        results = list(pool.map(lambda item: (item[0], probe_service(item[0], item[1], post, samples=samples)), services))
    return {
        "schema_version": 1,
        "probed_at": datetime.now(UTC).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "cloud": cloud,
        "prompt": PROBE_PROMPT,
        "max_output_tokens": PROBE_MAX_OUTPUT_TOKENS,
        "samples": samples,
        "models": {name: apis for name, apis in sorted(results) if apis},
    }


def load_forced_tool_choice_probes(path: Path = FORCED_TOOL_CHOICE_PROBES_PATH) -> dict[str, Any]:
    """Committed probe results, or an empty result set when none were recorded."""
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {"models": {}}


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="dbx-model-catalog-probe-tool-choice",
        description="Probe forced tool choice on every Unity Gateway chat model service and API.",
    )
    parser.add_argument("--cloud", default="aws", help="Cloud of the probed workspace (recorded, not the host).")
    parser.add_argument("--output", default=str(FORCED_TOOL_CHOICE_PROBES_PATH), help="Results file to write.")
    parser.add_argument("--workers", type=int, default=6, help="Concurrent model services.")
    parser.add_argument("--samples", type=int, default=3, help="Repeats per probe; supported needs every sample to call the tool.")
    parser.add_argument("--only", action="append", default=[], help="Probe only this model service; repeatable.")
    options = parser.parse_args(argv)
    payload = run_probes(cloud=options.cloud, workers=options.workers, samples=options.samples, only=options.only)
    Path(options.output).write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    print(f"Probed {len(payload['models'])} model services into {options.output}.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())


__all__ = [
    "FORCED_TOOL_CHOICE_PROBES_PATH",
    "FORCED_TOOL_CHOICE_PROBES_URL",
    "ForcedToolChoiceSupport",
    "PROBE_API_TYPES",
    "classify_probe",
    "combine_probes",
    "load_forced_tool_choice_probes",
    "main",
    "probe_request",
    "probe_service",
    "sample_probe",
]
