from __future__ import annotations

import json
from importlib.resources import files
from datetime import date
from enum import StrEnum
from typing import Annotated, Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, confloat, conint, constr, create_model


MODEL_CATALOG_SCHEMA_VERSION = 23
ModelCatalogSchemaVersion = Literal[16, 18, 19, 20, 21, 22, 23]


class Type(StrEnum):
    """
    Normalized model type.
    """

    chat = 'chat'
    image = 'image'
    video = 'video'
    embedding = 'embedding'
    reranking = 'reranking'
    decision = 'decision'
    transcription = 'transcription'
    speech = 'speech'
    realtime = 'realtime'
    extraction = 'extraction'
    audio = 'audio'


class Status(StrEnum):
    """
    Current normalized lifecycle state.
    """

    active = 'active'
    preview = 'preview'
    alpha = 'alpha'
    beta = 'beta'
    legacy = 'legacy'
    deprecated = 'deprecated'
    retired = 'retired'


class Schedule(BaseModel):
    """
    Retirement dates for one serving offering.
    """

    model_config = ConfigDict(
        extra='forbid',
    )
    offering: str
    """
    Serving offering affected by this retirement schedule.
    """
    dates: list[date]
    """
    Retirement dates documented for the offering.
    """


class Retirement(BaseModel):
    """
    Databricks retirement and replacement information.
    """

    model_config = ConfigDict(
        extra='forbid',
    )
    schedules: list[Schedule]
    """
    Retirement schedules by serving offering.
    """
    replacement: constr(min_length=1) | None = None
    """
    Catalog key of the recommended replacement model when matched.
    """
    replacement_name: str | None = None
    """
    Documented replacement model name when no catalog key is matched.
    """


class Input(StrEnum):
    """
    Known model input and output modalities.
    """

    text = 'text'
    image = 'image'
    audio = 'audio'
    video = 'video'
    application_pdf = 'application/pdf'
    embedding = 'embedding'
    reranking = 'reranking'
    decision = 'decision'


class Output(StrEnum):
    """
    Known model input and output modalities.
    """

    text = 'text'
    image = 'image'
    audio = 'audio'
    video = 'video'
    application_pdf = 'application/pdf'
    embedding = 'embedding'
    reranking = 'reranking'
    decision = 'decision'


class Modalities(BaseModel):
    """
    Model input and output modalities.
    """

    model_config = ConfigDict(
        extra='forbid',
    )
    input: list[Input | constr(pattern=r'^(text|image|audio|video|application)\/[A-Za-z0-9.+-]+$')]
    """
    Modalities accepted by the model.
    """
    output: list[Output | constr(pattern=r'^(text|image|audio|video|application)\/[A-Za-z0-9.+-]+$')]
    """
    Modalities produced by the model.
    """


class Reasoning(BaseModel):
    """
    Reasoning support and controls when known.
    """

    model_config = ConfigDict(
        extra='forbid',
    )
    supported: Literal[False]
    """
    The model does not support explicit reasoning controls.
    """


class EffortEnum(StrEnum):
    """
    Normalized reasoning effort level.
    """

    none = 'none'
    minimal = 'minimal'
    low = 'low'
    medium = 'medium'
    high = 'high'
    xhigh = 'xhigh'
    max = 'max'
    default = 'default'


class DefaultEffort(StrEnum):
    """
    Default reasoning effort when no level is specified.
    """

    none = 'none'
    minimal = 'minimal'
    low = 'low'
    medium = 'medium'
    high = 'high'
    xhigh = 'xhigh'
    max = 'max'
    default = 'default'


class Budget(BaseModel):
    """
    Supported reasoning-token budget range.
    """

    model_config = ConfigDict(
        extra='forbid',
    )
    min: conint(ge=-9007199254740991, le=9007199254740991) | None = None
    """
    Minimum supported reasoning-token budget.
    """
    max: conint(ge=-9007199254740991, le=9007199254740991) | None = None
    """
    Maximum supported reasoning-token budget.
    """


class ForcedToolChoiceSupport(StrEnum):
    """
    How one API handles a request that forces a tool call.
    """

    supported = 'supported'
    rejected = 'rejected'
    ignored = 'ignored'


class ReasoningMode(StrEnum):
    """
    Documented way to control reasoning in a request.
    """

    adaptive = 'adaptive'
    budget = 'budget'
    effort = 'effort'


class Reasoning1(BaseModel):
    """
    Reasoning support and controls when known.
    """

    model_config = ConfigDict(
        extra='forbid',
    )
    supported: Literal[True]
    """
    The model supports explicit reasoning controls.
    """
    effort: list[EffortEnum] | None = None
    """
    Supported reasoning effort levels.
    """
    default_effort: DefaultEffort | None = None
    """
    Default reasoning effort when no level is specified.
    """
    toggle: bool | None = None
    """
    Whether reasoning can be explicitly enabled or disabled.
    """
    budget: Budget | None = None
    """
    Supported reasoning-token budget range.
    """
    description: str | None = None
    """
    Combined Databricks description of reasoning behavior.
    """
    mode: ReasoningMode | None = None
    """
    Documented reasoning control. adaptive: Anthropic thinking.type adaptive with output_config.effort
    (thinking.type enabled with budget_tokens is rejected or deprecated). budget: thinking.type enabled
    with budget_tokens. effort: an effort parameter such as reasoning_effort, reasoning.effort, or
    output_config.effort, with no thinking object. Absent when no documentation states it.
    """


class Capabilities(BaseModel):
    """
    Capabilities used to select the model for a workload.
    """

    model_config = ConfigDict(
        extra='forbid',
    )
    attachments: bool | None = None
    """
    Whether requests can include image, audio, video, or PDF attachments.
    """
    tools: bool | None = None
    """
    Whether the model supports tool or function calling.
    """
    forced_tool_choice: bool | None = None
    """
    Whether a request can force a tool call (tool_choice required, any, or a named tool). With
    forced_tool_choice_by_api, false when any probed API rejects or ignores it and true when every
    probed API supports it; otherwise from documentation that states it. Absent when unstated.
    """
    forced_tool_choice_by_api: dict[constr(min_length=1, pattern=r'^[a-z0-9_.-]+(/[a-z0-9_.-]+)+$'), ForcedToolChoiceSupport] | None = None
    """
    Forced tool choice per Unity Gateway API type (for example anthropic/v1/messages or
    mlflow/v1/chat/completions), from live probes. supported: the response calls the forced tool.
    rejected: the request fails with an error naming tool_choice. ignored: the request succeeds without
    the forced call. An API is absent when it was not probed or the probe failed for another reason.
    """
    structured_output: bool | None = None
    """
    Whether the model supports schema-constrained output.
    """
    temperature: bool | None = None
    """
    Whether the model supports temperature sampling.
    """
    interleaved_reasoning: bool | None = None
    """
    Whether reasoning content can be interleaved with the answer.
    """
    responses: bool
    """
    Whether Databricks documents OpenAI Responses API support.
    """
    apply_patch: bool
    """
    Whether Databricks documents support for the apply_patch tool.
    """
    web_search: bool
    """
    Whether Databricks documents native web search support.
    """
    reasoning: Reasoning | Reasoning1 | None = None
    """
    Reasoning support and controls when known.
    """


class Limits(BaseModel):
    """
    Documented token limits.
    """

    model_config = ConfigDict(
        extra='forbid',
    )
    context: conint(ge=0, le=9007199254740991) | None = None
    """
    Maximum context window in tokens.
    """
    input: conint(ge=0, le=9007199254740991) | None = None
    """
    Maximum input length in tokens.
    """
    output: conint(ge=0, le=9007199254740991) | None = None
    """
    Maximum generated output length in tokens.
    """


class RateLimits(BaseModel):
    """
    Published pay-per-token limits for one model.
    """

    model_config = ConfigDict(
        extra='forbid',
    )
    input_tokens_per_minute: conint(ge=0, le=9007199254740991) | None
    """
    Published input tokens per minute, or null when unpublished.
    """
    output_tokens_per_minute: conint(ge=0, le=9007199254740991) | None
    """
    Published output tokens per minute, or null when unpublished.
    """
    queries_per_hour: conint(ge=0, le=9007199254740991) | None
    """
    Published requests or queries per hour, or null when unpublished.
    """


class LatencyMeasurements(BaseModel):
    """
    Public benchmark measurements underlying one latency score.
    """

    model_config = ConfigDict(
        extra='forbid',
    )
    time_to_first_token_ms: confloat(ge=0.0)
    output_tokens_per_second: confloat(gt=0.0)
    successful_run_count: conint(gt=0, le=9007199254740991)
    completion_token_count: conint(gt=0, le=9007199254740991)
    measured_at: AwareDatetime


class Latency(BaseModel):
    """
    Normalized response-time score and public benchmark measurements.
    """

    model_config = ConfigDict(
        extra='forbid',
    )
    score: confloat(gt=0.0)
    measurements: LatencyMeasurements


class Status1(StrEnum):
    """
    Lifecycle state for this cloud-provider deployment.
    """

    active = 'active'
    preview = 'preview'
    alpha = 'alpha'
    beta = 'beta'
    legacy = 'legacy'
    deprecated = 'deprecated'
    retired = 'retired'


class ServingMode(StrEnum):
    """
    Databricks serving mode available for the model.
    """

    pay_per_token = 'pay_per_token'
    priority_pay_per_token = 'priority_pay_per_token'
    provisioned_throughput = 'provisioned_throughput'
    batch = 'batch'


class Availability(BaseModel):
    """
    Model availability on one Databricks cloud provider.
    """

    model_config = ConfigDict(
        extra='forbid',
    )
    status: Status1
    """
    Lifecycle state for this cloud-provider deployment.
    """
    serving_modes: list[ServingMode]
    """
    Serving modes documented or priced for this deployment.
    """
    details: str | None = None
    """
    Additional Databricks availability details.
    """
    service_name: str | None = None
    endpoint_name: str | None = None
    """
    Invocable serving endpoint name. Absent when Databricks documents the deployment as queryable
    only through Unity Gateway: send service_name as the Unity Gateway model instead.
    """
    requirements: list[str] | None = None


class Unit(StrEnum):
    """
    Quantity to which the rates apply.
    """

    per_million_tokens = 'per_million_tokens'
    per_hour = 'per_hour'
    per_hour_per_50_model_units = 'per_hour_per_50_model_units'


class Price(BaseModel):
    """
    Normalized Databricks price in one currency.
    """

    model_config = ConfigDict(
        extra='forbid',
    )
    unit: Unit
    """
    Quantity to which the rates apply.
    """
    rates: dict[constr(min_length=1), confloat(ge=0.0)]
    """
    Rates keyed by billing dimension.
    """


class AveragePrice(BaseModel):
    """
    Normalized Databricks price in one currency.
    """

    model_config = ConfigDict(
        extra='forbid',
    )
    unit: Unit
    """
    Quantity to which the rates apply.
    """
    rates: dict[constr(min_length=1), confloat(ge=0.0)]
    """
    Rates keyed by billing dimension.
    """


class SourceLink(BaseModel):
    """
    Openable attribution for published catalog data.
    """

    model_config = ConfigDict(
        extra='forbid',
    )
    label: constr(min_length=1)
    """
    Human-readable source name.
    """
    url: constr(min_length=1, pattern=r'^https?://')
    """
    Absolute HTTP URL for the source.
    """


class Kind(StrEnum):
    """
    Known Databricks documentation notice kinds.
    """

    note = 'note'
    important = 'important'
    warning = 'warning'
    tip = 'tip'
    caution = 'caution'
    info = 'info'


class Notice(BaseModel):
    """
    Important Databricks documentation notice.
    """

    model_config = ConfigDict(
        extra='forbid',
    )
    kind: Kind | constr(min_length=1)
    """
    Documentation notice kind.
    """
    title: str | None = None
    """
    Notice title when it adds information beyond the kind.
    """
    text: str
    """
    Deduplicated notice text.
    """
    sources: list[SourceLink]
    """
    Openable sources supporting the notice.
    """


class ReasoningEffort(StrEnum):
    """
    Reasoning effort used by the evaluated variant.
    """

    none = 'none'
    minimal = 'minimal'
    low = 'low'
    medium = 'medium'
    high = 'high'
    xhigh = 'xhigh'
    max = 'max'
    default = 'default'


class VariantReasoningMode(StrEnum):
    """
    Reasoning execution mode used by the evaluated variant.
    """

    auto = 'auto'
    thinking = 'thinking'


class Variant(BaseModel):
    """
    Evaluated model variant when it differs from the base model.
    """

    model_config = ConfigDict(
        extra='forbid',
    )
    reasoning: bool | None = None
    """
    Whether the evaluated variant used reasoning.
    """
    reasoning_effort: ReasoningEffort | None = None
    """
    Reasoning effort used by the evaluated variant.
    """
    reasoning_mode: VariantReasoningMode | None = None
    """
    Reasoning execution mode used by the evaluated variant.
    """
    harness: str | None = None
    """
    Agent or evaluation harness used for the result.
    """
    context: conint(le=9007199254740991, gt=0) | None = None
    """
    Context-window size used by the evaluated variant.
    """


class Rankings(BaseModel):
    """
    Competitive ranking based on human preference ratings.
    """

    model_config = ConfigDict(
        extra='forbid',
    )
    source_model: str | None = None
    domain: str
    """
    Leaderboard domain or configuration.
    """
    category: str
    """
    Leaderboard category within the domain.
    """
    rank: conint(le=9007199254740991, gt=0)
    """
    One-based leaderboard rank.
    """
    published_at: date | None = None
    """
    Leaderboard publication date.
    """
    variant: Variant | None = None
    """
    Evaluated model variant when it differs from the base model.
    """
    sources: list[SourceLink]
    """
    Openable leaderboard sources for this result.
    """
    metric: Literal['rating']
    """
    This ranking uses a preference rating.
    """
    rating: float
    """
    Central rating estimate.
    """
    lower: float
    """
    Lower confidence bound.
    """
    upper: float
    """
    Upper confidence bound.
    """
    variance: confloat(ge=0.0)
    """
    Estimated rating variance.
    """
    votes: conint(ge=0, le=9007199254740991)
    """
    Human preference votes used for the rating.
    """


class Variant1(BaseModel):
    """
    Evaluated model variant when it differs from the base model.
    """

    model_config = ConfigDict(
        extra='forbid',
    )
    reasoning: bool | None = None
    """
    Whether the evaluated variant used reasoning.
    """
    reasoning_effort: ReasoningEffort | None = None
    """
    Reasoning effort used by the evaluated variant.
    """
    reasoning_mode: VariantReasoningMode | None = None
    """
    Reasoning execution mode used by the evaluated variant.
    """
    harness: str | None = None
    """
    Agent or evaluation harness used for the result.
    """
    context: conint(le=9007199254740991, gt=0) | None = None
    """
    Context-window size used by the evaluated variant.
    """


class Rankings1(BaseModel):
    """
    Competitive ranking based on a scored evaluation.
    """

    model_config = ConfigDict(
        extra='forbid',
    )
    source_model: str | None = None
    domain: str
    """
    Leaderboard domain or configuration.
    """
    category: str
    """
    Leaderboard category within the domain.
    """
    rank: conint(le=9007199254740991, gt=0)
    """
    One-based leaderboard rank.
    """
    published_at: date | None = None
    """
    Leaderboard publication date.
    """
    variant: Variant1 | None = None
    """
    Evaluated model variant when it differs from the base model.
    """
    sources: list[SourceLink]
    """
    Openable leaderboard sources for this result.
    """
    metric: Literal['score']
    """
    This ranking uses an evaluation score.
    """
    score: float
    """
    Central score estimate.
    """
    lower: float
    """
    Lower confidence bound.
    """
    upper: float
    """
    Upper confidence bound.
    """
    observations: conint(ge=0, le=9007199254740991)
    """
    Observations used to estimate the score.
    """
    sessions: conint(ge=0, le=9007199254740991) | None
    """
    Evaluation sessions, or null when not reported.
    """


class Variant2(BaseModel):
    """
    Evaluated model variant when it differs from the base model.
    """

    model_config = ConfigDict(
        extra='forbid',
    )
    reasoning: bool | None = None
    """
    Whether the evaluated variant used reasoning.
    """
    reasoning_effort: ReasoningEffort | None = None
    """
    Reasoning effort used by the evaluated variant.
    """
    reasoning_mode: VariantReasoningMode | None = None
    """
    Reasoning execution mode used by the evaluated variant.
    """
    harness: str | None = None
    """
    Agent or evaluation harness used for the result.
    """
    context: conint(le=9007199254740991, gt=0) | None = None
    """
    Context-window size used by the evaluated variant.
    """


class Benchmark(BaseModel):
    """
    Task-suite benchmark result.
    """

    model_config = ConfigDict(
        extra='forbid',
    )
    source_model: str | None = None
    name: str
    """
    Benchmark category or task-suite name.
    """
    rank: conint(le=9007199254740991, gt=0)
    """
    One-based benchmark rank.
    """
    score: float
    """
    Benchmark score.
    """
    task_count: conint(le=9007199254740991, gt=0)
    """
    Tasks represented by the benchmark score.
    """
    published_at: date | None = None
    """
    Benchmark publication date.
    """
    variant: Variant2 | None = None
    """
    Evaluated model variant when it differs from the base model.
    """
    sources: list[SourceLink]
    """
    Openable benchmark sources for this result.
    """


_TIER_RULES = json.loads(files(__package__).joinpath("schema", "selection-rules.json").read_text())


class Tier(StrEnum):
    """Selection objective over the currently eligible Databricks models."""

    frontier = 'frontier'
    advanced = 'advanced'
    fast = 'fast'
    economy = 'economy'

    @classmethod
    def __get_pydantic_json_schema__(cls, core_schema, handler):
        schema = handler(core_schema)
        definitions = _TIER_RULES['definitions']
        if set(cls) != {item['id'] for item in definitions}:
            raise ValueError('Tier and the selection policy definitions must match')
        schema['description'] = (
            'Choose a model tier by task objective. Tiers overlap and are recomputed from available Databricks models. '
            'Reasoning effort is a separate supported model setting. '
            + ' '.join(
                f"{item['id']}: {item['description']} Use cases: {'; '.join(item['use_cases'])}."
                for item in definitions
            )
        )
        schema['x-enumDescriptions'] = {item['id']: item['description'] for item in definitions}
        return schema


class ModelEvidence(BaseModel):
    """Source-qualified observation, including unusable evidence and its reason."""

    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)
    id: str
    source: str
    dataset: str
    name: str
    source_model: str
    score: float | None = None
    rank: int | None = Field(default=None, gt=0)
    unit: str | None = None
    direction: Literal['higher', 'lower'] = 'higher'
    variant: Variant | None = None
    published_at: date | None = None
    fetched_at: AwareDatetime
    period_start: date | None = None
    period_end: date | None = None
    sources: list[SourceLink]
    usable: bool = True
    issue: str | None = None
    metadata: dict[str, str | int | float | bool | None] | None = Field(
        default=None, description="On usable intelligence evidence, capability_level is the strongest measured public floor (0 below all floors); capability_revision identifies the scale. Missing means unknown.",
    )


class TierMembership(BaseModel):
    """Model tier membership with a reproducible reason and supporting evidence."""

    model_config = ConfigDict(extra='forbid')
    tier: Tier
    reason: str
    evidence: list[str]
    basis: Literal['measured', 'stale', 'fallback'] | None = Field(
        default=None, description='Evidence basis; omitted by older feeds means measured.',
    )
    reference_cost_usd: float | None = Field(default=None, ge=0)


class TierDefinition(BaseModel):
    """Model tier purpose, task patterns, computation rule and missing-evidence fallback."""

    model_config = ConfigDict(extra='forbid')
    id: Tier
    description: str = Field(description='Task-oriented guidance for choosing this model tier; reasoning effort remains separate.')
    use_cases: list[constr(min_length=1, pattern=r'\S')] = Field(
        default=[],
        description=(
            'Representative task patterns describing scope, ambiguity and verification needs, '
            'rather than broad domain labels. Guidance is non-exhaustive and does not change '
            'measured membership or establish model capability. Empty when absent in older feeds.'
        ),
    )
    kind: Literal['objective', 'workload']
    rule: str
    fallback_rule: str | None = None


class TierThreshold(BaseModel):
    model_config = ConfigDict(extra='forbid')
    tier: Tier
    dataset: str
    published_at: date | None = None
    sample_count: int = Field(ge=1)
    cohort: list[str] = Field(default_factory=list)
    comparison_cohorts: dict[str, list[str]] | None = None
    values: dict[str, float] = Field(description="Numeric cutoffs. Only ordered intelligence floors carry capability_level. Scoped cutoffs determine filter membership, not public strength.")


class EvidenceSourceStatus(BaseModel):
    model_config = ConfigDict(extra='forbid')
    source: str
    status: Literal['current', 'disabled', 'unavailable']
    url: str
    fetched_at: AwareDatetime | None = None
    detail: str | None = None
    citation: str | None = None
    license: str | None = None
    metadata: dict[str, object] | None = None


class SelectionMetadata(BaseModel):
    model_config = ConfigDict(extra='forbid')
    policy_version: Literal[2] = 2
    price_aggregation: Literal['arithmetic_mean'] = 'arithmetic_mean'
    cost_comparison_relative_tolerance: Literal[1e-12] = 1e-12
    reference_input_tokens: Literal[3000] = 3000
    reference_output_tokens: Literal[1000] = 1000
    maximum_speed_age_days: Literal[90] = 90
    definitions: list[TierDefinition] = Field(default_factory=list)
    thresholds: list[TierThreshold] = Field(default_factory=list)
    sources: list[EvidenceSourceStatus] = Field(default_factory=list)
    scope: Literal['global', 'available'] | None = None
    candidate_ids: list[str] | None = None
    evaluated_at: AwareDatetime | None = None


class CatalogModel(BaseModel):
    """
    Published statistics for one Databricks model.
    """

    model_config = ConfigDict(
        extra='forbid',
    )
    name: str
    """
    Canonical model name from Databricks documentation.
    """
    description: str
    """
    Consolidated description of the model and intended use.
    """
    aliases: list[str]
    """
    Alternative names and identifiers; excludes the catalog key.
    """
    type: Type
    """
    Normalized model type.
    """
    family: str | None = None
    """
    Model family used to group related versions.
    """
    publisher: str | None = None
    """
    Organization that develops or publishes the model.
    """
    license: str | None = None
    """
    Model license or upstream license classification.
    """
    open_weights: bool | None = None
    """
    Whether model weights are publicly available.
    """
    status: Status
    """
    Current normalized lifecycle state.
    """
    release_date: date | None = None
    """
    Model release date.
    """
    last_updated: date | None = None
    """
    Latest known model revision or metadata date.
    """
    knowledge_cutoff: date | None = None
    """
    Latest date covered by the model's stated training knowledge.
    """
    retirement: Retirement | None = None
    """
    Databricks retirement and replacement information.
    """
    modalities: Modalities
    """
    Model input and output modalities.
    """
    capabilities: Capabilities
    """
    Capabilities used to select the model for a workload.
    """
    limits: Limits | None = None
    """
    Documented token limits.
    """
    rate_limits: RateLimits | None = None
    """
    Published Databricks pay-per-token rate limits.
    """
    latency: Latency | None = None
    """
    Public benchmark latency metadata when matched.
    """
    tasks: list[str]
    """
    High-level tasks documented for the model.
    """
    use_cases: list[str]
    """
    Example use cases documented for the model.
    """
    availability: dict[Literal['aws', 'azure', 'gcp'], Availability]
    """
    Availability keyed by Databricks cloud provider.
    """
    price: dict[Literal['aws', 'azure', 'gcp'], dict[Literal['DBU', 'USD'], Price]]
    """
    Average Databricks DBU and USD prices for each cloud provider.
    """
    average_price: dict[Literal['DBU', 'USD'], AveragePrice]
    """
    Average Databricks DBU and USD price across cloud providers and matched pricing variants.
    """
    sources: dict[constr(min_length=1), list[SourceLink]]
    """
    Openable sources keyed by the catalog field they support.
    """
    notices: list[Notice]
    """
    Deduplicated Databricks documentation notices.
    """
    rankings: list[Rankings | Rankings1]
    """
    Competitive leaderboard rankings matched to the model.
    """
    benchmarks: list[Benchmark]
    """
    Task-suite benchmark results matched to the model.
    """
    evidence: list[ModelEvidence] | None = None
    tiers: list[TierMembership] | None = Field(default=None, description='Overlapping model tiers: Frontier, Advanced, Fast and Economy. Memberships include reasons and measured, stale or fallback evidence.')


class ModelCatalog(BaseModel):
    """
    Published Databricks model catalog with identity, capabilities, availability, pricing, lifecycle, rankings, and benchmarks.
    """

    model_config = ConfigDict(
        extra='forbid',
    )
    schema_version: ModelCatalogSchemaVersion
    """
    Version of the published catalog contract.
    """
    updated_at: AwareDatetime
    """
    Latest source-fetch timestamp represented by the catalog.
    """
    models: dict[constr(min_length=1), CatalogModel]
    """
    Models keyed by Databricks serving endpoint or model service identifier.
    """
    selection: SelectionMetadata | None = None


class CatalogModelRecord(CatalogModel):
    id: Annotated[str, Field(min_length=1)]


# Derive the compact wire projection from the owning model fields.
SELECTION_MODEL_FIELDS = (
    'name', 'description', 'aliases', 'type', 'family', 'publisher', 'status',
    'release_date', 'last_updated', 'tasks', 'use_cases', 'modalities',
    'capabilities', 'limits', 'availability', 'price', 'sources', 'evidence', 'tiers',
)
SelectionModel = create_model(
    'SelectionModel',
    __config__=ConfigDict(extra='forbid'),
    **{name: (CatalogModel.model_fields[name].annotation, CatalogModel.model_fields[name])
       for name in SELECTION_MODEL_FIELDS},
    public_id=(str | None, None),
    accessible=(bool | None, None),
)


class SelectionFeed(BaseModel):
    model_config = ConfigDict(extra='forbid')
    schema_version: ModelCatalogSchemaVersion
    updated_at: AwareDatetime
    selection: SelectionMetadata | None = None
    models: dict[str, SelectionModel]


__all__ = [
    "CatalogModel",
    "CatalogModelRecord",
    "MODEL_CATALOG_SCHEMA_VERSION",
    "ModelCatalog",
    "ModelCatalogSchemaVersion",
    "SourceLink",
    "Status",
    "Type",
]
