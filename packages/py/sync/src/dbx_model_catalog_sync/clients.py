from __future__ import annotations

import csv
import json
import os
import re
import tempfile
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Generic, TypeVar
from urllib.parse import quote, urlsplit
from urllib.request import Request, urlopen

from diskcache import Cache, JSONDisk, Lock
from pydantic import BaseModel, TypeAdapter

from .databricks_docs import (
    parse_databricks_capabilities,
    parse_databricks_output_token_limits,
    parse_databricks_rate_limits,
    parse_databricks_reasoning_models,
    parse_databricks_retired_models,
    parse_databricks_supported_models_page,
    parse_model_latency_benchmark,
    parse_thinking_rejects_forced_tool_choice,
)
from .databricks_pricing import parse_databricks_pricing_catalog
from .models import (
    DatabricksCatalogData,
    DatabricksCloudProviderData,
    LMArenaCatalogData,
    LMArenaConfiguration,
    LMArenaRow,
    LiveBenchCatalogData,
    LiveBenchRow,
    ModelParamsData,
    ModelsDevData,
)
from .source_urls import (
    ANTHROPIC_EXTENDED_THINKING_URL,
    DATABRICKS_CLOUD_PROVIDER_DOCS_URLS,
    DATABRICKS_PRICING_CARDS_URL,
    DATABRICKS_PRICING_PAGE_DATA_URLS,
    DATABRICKS_RATE_LIMITS_URL,
    DATABRICKS_REASONING_URL,
    DATABRICKS_RESPONSES_URL,
    DATABRICKS_RETIRED_MODELS_URL,
    DATABRICKS_WEB_SEARCH_URL,
    LIVEBENCH_BRANCH,
    LIVEBENCH_DATASET,
    LIVEBENCH_REPOSITORY,
    LM_ARENA_DATASET,
    MODELS_DEV_URL,
    MODEL_LATENCY_BENCHMARK_URL,
    MODEL_PARAMS_URL,
)

T = TypeVar("T")
Fetcher = Callable[[str, Mapping[str, str]], bytes]
_CACHE_MISS = object()
# Releases the cross-process load lock left behind by a process that died mid-fetch.
_CACHE_LOCK_SECONDS = 300


@dataclass(frozen=True)
class SyncClientOptions:
    cache_directory: Path = Path(tempfile.gettempdir()) / "dbx-model-catalog"
    cache_enabled: bool = True
    cache_name: str | None = None
    cache_ttl: float = 3600


def sync_client_cache_path(client_name: str, directory: str | Path | None = None) -> Path:
    value = re.sub(r"(?<!^)(?=[A-Z])", "-", client_name.removesuffix("SyncClient"))
    name = re.sub(r"[^a-zA-Z0-9]+", "-", value).strip("-").lower() or "sync"
    return Path(directory or SyncClientOptions.cache_directory) / name


class SyncClient(Generic[T]):
    model: type[BaseModel] | TypeAdapter[Any]

    def __init__(self, options: SyncClientOptions | None = None) -> None:
        self.options = options or SyncClientOptions()

    def read(self) -> T:
        raise NotImplementedError

    def parse(self, value: object) -> T:
        validator = self.model
        if isinstance(validator, TypeAdapter):
            return validator.validate_python(value)
        return validator.model_validate(value)  # type: ignore[return-value]

    def cache_get_or_set(self, key: str, loader: Callable[[], T]) -> T:
        """Return the cached value for ``key``, letting one caller at a time load it."""
        if not self.options.cache_enabled:
            return loader()
        with (
            self._cache() as cache,
            Lock(cache, f"lock:{key}", expire=_CACHE_LOCK_SECONDS),
        ):
            value = cache.get(key, default=_CACHE_MISS)
            if value is _CACHE_MISS:
                value = loader()
                cache.set(key, value, expire=self.options.cache_ttl)
            return value  # type: ignore[return-value]

    def clear_cache(self) -> None:
        if not self.options.cache_enabled:
            return
        with self._cache() as cache:
            cache.clear(retry=True)

    def _cache(self) -> Cache:
        directory = sync_client_cache_path(
            self.options.cache_name or type(self).__name__, self.options.cache_directory
        )
        # Source responses are JSON, so reading a shared temp directory never unpickles.
        return Cache(directory, disk=JSONDisk)


class FetchSyncClient(SyncClient[T]):
    """A source read over HTTP through a replaceable fetcher."""

    def __init__(self, fetcher: Fetcher | None = None, options: SyncClientOptions | None = None) -> None:
        super().__init__(options)
        self.fetcher = fetcher or fetch_url


class JsonSyncClient(FetchSyncClient[T]):
    url: str

    def read(self) -> T:
        value = self.cache_get_or_set(
            self.url,
            lambda: json.loads(self.fetcher(self.url, {"accept": "application/json"})),
        )
        return self.parse(value)


class ModelsDevSyncClient(JsonSyncClient[ModelsDevData]):
    model = TypeAdapter(ModelsDevData)
    url = MODELS_DEV_URL


class ModelParamsSyncClient(JsonSyncClient[ModelParamsData]):
    model = ModelParamsData
    url = MODEL_PARAMS_URL


class LMArenaSyncClient(SyncClient[LMArenaCatalogData]):
    model = LMArenaCatalogData

    def read(self) -> LMArenaCatalogData:
        import pyarrow.parquet as parquet
        from huggingface_hub import HfApi, hf_hub_download

        token = _hf_token()
        files = [
            path
            for path in HfApi(token=token).list_repo_files(
                LM_ARENA_DATASET, repo_type="dataset"
            )
            if path.endswith(".parquet") and Path(path).name.startswith("latest-")
        ]
        configurations: dict[str, LMArenaConfiguration] = {}
        metadata: list[dict[str, Any]] = []
        for path in files:
            configuration = path.split("/")[0] if "/" in path else Path(path).stem
            local = hf_hub_download(
                repo_id=LM_ARENA_DATASET,
                filename=path,
                repo_type="dataset",
                token=token,
            )
            schema = parquet.read_schema(local)
            columns = [name for name in LMArenaRow.model_fields if name in schema.names]
            table = parquet.read_table(local, columns=columns)
            rows = [
                LMArenaRow.model_validate(
                    {
                        **row,
                        "sourceUrl": (
                            f"https://huggingface.co/datasets/{LM_ARENA_DATASET}/blob/main/"
                            f"{quote(path, safe='/')}?sql_row={row_index}"
                        ),
                    }
                )
                for row_index, row in enumerate(table.to_pylist())
                if row.get("rank") not in (None, "")
            ]
            configurations.setdefault(
                configuration, LMArenaConfiguration(rows=[])
            ).rows.extend(rows)
            metadata.append({"configuration": configuration, "path": path})
        return LMArenaCatalogData(
            dataset=LM_ARENA_DATASET,
            split="latest",
            metadata=metadata,
            configurations=configurations,
        )


class LiveBenchSyncClient(FetchSyncClient[LiveBenchCatalogData]):
    model = LiveBenchCatalogData

    def read(self) -> LiveBenchCatalogData:
        base = f"https://raw.githubusercontent.com/{LIVEBENCH_REPOSITORY}/{LIVEBENCH_BRANCH}/public"
        metadata_url = f"https://api.github.com/repos/{LIVEBENCH_REPOSITORY}/contents/public?ref={LIVEBENCH_BRANCH}"
        metadata = self.cache_get_or_set(
            metadata_url,
            lambda: json.loads(
                self.fetcher(
                    metadata_url,
                    github_request_headers(
                        metadata_url, {"accept": "application/vnd.github+json"}
                    ),
                )
            ),
        )
        releases: dict[str, dict[str, str]] = {}
        for file in metadata:
            match = re.fullmatch(r"(table|categories)_(\d{4}[-_]\d{2}[-_]\d{2})\.(csv|json)", file["name"])
            if match:
                releases.setdefault(match[2].replace("_", "-"), {})[match[1]] = file["name"]
        complete = sorted(date for date, files in releases.items() if {"table", "categories"} <= files.keys())
        if not complete:
            raise ValueError("LiveBench repository contained no complete leaderboard release")
        release = complete[-1]
        files = releases[release]
        categories = json.loads(self.fetcher(f"{base}/{files['categories']}", {"accept": "application/json"}))
        table = self.fetcher(f"{base}/{files['table']}", {"accept": "text/csv"}).decode()
        rows = []
        table_url = (
            f"https://github.com/{LIVEBENCH_REPOSITORY}/blob/"
            f"{LIVEBENCH_BRANCH}/public/{files['table']}"
        )
        for line_number, record in enumerate(
            csv.DictReader(table.splitlines()), start=2
        ):
            model = (record.pop("model", None) or "").strip()
            if not model:
                raise ValueError("LiveBench leaderboard row is missing its model")
            scores = {name: None if not value.strip() else float(value) for name, value in record.items()}
            rows.append(
                LiveBenchRow(
                    model=model,
                    sourceUrl=f"{table_url}#L{line_number}",
                    scores=scores,
                )
            )
        return self.parse(
            {
                "dataset": LIVEBENCH_DATASET,
                "release": release,
                "sourceUrl": table_url,
                "metadata": metadata,
                "categories": categories,
                "rows": rows,
            }
        )


class DatabricksSyncClient(FetchSyncClient[DatabricksCatalogData]):
    model = DatabricksCatalogData

    def read(self) -> DatabricksCatalogData:
        providers: dict[str, DatabricksCloudProviderData] = {}
        for cloud, url in DATABRICKS_CLOUD_PROVIDER_DOCS_URLS.items():
            html = self.fetcher(url, {"accept": "text/html"}).decode()
            page = parse_databricks_supported_models_page(html, url)
            if not page.models:
                raise ValueError(f"No supported models discovered in {url}")
            providers[cloud] = DatabricksCloudProviderData(
                cloudProvider=cloud,
                supportedModels=page,
                scoreFoundationModels={},
                webSearch={},
                retiredModelsPolicy={},
            )
        page_data = {
            source_url: json.loads(
                self.fetcher(url, {"accept": "application/json"})
            )
            for source_url, url in DATABRICKS_PRICING_PAGE_DATA_URLS.items()
        }
        cards = json.loads(
            self.fetcher(DATABRICKS_PRICING_CARDS_URL, {"accept": "application/json"})
        )
        responses_html = self.fetcher(
            DATABRICKS_RESPONSES_URL, {"accept": "text/html"}
        ).decode()
        web_search_html = self.fetcher(
            DATABRICKS_WEB_SEARCH_URL, {"accept": "text/html"}
        ).decode()
        rate_limits_html = self.fetcher(
            DATABRICKS_RATE_LIMITS_URL, {"accept": "text/html"}
        ).decode()
        retired_models_html = self.fetcher(
            DATABRICKS_RETIRED_MODELS_URL, {"accept": "text/html"}
        ).decode()
        latency_payload = json.loads(
            self.fetcher(MODEL_LATENCY_BENCHMARK_URL, {"accept": "application/json"})
        )
        reasoning_html = self.fetcher(
            DATABRICKS_REASONING_URL, {"accept": "text/html"}
        ).decode()
        try:
            extended_thinking = self.fetcher(
                ANTHROPIC_EXTENDED_THINKING_URL, {"accept": "text/markdown"}
            ).decode()
        except Exception:
            # Optional provider documentation: without it, no thinking tool-choice rule applies.
            extended_thinking = ""
        return DatabricksCatalogData(
            pricing=parse_databricks_pricing_catalog(page_data, cards),
            cloudProviders=providers,
            capabilities=parse_databricks_capabilities(
                responses_html, web_search_html
            ),
            rateLimits=parse_databricks_rate_limits(rate_limits_html),
            outputTokenLimits=parse_databricks_output_token_limits(rate_limits_html),
            retiredModels=parse_databricks_retired_models(retired_models_html),
            latency=parse_model_latency_benchmark(latency_payload),
            reasoningModels=parse_databricks_reasoning_models(reasoning_html),
            thinkingRejectsForcedToolChoice=(
                {"Anthropic": True}
                if parse_thinking_rejects_forced_tool_choice(extended_thinking)
                else {}
            ),
        )


def fetch_url(url: str, headers: Mapping[str, str]) -> bytes:
    request = Request(url, headers={**headers, "user-agent": "dbx-model-catalog"})
    with urlopen(request) as response:
        return response.read()


def github_request_headers(url: str, headers: Mapping[str, str]) -> dict[str, str]:
    """Add optional GITHUB_TOKEN/GH_TOKEN bearer auth to GitHub API requests only."""
    token = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN")
    if token and urlsplit(url).hostname == "api.github.com":
        return {**headers, "authorization": f"Bearer {token}"}
    return dict(headers)


def _hf_token(start: str | Path | None = None) -> str | None:
    configured = os.environ.get("HF_TOKEN")
    if configured:
        return configured
    directory = Path(start or Path.cwd()).resolve()
    if directory.is_file():
        directory = directory.parent
    for candidate in (directory, *directory.parents):
        env_file = candidate / ".env"
        if not env_file.is_file():
            continue
        for line in env_file.read_text(encoding="utf-8").splitlines():
            key, separator, value = line.removeprefix("export ").partition("=")
            if separator and key.strip() == "HF_TOKEN":
                token = value.strip()
                if len(token) >= 2 and token[0] == token[-1] and token[0] in "\"'":
                    token = token[1:-1]
                return token or None
        return None
    return None
