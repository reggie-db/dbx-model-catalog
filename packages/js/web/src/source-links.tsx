import type { CatalogModel, ModelEvidence, SourceLink } from "@dbx-tools/dbx-model-catalog/browser";
import type { ReactNode } from "react";
import { type EvaluationVariant, evaluationVariantLabels } from "./evaluation.js";

export function fieldSources(model: CatalogModel, field: keyof CatalogModel) {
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

export function SourcedText({ children, sources }: { children: ReactNode; sources: SourceLink[] }) {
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

export function TableSourceLink({ children, sources }: { children: ReactNode; sources: SourceLink[] }) {
  const source = sources[0];
  if (!source) return <>{children}</>;
  return (
    <a className="table-source-link" href={source.url} target="_blank" rel="noreferrer" title={`Open ${source.label}`}>
      {children}
    </a>
  );
}

export function EvaluationVariantSummary({ variant }: { variant: EvaluationVariant | null | undefined }) {
  const labels = evaluationVariantLabels(variant);
  return labels.length ? <span className="metric-variant">{labels.join(" · ")}</span> : null;
}

export function NamedSources({ evidence }: { evidence: readonly ModelEvidence[] }) {
  const sources = evidence.flatMap(item => item.sources)
    .filter((source, index, all) => all.findIndex(item => item.label === source.label) === index);
  if (!sources.length) return null;
  return <span className="named-sources">{sources.map(source => (
    <a className="table-source-link" href={source.url} key={source.url} target="_blank" rel="noreferrer">{source.label}</a>
  ))}</span>;
}
