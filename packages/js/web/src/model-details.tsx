import {
  Button,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@databricks/appkit-ui/react";
import type { CatalogModel, SelectionMetadata, SourceLink } from "@dbx-tools/dbx-model-catalog/browser";
import { JsonBlock } from "@dbx-tools/ui/react";
import { Braces, Table2 } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { availabilitySummary } from "./availability.js";
import { EvaluationDetails } from "./evaluation-details.js";
import { type EvaluationScores, reasoningBudgetLabel } from "./evaluation.js";
import { formatDate, formatNumber, titleCase } from "./format.js";
import {
  Chips,
  CloudMark,
  PublisherMark,
  StatusMark,
  TierChips,
  TypeMark,
  cloudMeta,
  humanizeEnum,
} from "./marks.js";
import { type CatalogRow, type Cloud, activeCapabilities } from "./model-values.js";
import { PriceDetails } from "./price-details.js";
import { SourcedText, fieldSources } from "./source-links.js";
import { TierDetails } from "./tier-details.js";
import type { CatalogViewState } from "./view-state.js";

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

export function ModelDetails({
  model,
  selection,
  scores,
  view,
  descriptionExpanded,
  onDescriptionExpandedChange,
  onViewChange,
}: {
  model: CatalogRow;
  selection: SelectionMetadata | null | undefined;
  scores: EvaluationScores;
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
          <TabsTrigger value="tiers">Tiers</TabsTrigger>
          <TabsTrigger value="evaluations">Evaluations</TabsTrigger>
          <TabsTrigger value="pricing">Pricing</TabsTrigger>
        </TabsList>
        <TabsContent value="details" className="model-dialog-body">
          <ModelDescription
            description={model.description || "No description is available."}
            expanded={descriptionExpanded}
            onExpandedChange={onDescriptionExpandedChange}
          />
          {model.tiers?.length ? <DetailSection title="Tiers"><TierChips memberships={model.tiers} /></DetailSection> : null}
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
          <EvaluationDetails model={model} scores={scores} />
        </TabsContent>
        <TabsContent value="pricing" className="model-dialog-body">
          {hasPrice ? <DetailSection title="Average price" sources={fieldSources(model, "average_price")} wide><PriceDetails model={model} /></DetailSection> : <p className="detail-empty">No normalized price published for this model.</p>}
        </TabsContent>
      </Tabs>}
    </>
  );
}
