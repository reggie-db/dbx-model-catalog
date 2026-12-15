import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  Label,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@databricks/appkit-ui/react";
import { BrandLogo, BrandProvider } from "@dbx-tools/ui/branding/react";
import { JsonBlock } from "@dbx-tools/ui/react";
import { DataTable, dataTableBrowserStorage, readDataTableState, writeDataTableState, type DataTableHeaderFilter } from "@dbx-tools/ui/table/react";
import {
  getUrlHashParamsFromHashString,
  setHashParamsInUrl,
  type SetHashParamOpts,
} from "@metapages/hash-query";
import AlibabaCloud from "@lobehub/icons/es/AlibabaCloud";
import Anthropic from "@lobehub/icons/es/Anthropic";
import BAAI from "@lobehub/icons/es/BAAI";
import DeepSeek from "@lobehub/icons/es/DeepSeek";
import Google from "@lobehub/icons/es/Google";
import Meta from "@lobehub/icons/es/Meta";
import Moonshot from "@lobehub/icons/es/Moonshot";
import OpenAI from "@lobehub/icons/es/OpenAI";
import TypeSafeAI from "@lobehub/icons/es/TypeSafeAI";
import XAI from "@lobehub/icons/es/XAI";
import Zhipu from "@lobehub/icons/es/Zhipu";
import Aws from "@lobehub/icons/es/Aws";
import Azure from "@lobehub/icons/es/Azure";
import GoogleCloud from "@lobehub/icons/es/GoogleCloud";
import {
  type ColumnDef,
  type ColumnFiltersState,
  type FilterFn,
  type OnChangeFn,
  type SortingFn,
  type SortingState,
  functionalUpdate,
} from "@tanstack/react-table";
import {
  AudioLines,
  Brain,
  Braces,
  Database,
  Download,
  FileText,
  Github,
  Globe2,
  Image as ImageIcon,
  MessageCircle,
  Paperclip,
  Search,
  Table2,
  Type as TextIcon,
  Video,
  Wrench,
} from "lucide-react";
import { type ComponentType, type ReactNode, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import {
  PUBLISHED_CATALOG_URL,
  CatalogIdentityIndex,
  type CatalogModel,
  type CatalogModelRecord,
  type ModelCatalog as CatalogPayload,
  type ModelCatalogClient,
  type ModelEvidence,
  type SelectionMetadata,
  type SourceLink,
  createModelCatalogClient,
} from "@dbx-tools/dbx-model-catalog/browser";
import {
  evaluationVariantLabels,
  evaluationVariantContext,
  reasoningBudgetLabel,
  reasoningControlLabels,
  type EvaluationVariant,
} from "./evaluation.js";
import { columnLabel, defaultColumnVisibility } from "./columns.js";
import { availabilitySummary } from "./availability.js";
import { tierChipLabels, tierLabel } from "./tiers.js";
import { downloadExplorerCatalog } from "./transport.js";
import {
  decodeCatalogViewState,
  encodeCatalogViewState,
  type CatalogViewState,
} from "./view-state.js";

declare const __DBX_MODEL_CATALOG_WEB_SOURCE__: "auto" | "github";

function subscribeToHash(onChange: () => void): () => void {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

function currentHash(): string {
  return window.location.hash;
}

function emptyHash(): string {
  return "";
}

function updateCatalogViewHash(
  state: CatalogViewState,
  existingParams: Readonly<Record<string, string>>,
  options?: SetHashParamOpts,
): void {
  const url = setHashParamsInUrl(
    window.location.href,
    encodeCatalogViewState(state, existingParams),
  );
  if (url.hash === window.location.hash) return;
  if (options?.modifyHistory) {
    window.location.hash = url.hash;
    return;
  }
  window.history.replaceState(null, document.title, `${url.pathname}${url.search}${url.hash}`);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

type Cloud = "aws" | "azure" | "gcp";
type Ranking = CatalogModel["rankings"][number];
type Benchmark = CatalogModel["benchmarks"][number];
type CatalogIcon = ComponentType<{
  "aria-hidden"?: boolean;
  className?: string;
  size?: number | string;
}>;

interface CatalogRow extends CatalogModelRecord {
  searchRank: number;
}

interface EnumOption {
  label: string;
  value: string;
}

const capabilityLabels = {
  apply_patch: "Apply patch",
  attachments: "Attachments",
  responses: "Responses API",
  structured_output: "Structured output",
  tools: "Tools",
  web_search: "Web search",
} as const;
type CapabilityName = keyof typeof capabilityLabels;

const capabilityIcons: Record<string, CatalogIcon> = {
  "Apply patch": Wrench,
  Attachments: Paperclip,
  Reasoning: Brain,
  "Responses API": Braces,
  "Structured output": Braces,
  Tools: Wrench,
  "Web search": Globe2,
};

const modalityMeta: Record<string, { Icon: CatalogIcon; label: string }> = {
  "application/pdf": { Icon: FileText, label: "PDF" },
  audio: { Icon: AudioLines, label: "Audio" },
  image: { Icon: ImageIcon, label: "Image" },
  text: { Icon: TextIcon, label: "Text" },
  video: { Icon: Video, label: "Video" },
};

const typeMeta: Record<string, { Icon: CatalogIcon; label: string }> = {
  chat: { Icon: MessageCircle, label: "Chat" },
  embedding: { Icon: Database, label: "Embedding" },
  image: { Icon: ImageIcon, label: "Image" },
};

const cloudMeta: Record<Cloud, { Icon: CatalogIcon; label: string }> = {
  aws: { Icon: Aws.Color, label: "AWS" },
  azure: { Icon: Azure.Color, label: "Azure" },
  gcp: { Icon: GoogleCloud.Color, label: "GCP" },
};

const searchDebounceMs = 350;
const tablePreferencesKey = "dbx-model-catalog.table-preferences.v1";

const textFilter: FilterFn<CatalogRow> = (row, columnId, value) =>
  String(row.getValue(columnId) ?? "").toLocaleLowerCase().includes(String(value).trim().toLocaleLowerCase());

const minimumFilter: FilterFn<CatalogRow> = (row, columnId, value) => {
  const minimum = Number(value);
  const actual = row.getValue<number | undefined>(columnId);
  return !Number.isFinite(minimum) || (typeof actual === "number" && actual >= minimum);
};

const maximumFilter: FilterFn<CatalogRow> = (row, columnId, value) => {
  const maximum = Number(value);
  const actual = row.getValue<number | undefined>(columnId);
  return !Number.isFinite(maximum) || (typeof actual === "number" && actual <= maximum);
};

const enumFilter: FilterFn<CatalogRow> = (row, columnId, value) => {
  const selected = Array.isArray(value) ? value.map(String) : [];
  if (!selected.length) return true;
  const actual = row.getValue<unknown>(columnId);
  const values = Array.isArray(actual) ? actual.map(String) : [String(actual ?? "")];
  return selected.some(candidate => values.includes(candidate));
};

const numericSorting: SortingFn<CatalogRow> = (left, right, columnId) => {
  const leftValue = left.getValue<number | null | undefined>(columnId);
  const rightValue = right.getValue<number | null | undefined>(columnId);
  if (typeof leftValue !== "number") return typeof rightValue === "number" ? 1 : 0;
  if (typeof rightValue !== "number") return -1;
  return leftValue - rightValue;
};

const minimumFilterColumns = new Set(["context", "inputLimit", "outputLimit"]);
const maximumFilterColumns = new Set(["benchmarks", "categoryRank", "overallRank"]);

const publisherIcons: Record<string, CatalogIcon> = {
  "Alibaba Cloud": AlibabaCloud,
  Anthropic,
  BAAI,
  DeepSeek,
  Google,
  Meta,
  "Moonshot AI": Moonshot,
  OpenAI,
  "TypeSafe AI": TypeSafeAI,
  xAI: XAI,
  "Zhipu AI": Zhipu,
};

function activeCapabilities(model: CatalogModel) {
  return (Object.keys(capabilityLabels) as CapabilityName[])
    .filter(name => model.capabilities?.[name] === true)
    .map(name => capabilityLabels[name]);
}

function activeClouds(model: CatalogModel) {
  return (Object.entries(model.availability ?? {}) as Array<[Cloud, { status: string }]>)
    .filter(([, availability]) => availability?.status !== "retired")
    .map(([cloud]) => cloud);
}

function servingModes(model: CatalogModel) {
  return [...new Set(Object.values(model.availability).flatMap(availability => availability.serving_modes))];
}

function modelReasoningLabels(model: CatalogModel) {
  return reasoningControlLabels(model.capabilities.reasoning);
}

function bestOverallRanking(model: CatalogModel) {
  return model.rankings
    .filter(ranking => ranking.category.toLocaleLowerCase() === "overall")
    .sort((left, right) => left.rank - right.rank)[0];
}

function bestCategoryRanking(model: CatalogModel) {
  return model.rankings
    .filter(ranking => ranking.category.toLocaleLowerCase() !== "overall")
    .sort((left, right) => left.rank - right.rank)[0];
}

function topBenchmark(model: CatalogModel) {
  return [...model.benchmarks].sort((left, right) => left.rank - right.rank)[0];
}

function titleCase(value: string) {
  return value.replaceAll("_", " ").replace(/\b\w/g, character => character.toUpperCase());
}

function humanizeEnum(value: string) {
  const modality = modalityMeta[value];
  if (modality) return modality.label;
  const normalized = value.replaceAll("_", " ").replace(/\s+/g, " ").trim().toLocaleLowerCase();
  return normalized ? normalized[0].toLocaleUpperCase() + normalized.slice(1) : value;
}

function makeEnumOptions(
  values: Array<string | null | undefined>,
  label: (value: string) => string = titleCase,
): EnumOption[] {
  return [...new Set(values.filter((value): value is string => Boolean(value)))]
    .sort((left, right) => left.localeCompare(right, undefined, { numeric: true }))
    .map(value => ({ label: label(value), value }));
}

function formatNumber(value: number | null | undefined) {
  return typeof value === "number" ? new Intl.NumberFormat().format(value) : "—";
}

function formatPrice(value: number | undefined, maximumFractionDigits = 4) {
  return typeof value === "number"
    ? new Intl.NumberFormat(undefined, { maximumFractionDigits }).format(value)
    : "—";
}

function formatDate(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.valueOf())
    ? value
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" }).format(date);
}

function formatDateTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.valueOf())
    ? value
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function catalogWebSocketUrl() {
  const baseUrl = new URL(window.location.href);
  baseUrl.protocol = baseUrl.protocol === "https:" ? "wss:" : "ws:";
  baseUrl.pathname = "/";
  baseUrl.search = "";
  baseUrl.hash = "";
  return baseUrl.toString();
}

/** Revalidate published catalog downloads instead of serving a stale browser cache. */
const noCacheFetch = ((input: RequestInfo | URL, init?: RequestInit) =>
  fetch(input, { ...init, cache: "no-cache" })) as typeof fetch;

function searchText(id: string, model: CatalogModel) {
  return [
    id,
    model.name,
    model.description,
    model.publisher,
    model.family,
    model.license,
    ...model.aliases,
    ...model.tasks,
    ...model.use_cases,
    ...model.modalities.input,
    ...model.modalities.output,
    ...activeCapabilities(model),
    ...(model.capabilities.reasoning?.supported ? ["reasoning", ...modelReasoningLabels(model)] : []),
    ...activeClouds(model),
    ...servingModes(model),
    ...model.notices.flatMap(notice => [notice.kind, notice.title, notice.text]),
    ...model.rankings.flatMap(ranking => [ranking.domain, ranking.category]),
    ...model.benchmarks.map(benchmark => benchmark.name),
  ]
    .filter(Boolean)
    .join(" ")
    .toLocaleLowerCase();
}

function Chips({
  values,
  limit = 4,
  kind = "default",
  humanize = false,
}: {
  values: string[];
  limit?: number;
  kind?: "capability" | "default" | "modality";
  humanize?: boolean;
}) {
  if (!values.length) return <span className="muted">—</span>;
  const visible = values.slice(0, limit);
  return (
    <div className="chip-list">
      {visible.map(value => {
        const Icon = kind === "capability"
          ? capabilityIcons[value] ?? (value.toLocaleLowerCase().includes("reasoning") ? Brain : undefined)
          : kind === "modality"
            ? modalityMeta[value]?.Icon
            : undefined;
        const label = humanize || kind === "modality" ? humanizeEnum(value) : value;
        return <Badge className={`enum-chip enum-chip-${kind}`} key={value}>{Icon ? <Icon aria-hidden /> : null}<span>{label}</span></Badge>;
      })}
      {values.length > limit && <span className="more-count">+{values.length - limit}</span>}
    </div>
  );
}

function CloudMark({ cloud }: { cloud: Cloud }) {
  const { Icon, label } = cloudMeta[cloud];
  return <span className="cloud-mark"><Icon aria-hidden className="cloud-logo" size={16} /><span>{label}</span></span>;
}

function CloudChips({ clouds }: { clouds: Cloud[] }) {
  if (!clouds.length) return <span className="muted">—</span>;
  return <div className="chip-list">{clouds.map(cloud => <Badge className="enum-chip cloud-chip" key={cloud}><CloudMark cloud={cloud} /></Badge>)}</div>;
}

function StatusMark({ status }: { status: string }) {
  return <span className={`status status-${status.toLocaleLowerCase().replaceAll("_", "-")}`}>{humanizeEnum(status)}</span>;
}

function TypeMark({ type }: { type: string }) {
  const meta = typeMeta[type];
  if (!meta) return <span>{humanizeEnum(type)}</span>;
  const Icon = meta.Icon;
  return <span className="enum-mark"><Icon aria-hidden /><span>{meta.label}</span></span>;
}

function PublisherMark({ publisher }: { publisher: string | null | undefined }) {
  if (!publisher) return <span className="muted">—</span>;
  const Icon = publisherIcons[publisher];
  return (
    <span className="publisher-mark">
      {Icon
        ? <Icon aria-hidden className="publisher-logo" size={18} />
        : <span aria-hidden className="publisher-fallback">{publisher.at(0)}</span>}
      <span>{publisher}</span>
    </span>
  );
}

function fieldSources(model: CatalogModel, field: keyof CatalogModel) {
  return model.sources[String(field)] ?? [];
}

function SourceLinks({ sources }: { sources: SourceLink[] }) {
  if (sources.length < 2) return null;
  return (
    <span className="source-links" role="group" aria-label="Sources">
      {sources.slice(1).map((source, index) => (
        <a
          className="source-link"
          href={source.url}
          key={source.url}
          target="_blank"
          rel="noreferrer"
          title={`Open ${source.label}`}
          aria-label={`Open ${source.label}`}
        >
          <sup>{index + 2}</sup>
        </a>
      ))}
    </span>
  );
}

function SourcedText({ children, sources }: { children: ReactNode; sources: SourceLink[] }) {
  if (sources.length) {
    const [source] = sources;
    return (
      <>
        <a className="sourced-text" href={source.url} target="_blank" rel="noreferrer" title={`Open ${source.label}`}>
          {children}
        </a>
        <SourceLinks sources={sources} />
      </>
    );
  }
  return <>{children}</>;
}

function TableSourceLink({ children, sources }: { children: ReactNode; sources: SourceLink[] }) {
  const source = sources[0];
  if (!source) return <>{children}</>;
  return (
    <a className="table-source-link" href={source.url} target="_blank" rel="noreferrer" title={`Open ${source.label}`}>
      {children}
    </a>
  );
}

function EvaluationVariantSummary({ variant }: { variant: EvaluationVariant | null | undefined }) {
  const labels = evaluationVariantLabels(variant);
  return labels.length ? <span className="metric-variant">{labels.join(" · ")}</span> : null;
}

function EvidenceDetails({ evidence }: { evidence: ModelEvidence }) {
  const variant = evaluationVariantLabels(evidence.variant);
  if (evidence.variant?.harness) variant.push(evidence.variant.harness);
  if (evidence.variant?.context) variant.push(`${formatNumber(evidence.variant.context)} tokens`);
  return <li>
    <span className="metric-heading"><SourcedText sources={evidence.sources}><strong>{evidence.source} · {titleCase(evidence.name)}</strong></SourcedText></span>
    <span className="metric-detail">
      {evidence.score != null ? `${formatPrice(evidence.score, 8)}${evidence.unit ? ` ${evidence.unit}` : ""} · ` : null}
      {evidence.rank != null ? `Rank #${evidence.rank} · ` : null}
      {evidence.published_at ? `Published ${formatDate(evidence.published_at)}` : "Publication date not reported"}
      {` · Retrieved ${formatDateTime(evidence.fetched_at)}`}
    </span>
    <span className="metric-detail">{evidence.source_model}{variant.length ? ` · ${variant.join(" · ")}` : ""}</span>
    {evidence.period_start || evidence.period_end ? <span className="metric-detail">Period: {formatDate(evidence.period_start)} – {formatDate(evidence.period_end)}</span> : null}
    {!evidence.usable ? <span className="metric-detail">Excluded: {evidence.issue ?? "Not eligible for group computation."}</span> : null}
    {evidence.usable && evidence.issue ? <span className="metric-detail">{evidence.issue}</span> : null}
  </li>;
}

function TierDetails({ model, selection }: { model: CatalogModel; selection: SelectionMetadata | null | undefined }) {
  const memberships = model.tiers ?? [];
  if (!memberships.length) return <p className="detail-empty">No group membership published for this model.</p>;
  return <div className="evaluation-sections">{[...new Set(memberships.map(membership => membership.tier))].map(tier => {
    const definition = selection?.definitions?.find(definition => definition.id === tier);
    return <section aria-label={`${tierLabel(tier)} group`} key={tier}>
      <div className="evaluation-heading"><h3>{tierLabel(tier)}</h3></div>
      {definition?.description ? <p>{definition.description}</p> : null}
      {definition ? <p className="tier-rule">{definition.rule}</p> : null}
      <ul className="tier-memberships metric-list">{memberships.filter(membership => membership.tier === tier).map((membership, index) => {
        const evidence = (model.evidence ?? []).filter(evidence => membership.evidence.includes(evidence.id));
        const thresholds = selection?.thresholds?.filter(threshold => threshold.tier === tier
          && evidence.some(item => threshold.dataset.split("+").some(dataset => dataset === `${item.dataset}/${item.name}` || dataset === item.dataset))) ?? [];
        return <li key={index}>
          <p className="tier-reason">{membership.reason}</p>
          {membership.basis && membership.basis !== "measured" ? <span className="metric-detail">Evidence: {humanizeEnum(membership.basis)}</span> : null}
          {membership.reference_cost_usd != null ? <span className="metric-detail">${formatPrice(membership.reference_cost_usd, 8)} average per reference request · {formatNumber(selection?.reference_input_tokens ?? 3000)} uncached input + {formatNumber(selection?.reference_output_tokens ?? 1000)} output tokens</span> : null}
          {thresholds.map(threshold => <span className="metric-detail" key={`${threshold.dataset}-${threshold.published_at}`}>
            Comparison: {threshold.sample_count} Databricks models · {threshold.dataset}{threshold.published_at ? ` · ${formatDate(threshold.published_at)}` : ""}
            {` · ${Object.entries(threshold.values).map(([key, value]) => `${humanizeEnum(key)}: ${formatPrice(value, 8)}`).join(" · ")}`}
          </span>)}
          {evidence.length ? <ul className="metric-list tier-evidence" aria-label={`${tierLabel(tier)} evidence`}>{evidence.map(item => <EvidenceDetails evidence={item} key={item.id} />)}</ul> : null}
        </li>;
      })}</ul>
    </section>;
  })}</div>;
}

function EvaluationDetails({ model }: { model: CatalogModel }) {
  const rankings = [...model.rankings].sort((left, right) => left.rank - right.rank);
  const benchmarks = [...model.benchmarks].sort((left, right) => left.rank - right.rank);
  const rankingContext = evaluationVariantContext(rankings);
  const benchmarkContext = evaluationVariantContext(benchmarks);
  const additional = (model.evidence ?? []).filter(evidence => !["arena", "livebench", "databricks-standard-price"].includes(evidence.dataset)
    && (evidence.score != null || evidence.rank != null));

  if (!rankings.length && !benchmarks.length && !additional.length) {
    return <p className="detail-empty">No rankings or benchmarks published for this model.</p>;
  }

  return <div className="evaluation-sections">
    {additional.length ? <section aria-label="Additional evaluations">
      <div className="evaluation-heading"><h3>Additional evaluations <span className="detail-count">{additional.length}</span></h3></div>
      <ul className="metric-list">{additional.map(evidence => <EvidenceDetails evidence={evidence} key={evidence.id} />)}</ul>
    </section> : null}
    {rankings.length ? <section aria-label="Rankings">
      <div className="evaluation-heading">
        <h3>Rankings <span className="detail-count">{rankings.length}</span></h3>
        {rankingContext.sharedLabel ? <p>Evaluation variant: {rankingContext.sharedLabel}</p> : null}
      </div>
      <Table className="evaluation-table" aria-label="Model rankings">
        <TableHeader><TableRow>
          <TableHead scope="col" className="evaluation-rank">Rank</TableHead>
          <TableHead scope="col">Leaderboard</TableHead>
          {rankingContext.showColumn ? <TableHead scope="col">Variant</TableHead> : null}
          <TableHead scope="col" className="evaluation-date">Published</TableHead>
        </TableRow></TableHeader>
        <TableBody>{rankings.map((ranking, index) => (
          <TableRow key={`${ranking.domain}-${ranking.category}-${index}`}>
            <TableCell className="evaluation-rank"><strong>#{ranking.rank}</strong></TableCell>
            <TableCell>
              <SourcedText sources={ranking.sources}>
                {titleCase(ranking.domain)}
                {ranking.category.toLocaleLowerCase() === "overall" ? null : <> · {titleCase(ranking.category)}</>}
              </SourcedText>
              <span className="evaluation-date-mobile">{formatDate(ranking.published_at)}</span>
            </TableCell>
            {rankingContext.showColumn ? <TableCell className="evaluation-reasoning">{evaluationVariantLabels(ranking.variant).join(" · ") || "Not reported"}</TableCell> : null}
            <TableCell className="evaluation-date">{formatDate(ranking.published_at)}</TableCell>
          </TableRow>
        ))}</TableBody>
      </Table>
    </section> : null}
    {benchmarks.length ? <section aria-label="Benchmarks">
      <div className="evaluation-heading">
        <h3>Benchmarks <span className="detail-count">{benchmarks.length}</span></h3>
        {benchmarkContext.sharedLabel ? <p>Evaluation variant: {benchmarkContext.sharedLabel}</p> : null}
      </div>
      <Table className="evaluation-table" aria-label="Model benchmarks">
        <TableHeader><TableRow>
          <TableHead scope="col" className="evaluation-rank">Rank</TableHead>
          <TableHead scope="col">Benchmark</TableHead>
          <TableHead scope="col" className="evaluation-score">Score</TableHead>
          {benchmarkContext.showColumn ? <TableHead scope="col">Variant</TableHead> : null}
        </TableRow></TableHeader>
        <TableBody>{benchmarks.map((benchmark, index) => (
          <TableRow key={`${benchmark.name}-${index}`}>
            <TableCell className="evaluation-rank"><strong>#{benchmark.rank}</strong></TableCell>
            <TableCell><SourcedText sources={benchmark.sources}>{benchmark.name}</SourcedText></TableCell>
            <TableCell className="evaluation-score">{benchmark.score}</TableCell>
            {benchmarkContext.showColumn ? <TableCell className="evaluation-reasoning">{evaluationVariantLabels(benchmark.variant).join(" · ") || "Not reported"}</TableCell> : null}
          </TableRow>
        ))}</TableBody>
      </Table>
    </section> : null}
  </div>;
}

function DetailSection({
  title,
  sources = [],
  wide = false,
  children,
}: {
  title: string;
  sources?: SourceLink[];
  wide?: boolean;
  children: ReactNode;
}) {
  return <section className={`detail-section${wide ? " detail-section-wide" : ""}`}><h3><SourcedText sources={sources}>{title}</SourcedText></h3>{children}</section>;
}

function DetailPair({ children }: { children: ReactNode }) {
  return <div className="detail-section-pair">{children}</div>;
}

function AvailabilityDetails({ model }: { model: CatalogModel }) {
  const summary = availabilitySummary(model.availability);
  if (!summary.cloudCount) return <p className="muted">No availability published.</p>;
  const scope = (clouds: string[]) => clouds.length < summary.cloudCount
    ? <span className="availability-scope">{clouds.map(cloud => cloudMeta[cloud as Cloud].label).join(", ")}: </span>
    : null;
  return <div className="availability-details">
    <ul className="metric-list availability-deployments">{summary.deployments.map(deployment => <li key={deployment.clouds.join("-")}>
      <span className="availability-heading">
        <span className="availability-clouds">{deployment.clouds.map(cloud => <CloudMark key={cloud} cloud={cloud as Cloud} />)}</span>
        <StatusMark status={deployment.status} />
        {deployment.serving_modes.length ? <span className="availability-modes">{deployment.serving_modes.map(humanizeEnum).join(", ")}</span> : null}
      </span>
    </li>)}</ul>
    {summary.services.length || summary.endpoints.length ? <dl className="availability-identities">
      {summary.services.map(group => <div key={`service-${group.text}`}><dt>Service</dt><dd>{scope(group.clouds)}<code>{group.text}</code></dd></div>)}
      {summary.endpoints.map(group => <div key={`endpoint-${group.text}`}><dt>Endpoint</dt><dd>{scope(group.clouds)}<code>{group.text}</code></dd></div>)}
    </dl> : null}
    {summary.notes.length ? <ul className="metric-list availability-notes">{summary.notes.map(group => <li key={group.text}>{scope(group.clouds)}{group.text}</li>)}</ul> : null}
  </div>;
}

function PriceDetails({ model }: { model: CatalogModel }) {
  const prices = Object.entries(model.average_price);
  if (!prices.length) return <p className="muted">No normalized price published.</p>;

  const units = [...new Set(prices.map(([, price]) => price.unit))];
  return <div className="price-tables">{units.map(unit => {
    const unitPrices = prices.filter(([, price]) => price.unit === unit);
    const currencies = unitPrices.map(([currency]) => currency);
    const rateNames = [...new Set(unitPrices.flatMap(([, price]) => Object.keys(price.rates)))];
    const groups: Array<{
      context: string;
      key: string;
      plan: string;
      rows: Array<{ meter: string; rateName: string }>;
    }> = [];

    for (const rateName of rateNames) {
      const dimension = priceDimension(rateName);
      const key = `${dimension.plan}:${dimension.context}`;
      const current = groups.at(-1);
      const group = current?.key === key
        ? current
        : { ...dimension, key, rows: [] };
      if (group !== current) groups.push(group);
      group.rows.push({ meter: dimension.meter, rateName });
    }

    return (
      <div className="price-group" key={unit}>
        <p className="price-unit">{titleCase(unit)}</p>
        <p className="price-scroll-hint">Scroll table for rates →</p>
        <div className="price-table-scroll" role="region" tabIndex={0} aria-label={`${titleCase(unit)} pricing table`}>
          <table className="price-table">
            <thead>
              <tr>
                <th scope="col">Plan</th>
                <th scope="col">Context</th>
                <th scope="col">Meter</th>
                {currencies.map(currency => <th className="price-currency" scope="col" key={currency}>{currency}</th>)}
              </tr>
            </thead>
            <tbody>
              {groups.flatMap((group, groupIndex) => group.rows.map((row, rowIndex) => (
                <tr key={`${group.key}-${groupIndex}-${row.rateName}`}>
                  {rowIndex === 0 ? <th scope="rowgroup" rowSpan={group.rows.length}>{group.plan}</th> : null}
                  {rowIndex === 0 ? <th scope="rowgroup" rowSpan={group.rows.length}>{group.context}</th> : null}
                  <td>{row.meter}</td>
                  {unitPrices.map(([currency, price]) => (
                    <td className="price-number" key={currency}>{formatPrice(price.rates[row.rateName])}</td>
                  ))}
                </tr>
              )))}
            </tbody>
          </table>
        </div>
      </div>
    );
  })}</div>;
}

function priceDimension(rateName: string) {
  let value = rateName;
  let plan = "Standard";
  let context = "Any";

  if (value.startsWith("priority_pay_per_token_")) {
    plan = "Priority";
    value = value.slice("priority_pay_per_token_".length);
  }
  if (value.startsWith("short_context_")) {
    context = "Short";
    value = value.slice("short_context_".length);
  } else if (value.startsWith("long_context_")) {
    context = "Long";
    value = value.slice("long_context_".length);
  }

  const meter = titleCase(value)
    .replace(" Tokens ", " ")
    .replace(" 1hr", " (1 hr)");
  return { context, meter, plan };
}

function ReasoningDetails({ model }: { model: CatalogModel }) {
  const reasoning = model.capabilities.reasoning;
  if (!reasoning?.supported) return null;

  const efforts = reasoning.effort ?? [];
  const budget = reasoningBudgetLabel(reasoning.budget);
  const hasDetails = Boolean(
    efforts.length
    || reasoning.default_effort
    || reasoning.toggle != null
    || budget
    || model.capabilities.interleaved_reasoning != null
    || reasoning.description,
  );
  if (!hasDetails) return <p>Supported</p>;

  return (
    <>
      <dl className="reasoning-details">
        {efforts.length ? <div><dt>Effort levels</dt><dd><Chips values={efforts} kind="capability" limit={8} /></dd></div> : null}
        {reasoning.default_effort ? <div><dt>Default effort</dt><dd>{reasoning.default_effort}</dd></div> : null}
        {reasoning.toggle != null ? <div><dt>Toggle</dt><dd>{reasoning.toggle ? "Supported" : "Not supported"}</dd></div> : null}
        {budget ? <div><dt>Token budget</dt><dd>{budget}</dd></div> : null}
        {model.capabilities.interleaved_reasoning != null ? <div><dt>Interleaved reasoning</dt><dd>{model.capabilities.interleaved_reasoning ? "Supported" : "Not supported"}</dd></div> : null}
      </dl>
      {reasoning.description ? <p className="reasoning-description">{reasoning.description}</p> : null}
    </>
  );
}

function ModelDescription({
  description,
  expanded,
  onExpandedChange,
}: {
  description: string;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
}) {
  const textRef = useRef<HTMLSpanElement>(null);
  const [canExpand, setCanExpand] = useState(false);

  useEffect(() => {
    const text = textRef.current;
    if (!text) return;

    const measure = () => {
      const lineHeight = Number.parseFloat(window.getComputedStyle(text).lineHeight);
      const collapsedHeight = Number.isFinite(lineHeight) ? lineHeight * 3 : text.clientHeight;
      setCanExpand(text.scrollHeight > collapsedHeight + 1);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(text);
    return () => observer.disconnect();
  }, [description]);

  return (
    <div className="model-description">
      <span ref={textRef} className={`model-description-text${expanded ? "" : " model-description-clamped"}`}>
        {description}
      </span>
      {canExpand ? (
        <button
          className="model-description-toggle"
          type="button"
          aria-expanded={expanded}
          onClick={() => onExpandedChange(!expanded)}
        >
          {expanded ? "Show less" : "Read more"}
        </button>
      ) : null}
    </div>
  );
}

function ModelDetails({
  model,
  selection,
  view,
  descriptionExpanded,
  onDescriptionExpandedChange,
  onViewChange,
}: {
  model: CatalogRow;
  selection: SelectionMetadata | null | undefined;
  view: CatalogViewState["modelView"];
  descriptionExpanded: boolean;
  onDescriptionExpandedChange: (expanded: boolean) => void;
  onViewChange: (view: CatalogViewState["modelView"]) => void;
}) {
  const capabilities = activeCapabilities(model);
  const hasReasoning = model.capabilities.reasoning?.supported === true;
  const hasAvailability = Object.keys(model.availability).length > 0;
  const hasPrice = Object.keys(model.average_price).length > 0;
  const hasRetirement = Boolean(model.retirement && (
    model.retirement.schedules.length ||
    model.retirement.replacement ||
    model.retirement.replacement_name
  ));
  const rawJson = useMemo(() => {
    const { id, searchRank: _searchRank, ...record } = model;
    return JSON.stringify({ id, ...record }, null, 2);
  }, [model]);
  const facts = ([
    ["status", "Status", <StatusMark status={model.status} />],
    ["type", "Type", <TypeMark type={model.type} />],
    ["publisher", "Publisher", <PublisherMark publisher={model.publisher} />],
    ["family", "Family", model.family ?? "—"],
    ["license", "License", model.license ?? "—"],
    ["open_weights", "Open weights", model.open_weights == null ? "—" : model.open_weights ? "Yes" : "No"],
    ["limits", "Context", model.limits?.context ? `${formatNumber(model.limits.context)} tokens` : "—"],
    ["limits", "Input limit", model.limits?.input ? `${formatNumber(model.limits.input)} tokens` : "—"],
    ["limits", "Output limit", model.limits?.output ? `${formatNumber(model.limits.output)} tokens` : "—"],
    ["release_date", "Released", formatDate(model.release_date)],
    ["last_updated", "Updated", formatDate(model.last_updated)],
    ["knowledge_cutoff", "Knowledge cutoff", formatDate(model.knowledge_cutoff)],
  ] satisfies Array<[keyof CatalogModel, string, ReactNode]>)
    .filter(([, , value]) => value !== "—");
  const jsonView = view === "json";
  const ViewIcon = jsonView ? Table2 : Braces;
  const viewLabel = jsonView ? "Show model details" : "Show raw JSON";
  return (
    <>
      <Button
        className="dialog-view-toggle"
        variant="ghost"
        size="icon"
        aria-label={viewLabel}
        aria-pressed={jsonView}
        title={viewLabel}
        onClick={() => onViewChange(jsonView ? "details" : "json")}
      >
        <ViewIcon aria-hidden="true" />
      </Button>
      <DialogHeader>
        <DialogTitle><SourcedText sources={fieldSources(model, "name")}>{model.name}</SourcedText></DialogTitle>
        <p className="model-id">{model.id}</p>
        <DialogDescription className="visually-hidden">Model specifications, evaluations, and pricing.</DialogDescription>
      </DialogHeader>
      {jsonView ? (
        <div className="model-dialog-body model-dialog-json" role="region" tabIndex={0} aria-label={`${model.name} raw JSON`}>
          <JsonBlock className="model-json" json={rawJson} />
        </div>
      ) : <Tabs className="model-detail-tabs" value={view} onValueChange={next => {
        const tab = next === "tiers" || next === "evaluations" || next === "pricing" ? next : "details";
        onViewChange(tab);
      }}>
        <TabsList className="model-detail-tab-list" aria-label="Model information">
          <TabsTrigger value="details">Overview</TabsTrigger>
          <TabsTrigger value="tiers">Groups</TabsTrigger>
          <TabsTrigger value="evaluations">Evaluations</TabsTrigger>
          <TabsTrigger value="pricing">Pricing</TabsTrigger>
        </TabsList>
        <TabsContent value="details" className="model-dialog-body">
          <ModelDescription
            description={model.description || "No description is available."}
            expanded={descriptionExpanded}
            onExpandedChange={onDescriptionExpandedChange}
          />
          {model.tiers?.length ? <DetailSection title="Groups"><Chips values={tierChipLabels(model.tiers)} limit={model.tiers.length} /></DetailSection> : null}
          {model.notices.length ? <DetailSection title="Notices" wide>
            <ul className="metric-list">{model.notices.map((notice, index) => (
              <li key={`${notice.kind}-${index}`}>
                <span className="metric-heading"><SourcedText sources={notice.sources}><strong>{notice.title ?? titleCase(notice.kind)}</strong></SourcedText></span>
                <span className="metric-detail">{notice.text}</span>
              </li>
            ))}</ul>
          </DetailSection> : null}
          <dl className="detail-grid">
            {facts.map(([field, label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd className="detail-source-row">
                  <SourcedText sources={value === "—" ? [] : fieldSources(model, field)}>{value}</SourcedText>
                </dd>
              </div>
            ))}
          </dl>
          <div className="detail-columns">
            {capabilities.length ? <DetailSection title="Capabilities" sources={fieldSources(model, "capabilities")} wide><Chips values={capabilities} kind="capability" limit={8} /></DetailSection> : null}
            {hasReasoning ? <DetailPair>
              {hasReasoning ? <DetailSection title="Reasoning controls" sources={fieldSources(model, "capabilities")}><ReasoningDetails model={model} /></DetailSection> : null}
            </DetailPair> : null}
            {hasAvailability ? <DetailSection title="Cloud availability" sources={fieldSources(model, "availability")} wide><AvailabilityDetails model={model} /></DetailSection> : null}
            {(model.modalities.input.length || model.modalities.output.length) ? <DetailPair>
              {model.modalities.input.length ? <DetailSection title="Input modalities" sources={fieldSources(model, "modalities")}><Chips values={model.modalities.input} kind="modality" /></DetailSection> : null}
              {model.modalities.output.length ? <DetailSection title="Output modalities" sources={fieldSources(model, "modalities")}><Chips values={model.modalities.output} kind="modality" /></DetailSection> : null}
            </DetailPair> : null}
            {(model.tasks.length || model.use_cases.length) ? <DetailPair>
              {model.tasks.length ? <DetailSection title="Tasks" sources={fieldSources(model, "tasks")}><Chips values={model.tasks} humanize limit={8} /></DetailSection> : null}
              {model.use_cases.length ? <DetailSection title="Use cases" sources={fieldSources(model, "use_cases")}><Chips values={model.use_cases} humanize limit={8} /></DetailSection> : null}
            </DetailPair> : null}
            {model.aliases.length ? <DetailSection title="Aliases" sources={fieldSources(model, "aliases")} wide><Chips values={model.aliases} limit={model.aliases.length} /></DetailSection> : null}
            {hasRetirement ? <DetailSection title="Retirement" sources={fieldSources(model, "retirement")} wide>
              {model.retirement ? <ul className="metric-list">
                {model.retirement.schedules.map(schedule => <li key={schedule.offering}><strong>{schedule.offering}</strong> · {schedule.dates.map(formatDate).join(", ")}</li>)}
                {(model.retirement.replacement || model.retirement.replacement_name) && <li><strong>Replacement</strong> · {model.retirement.replacement ?? model.retirement.replacement_name}</li>}
              </ul> : null}
            </DetailSection> : null}
          </div>
        </TabsContent>
        <TabsContent value="tiers" className="model-dialog-body">
          <TierDetails model={model} selection={selection} />
        </TabsContent>
        <TabsContent value="evaluations" className="model-dialog-body">
          <EvaluationDetails model={model} />
        </TabsContent>
        <TabsContent value="pricing" className="model-dialog-body">
          {hasPrice ? <DetailSection title="Average price" sources={fieldSources(model, "average_price")} wide><PriceDetails model={model} /></DetailSection> : <p className="detail-empty">No normalized price published for this model.</p>}
        </TabsContent>
      </Tabs>}
    </>
  );
}

function App() {
  const catalogClient = useRef<ModelCatalogClient | null>(null);
  const [legacyModel] = useState(() => new URL(window.location.href).searchParams.get("model") ?? undefined);
  const viewDefaults = useMemo(() => ({ legacyModel }), [legacyModel]);
  const hash = useSyncExternalStore(subscribeToHash, currentHash, emptyHash);
  const hashParams = useMemo(() => getUrlHashParamsFromHashString(hash)[1], [hash]);
  const viewState = useMemo(
    () => decodeCatalogViewState(hashParams, viewDefaults),
    [hashParams, viewDefaults],
  );
  const viewStateRef = useRef(viewState);
  viewStateRef.current = viewState;
  const updateViewState = useCallback((
    updater: CatalogViewState | ((current: CatalogViewState) => CatalogViewState),
    options?: SetHashParamOpts,
  ) => {
    const next = functionalUpdate(updater, viewStateRef.current);
    viewStateRef.current = next;
    updateCatalogViewHash(next, hashParams, options);
  }, [hashParams]);

  useEffect(() => {
    updateCatalogViewHash(viewState, hashParams);
  }, [hashParams, viewState]);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("model")) return;
    url.searchParams.delete("model");
    window.history.replaceState(null, "", url);
  }, []);

  const [catalog, setCatalog] = useState<CatalogPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [searchResult, setSearchResult] = useState<{ query: string; records: CatalogModelRecord[] } | null>(null);
  const [searching, setSearching] = useState(false);
  const {
    search,
    sorting,
    columnFilters,
  } = viewState;
  const [searchInput, setSearchInput] = useState(search);
  const setSearch = useCallback((value: string) => {
    setSearchInput(value);
  }, []);

  useEffect(() => {
    setSearchInput(search);
  }, [search]);

  useEffect(() => {
    if (searchInput === search) return;
    const timeout = window.setTimeout(() => {
      updateViewState(current => ({ ...current, search: searchInput }));
    }, searchDebounceMs);
    return () => window.clearTimeout(timeout);
  }, [search, searchInput, updateViewState]);

  const setSorting: OnChangeFn<SortingState> = useCallback(updater => {
    updateViewState(current => ({
      ...current,
      sorting: functionalUpdate(updater, current.sorting),
    }));
  }, [updateViewState]);
  const setColumnFilters: OnChangeFn<ColumnFiltersState> = useCallback(updater => {
    updateViewState(current => ({
      ...current,
      columnFilters: functionalUpdate(updater, current.columnFilters),
    }));
  }, [updateViewState]);

  const openModel = useCallback((model: CatalogRow) => {
    updateViewState(current => ({
      ...current,
      model: model.id,
      modelView: "details",
      descriptionExpanded: false,
    }), { modifyHistory: true });
  }, [updateViewState]);

  const closeModel = useCallback(() => {
    updateViewState(current => {
      const { model: _model, ...rest } = current;
      return {
        ...rest,
        modelView: "details",
        descriptionExpanded: false,
      };
    });
  }, [updateViewState]);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => document.documentElement.classList.toggle("dark", media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    let active = true;
    const staticCatalog = __DBX_MODEL_CATALOG_WEB_SOURCE__ === "github"
      || window.location.hostname.endsWith(".github.io");
    // Static hosting reads the published files; the local explorer pulls them from the Python server.
    createModelCatalogClient(staticCatalog ? undefined : catalogWebSocketUrl(), {
      fetch: noCacheFetch,
      webSocketTransport: downloadExplorerCatalog,
    })
      .then(async client => {
        if (!active) return client.close();
        catalogClient.current = client;
        const value = await client.catalog();
        if (active) setCatalog(value);
      })
      .catch(cause => { if (active) setError(cause instanceof Error ? cause.message : "Could not load the catalog."); });
    return () => {
      active = false;
      void catalogClient.current?.close();
      catalogClient.current = null;
    };
  }, []);

  const models = useMemo<CatalogRow[]>(() =>
    Object.entries(catalog?.models ?? {}).map(([id, model]) => ({
      ...model,
      id,
      searchRank: Number.MAX_SAFE_INTEGER,
    })),
  [catalog]);
  const modelIdentities = useMemo(() => new CatalogIdentityIndex(models), [models]);
  const selectedId = viewState.model ? modelIdentities.resolve(viewState.model)?.record.id : undefined;
  const selected = selectedId ? models.find(model => model.id === selectedId) ?? null : null;

  const normalizedSearch = searchInput.trim().toLocaleLowerCase();
  const hasSearch = Boolean(normalizedSearch);

  useEffect(() => {
    if (!normalizedSearch || !catalog) {
      setSearchResult(null);
      setSearching(false);
      return;
    }
    let active = true;
    setSearching(true);
    const timeout = window.setTimeout(() => {
      const client = catalogClient.current;
      const request = client
        ? client.list({ query: searchInput.trim(), limit: 1_000 })
        : Promise.resolve(models.filter(model => searchText(model.id, model).includes(normalizedSearch)));
      request
        .then(records => {
          if (active) setSearchResult({ query: normalizedSearch, records });
        })
        .catch(() => {
          if (active) {
            setSearchResult({
              query: normalizedSearch,
              records: models.filter(model => searchText(model.id, model).includes(normalizedSearch)),
            });
          }
        })
        .finally(() => { if (active) setSearching(false); });
    }, searchDebounceMs);
    return () => {
      active = false;
      window.clearTimeout(timeout);
    };
  }, [catalog, models, normalizedSearch, searchInput]);

  useEffect(() => {
    setSorting(current => {
      if (hasSearch && current.length === 1 && current[0]?.id === "model" && !current[0].desc) {
        return [{ id: "relevance", desc: false }];
      }
      if (!hasSearch && current.length === 1 && current[0]?.id === "relevance") {
        return [{ id: "model", desc: false }];
      }
      return current;
    });
  }, [hasSearch]);

  const candidates = useMemo<CatalogRow[]>(() => {
    if (!hasSearch) return models;
    if (searchResult?.query !== normalizedSearch) return [];
    return searchResult.records.map((model, searchRank) => ({
      ...model,
      searchRank,
    }));
  }, [hasSearch, models, normalizedSearch, searchResult]);

  const headerFilterOptions = useMemo<Record<string, EnumOption[]>>(() => ({
    tiers: (catalog?.selection?.definitions ?? []).map(definition => ({ label: tierLabel(definition.id), value: definition.id })),
    capabilities: makeEnumOptions(models.flatMap(activeCapabilities), value => value),
    clouds: makeEnumOptions(models.flatMap(activeClouds), value => cloudMeta[value as Cloud]?.label ?? humanizeEnum(value)),
    family: makeEnumOptions(models.map(model => model.family), value => value),
    inputModalities: makeEnumOptions(models.flatMap(model => model.modalities.input), humanizeEnum),
    license: makeEnumOptions(models.map(model => model.license), value => value),
    openWeights: makeEnumOptions(["No", "Unknown", "Yes"], value => value),
    outputModalities: makeEnumOptions(models.flatMap(model => model.modalities.output), humanizeEnum),
    publisher: makeEnumOptions(models.map(model => model.publisher), value => value),
    reasoningControls: makeEnumOptions(models.flatMap(modelReasoningLabels), value => value),
    servingModes: makeEnumOptions(models.flatMap(servingModes), humanizeEnum),
    status: makeEnumOptions(models.map(model => model.status), humanizeEnum),
    tasks: makeEnumOptions(models.flatMap(model => model.tasks), humanizeEnum),
    type: makeEnumOptions(models.map(model => model.type), humanizeEnum),
    useCases: makeEnumOptions(models.flatMap(model => model.use_cases), humanizeEnum),
  }), [models, catalog?.selection]);

  const columns = useMemo<ColumnDef<CatalogRow>[]>(() => [
    {
      id: "relevance",
      accessorKey: "searchRank",
      enableColumnFilter: false,
      enableHiding: false,
      meta: { hideFromColumnMenu: true },
      header: "Relevance",
      sortingFn: numericSorting,
    },
    {
      id: "model",
      accessorFn: row => row.name,
      enableHiding: false,
      minSize: 220,
      size: 280,
      maxSize: 560,
      filterFn: (row, _columnId, value) => `${row.original.name} ${row.original.id}`.toLocaleLowerCase().includes(String(value).trim().toLocaleLowerCase()),
      header: "Model",
      cell: ({ row }) => (
        <div className="model-cell">
          <button className="model-button" type="button" onClick={() => openModel(row.original)}>
            <span>{row.original.name}</span>
            <code>{row.original.id}</code>
          </button>
        </div>
      ),
    },
    {
      id: "tiers",
      accessorFn: row => (row.tiers ?? []).map(membership => membership.tier),
      header: "Groups",
      enableSorting: false,
      filterFn: enumFilter,
      size: 240,
      minSize: 170,
      cell: ({ row }) => <Chips values={tierChipLabels(row.original.tiers ?? [])} limit={3} />,
    },
    { id: "status", accessorKey: "status", header: "Status", filterFn: enumFilter, cell: info => <StatusMark status={String(info.getValue())} /> },
    { id: "publisher", accessorKey: "publisher", header: "Publisher", filterFn: enumFilter, cell: ({ row }) => <PublisherMark publisher={row.original.publisher} /> },
    { id: "family", accessorKey: "family", header: "Family", filterFn: enumFilter, cell: info => String(info.getValue() ?? "—") },
    { id: "license", accessorKey: "license", header: "License", filterFn: enumFilter, cell: info => String(info.getValue() ?? "—") },
    { id: "type", accessorKey: "type", header: "Type", filterFn: enumFilter, cell: info => <TypeMark type={String(info.getValue())} /> },
    { id: "context", accessorFn: row => row.limits?.context, header: "Context", filterFn: minimumFilter, sortingFn: numericSorting, sortDescFirst: true, sortUndefined: "last", cell: info => formatNumber(info.getValue<number>()) },
    { id: "inputLimit", accessorFn: row => row.limits?.input, header: "Input limit", filterFn: minimumFilter, sortingFn: numericSorting, sortDescFirst: true, sortUndefined: "last", cell: info => formatNumber(info.getValue<number>()) },
    { id: "outputLimit", accessorFn: row => row.limits?.output, header: "Output limit", filterFn: minimumFilter, sortingFn: numericSorting, sortDescFirst: true, sortUndefined: "last", cell: info => formatNumber(info.getValue<number>()) },
    { id: "clouds", accessorFn: row => activeClouds(row), header: "Clouds", filterFn: enumFilter, cell: ({ row }) => <CloudChips clouds={activeClouds(row.original)} /> },
    { id: "servingModes", accessorFn: row => servingModes(row), header: "Serving modes", filterFn: enumFilter, cell: ({ row }) => <Chips values={servingModes(row.original)} humanize limit={3} /> },
    { id: "capabilities", accessorFn: row => activeCapabilities(row), header: "Capabilities", filterFn: enumFilter, cell: ({ row }) => <Chips values={activeCapabilities(row.original)} kind="capability" limit={3} /> },
    { id: "reasoningControls", accessorFn: row => modelReasoningLabels(row), header: "Reasoning controls", filterFn: enumFilter, cell: ({ row }) => <Chips values={modelReasoningLabels(row.original)} kind="capability" limit={5} /> },
    { id: "inputModalities", accessorFn: row => row.modalities.input, header: "Input modalities", filterFn: enumFilter, cell: ({ row }) => <Chips values={row.original.modalities.input} kind="modality" /> },
    { id: "outputModalities", accessorFn: row => row.modalities.output, header: "Output modalities", filterFn: enumFilter, cell: ({ row }) => <Chips values={row.original.modalities.output} kind="modality" /> },
    { id: "tasks", accessorFn: row => row.tasks, header: "Tasks", filterFn: enumFilter, cell: ({ row }) => <Chips values={row.original.tasks} humanize /> },
    { id: "useCases", accessorFn: row => row.use_cases, header: "Use cases", filterFn: enumFilter, cell: ({ row }) => <Chips values={row.original.use_cases} humanize /> },
    { id: "overallRank", accessorFn: row => bestOverallRanking(row)?.rank, header: "Best overall rank", filterFn: maximumFilter, sortingFn: numericSorting, sortDescFirst: false, sortUndefined: "last", cell: ({ row }) => { const ranking = bestOverallRanking(row.original); return ranking ? <span className="metric-cell"><TableSourceLink sources={ranking.sources}><strong>#{ranking.rank}</strong> {titleCase(ranking.domain)}</TableSourceLink><EvaluationVariantSummary variant={ranking.variant} /></span> : "—"; } },
    { id: "categoryRank", accessorFn: row => bestCategoryRanking(row)?.rank, header: "Best category rank", filterFn: maximumFilter, sortingFn: numericSorting, sortDescFirst: false, sortUndefined: "last", cell: ({ row }) => { const ranking = bestCategoryRanking(row.original); return ranking ? <span className="metric-cell"><TableSourceLink sources={ranking.sources}><strong>#{ranking.rank}</strong> {titleCase(ranking.domain)} · {titleCase(ranking.category)}</TableSourceLink><EvaluationVariantSummary variant={ranking.variant} /></span> : "—"; } },
    { id: "benchmarks", accessorFn: row => topBenchmark(row)?.rank, header: "Top benchmark", filterFn: maximumFilter, sortingFn: numericSorting, sortDescFirst: false, sortUndefined: "last", cell: ({ row }) => { const benchmark = topBenchmark(row.original); return benchmark ? <span className="metric-cell"><TableSourceLink sources={benchmark.sources}><strong>#{benchmark.rank}</strong> {benchmark.name} · {benchmark.score}</TableSourceLink><EvaluationVariantSummary variant={benchmark.variant} /></span> : "—"; } },
    { id: "openWeights", accessorFn: row => row.open_weights == null ? "Unknown" : row.open_weights ? "Yes" : "No", header: "Open weights", filterFn: enumFilter, cell: ({ row }) => row.original.open_weights == null ? "—" : row.original.open_weights ? "Yes" : "No" },
    { id: "released", accessorKey: "release_date", header: "Released", filterFn: textFilter, sortUndefined: "last", cell: info => formatDate(info.getValue<string>()) },
    { id: "updated", accessorKey: "last_updated", header: "Updated", filterFn: textFilter, sortUndefined: "last", cell: info => formatDate(info.getValue<string>()) },
    { id: "knowledgeCutoff", accessorKey: "knowledge_cutoff", header: "Knowledge cutoff", filterFn: textFilter, sortUndefined: "last", cell: info => formatDate(info.getValue<string>()) },
    { id: "aliases", accessorFn: row => row.aliases.join(", "), header: "Aliases", filterFn: textFilter, cell: ({ row }) => <Chips values={row.original.aliases} /> },
  ], [openModel]);

  const defaultColumnOrder = useMemo(
    () => columns.map(column => column.id).filter((id): id is string => Boolean(id)),
    [columns],
  );
  const tableHeaderFilters = useMemo<Record<string, DataTableHeaderFilter | false>>(
    () => Object.fromEntries(defaultColumnOrder.map(id => {
      if (id === "relevance") return [id, false];
      const options = headerFilterOptions[id];
      if (options) return [id, { type: "multi-select", options }];
      if (minimumFilterColumns.has(id)) return [id, { type: "number", placeholder: "Minimum value" }];
      if (maximumFilterColumns.has(id)) return [id, { type: "number", placeholder: "Maximum rank" }];
      return [id, { type: "text", placeholder: `Filter ${columnLabel(id).toLocaleLowerCase()}` }];
    })) as Record<string, DataTableHeaderFilter | false>,
    [defaultColumnOrder, headerFilterOptions],
  );

  const reset = () => {
    updateViewState(current => ({
      ...current,
      search: "",
      columnFilters: [],
      sorting: [{ id: "model", desc: false }],
    }));
  };

  return (
    <BrandProvider applyToDocument>
      <div className="app-shell">
        <header className="topbar">
          <div className="brand-block">
            <BrandLogo className="brand-logo" />
            <h1 className="brand-subtitle">Model Catalog</h1>
          </div>
          <div className="header-search" role="search">
            <Label className="visually-hidden" htmlFor="catalog-search">Search catalog</Label>
            <InputGroup className="search-control">
              <InputGroupAddon><Search aria-hidden="true" /></InputGroupAddon>
              <InputGroupInput id="catalog-search" type="search" value={searchInput} onChange={event => setSearch(event.target.value)} placeholder="Name, ID, publisher, family, task…" />
            </InputGroup>
          </div>
          <nav className="top-actions" aria-label="Catalog actions">
            <span className="schema-version">v{catalog?.schema_version ?? "—"}</span>
            <Button asChild variant="ghost" size="icon"><a href="https://github.com/reggie-db/dbx-model-catalog" aria-label="Open the GitHub repository" title="GitHub repository"><Github /></a></Button>
            <Button asChild variant="ghost" size="icon"><a href={PUBLISHED_CATALOG_URL} aria-label="Download catalog JSON" title="Download catalog JSON"><Download /></a></Button>
          </nav>
        </header>

        <main>
          <DataTable
            id="model-catalog-table"
            className="catalog-table"
            ariaLabel="Model catalog"
            data={candidates}
            columns={columns}
            getRowId={model => model.id}
            sorting={sorting}
            onSortingChange={setSorting}
            columnFilters={columnFilters}
            onColumnFiltersChange={setColumnFilters}
            initialState={{
              sorting: [{ id: "model", desc: false }],
              columnOrder: defaultColumnOrder,
              columnVisibility: defaultColumnVisibility,
            }}
            persistence={{
              key: tablePreferencesKey,
              include: ["columnOrder", "columnSizing", "columnVisibility"],
            }}
            headerFilters={tableHeaderFilters}
            getColumnLabel={column => columnLabel(column.id)}
            defaultColumn={{ minSize: 80, size: 150, maxSize: 560 }}
            summary={table => error
              ? "Catalog unavailable"
              : `${table.getFilteredRowModel().rows.length} ${table.getFilteredRowModel().rows.length === 1 ? "model" : "models"}`}
            description={searching
              ? "Ranking matches…"
              : catalog
                ? `Updated ${formatDateTime(catalog.updated_at)}`
                : error ?? "Loading catalog…"}
            loading={(!catalog && !error) || searching}
            loadingContent={searching ? "Ranking matches…" : "Loading catalog…"}
            empty={error ?? <><strong>No matching models</strong><span>Clear a filter or broaden the search.</span></>}
            onRowClick={openModel}
            onReset={reset}
          />
        </main>

        <Dialog open={Boolean(selected)} onOpenChange={open => { if (!open) closeModel(); }}>
          <DialogContent className="model-dialog">{selected && (
            <ModelDetails
              model={selected}
              selection={catalog?.selection}
              view={viewState.modelView}
              descriptionExpanded={viewState.descriptionExpanded}
              onDescriptionExpandedChange={descriptionExpanded => {
                updateViewState(current => ({ ...current, descriptionExpanded }));
              }}
              onViewChange={modelView => {
                updateViewState(current => ({ ...current, modelView }));
              }}
            />
          )}</DialogContent>
        </Dialog>
      </div>
    </BrandProvider>
  );
}

const root = document.querySelector("#root");
if (!root) throw new Error("Missing #root element");
// Introduce the new primary comparison column without resetting saved widths or visibility.
const tableStorage = dataTableBrowserStorage("local");
const savedTableState = readDataTableState(tableStorage, tablePreferencesKey);
if (savedTableState.columnOrder?.length && !savedTableState.columnOrder.includes("tiers")) {
  const columnOrder = [...savedTableState.columnOrder];
  columnOrder.splice(Math.max(0, columnOrder.indexOf("model") + 1), 0, "tiers");
  writeDataTableState(tableStorage, tablePreferencesKey, {
    columnOrder,
    columnSizing: savedTableState.columnSizing ?? {},
    columnVisibility: savedTableState.columnVisibility ?? defaultColumnVisibility,
    columnFilters: [],
    sorting: [],
  }, ["columnOrder", "columnSizing", "columnVisibility"]);
}
createRoot(root).render(<App />);
