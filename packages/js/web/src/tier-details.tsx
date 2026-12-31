import type { CatalogModel, SelectionMetadata } from "@dbx-tools/dbx-model-catalog/browser";
import { formatDate, formatNumber } from "./format.js";
import { TierChip } from "./marks.js";
import { NamedSources } from "./source-links.js";
import { tierLabel, tierQualification } from "./tiers.js";

export function TierDetails({ model, selection }: { model: CatalogModel; selection: SelectionMetadata | null | undefined }) {
  const memberships = model.tiers ?? [];
  if (!memberships.length) return <p className="detail-empty">This model is not in a tier.</p>;
  return <div className="tier-cards">{memberships.map((membership, index) => {
    const { tier } = membership;
    const definition = selection?.definitions?.find(definition => definition.id === tier);
    const evidence = (model.evidence ?? []).filter(evidence => membership.evidence.includes(evidence.id));
    const qualification = tierQualification(membership, evidence, selection?.thresholds ?? []);
    const published = evidence.find(item => item.published_at)?.published_at;
    return <section className={`tier-card tier-card-${tier}`} aria-label={`${tierLabel(tier)} tier`} key={`${tier}-${index}`}>
      <header>
        <h3><TierChip tier={tier} /></h3>
        {qualification ? <p className="tier-qualification">
          <span>{qualification.label}</span> <strong>{qualification.value}</strong>
          {qualification.cutoff ? <span>Cutoff: {qualification.cutoff}</span> : null}
        </p> : null}
      </header>
      {!qualification ? <p>{membership.reason}</p> : null}
      {membership.basis === "stale" ? <p className="tier-note">No recent measurement is available{published ? `; this one is from ${formatDate(published)}` : ""}.</p> : null}
      {definition?.use_cases?.length ? <div><h4>Use for</h4><ul className="tier-use-cases">{definition.use_cases.map(useCase => <li key={useCase}>{useCase}</li>)}</ul></div>
        : definition?.description ? <p>{definition.description}</p> : null}
      {definition ? <div className="tier-basis">
        <h4>How models qualify</h4>
        <p>{definition.rule}</p>
        {membership.reference_cost_usd != null ? <p>A reference request is {formatNumber(selection?.reference_input_tokens ?? 3000)} uncached input and {formatNumber(selection?.reference_output_tokens ?? 1000)} output tokens.</p> : null}
        <NamedSources evidence={evidence} />
      </div> : null}
    </section>;
  })}</div>;
}
