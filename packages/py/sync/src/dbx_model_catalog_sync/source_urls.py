"""Public source locations read by the sync and cited by the catalog."""

from __future__ import annotations

MODELS_DEV_URL = "https://models.dev/api.json"
MODEL_PARAMS_URL = "https://modelparams.dev/api/v1/models.json"
LIVEBENCH_REPOSITORY = "LiveBench/livebench.github.io"
LIVEBENCH_DATASET = LIVEBENCH_REPOSITORY
LIVEBENCH_BRANCH = "main"
LM_ARENA_DATASET = "lmarena-ai/leaderboard-dataset"
DATABRICKS_CLOUD_PROVIDERS = ("aws", "azure", "gcp")
DATABRICKS_CLOUD_PROVIDER_DOCS_URLS = {
    "aws": "https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models",
    "azure": "https://learn.microsoft.com/azure/databricks/machine-learning/foundation-model-apis/supported-models",
    "gcp": "https://docs.databricks.com/gcp/en/machine-learning/foundation-model-apis/supported-models",
}
DATABRICKS_PRICING_PAGE_DATA_URLS = {
    "https://www.databricks.com/product/pricing/foundation-model-serving": "https://www.databricks.com/en-pricing-assets/page-data/product/pricing/foundation-model-serving/page-data.json",
    "https://www.databricks.com/product/pricing/proprietary-foundation-model-serving": "https://www.databricks.com/en-pricing-assets/page-data/product/pricing/proprietary-foundation-model-serving/page-data.json",
}
DATABRICKS_PRICING_CARDS_URL = (
    "https://www.databricks.com/en-pricing-assets/data/pricing/cards.json"
)
DATABRICKS_RESPONSES_URL = (
    "https://docs.databricks.com/aws/en/machine-learning/model-serving/query-openai-responses"
)
DATABRICKS_WEB_SEARCH_URL = (
    "https://docs.databricks.com/aws/en/machine-learning/model-serving/web-search"
)
DATABRICKS_REASONING_URL = (
    "https://docs.databricks.com/aws/en/machine-learning/model-serving/query-reason-models"
)
ANTHROPIC_EXTENDED_THINKING_URL = (
    "https://platform.claude.com/docs/en/build-with-claude/extended-thinking.md"
)
DATABRICKS_RATE_LIMITS_URL = (
    "https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/limits"
)
DATABRICKS_RETIRED_MODELS_URL = (
    "https://docs.databricks.com/aws/en/machine-learning/retired-models-policy"
)
MODEL_LATENCY_BENCHMARK_URL = (
    "https://raw.githubusercontent.com/vicaroai/tokens-per-second/main/benchmarks/results/latest.json"
)
