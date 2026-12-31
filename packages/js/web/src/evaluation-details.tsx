import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@databricks/appkit-ui/react";
import type { CatalogModel } from "@dbx-tools/dbx-model-catalog/browser";
import {
  type EvaluationScores,
  type EvaluationSection,
  evaluationName,
  evaluationScore,
  evaluationSections,
  evaluationStanding,
  evaluationVariantContext,
  evaluationVariantLabels,
} from "./evaluation.js";
import { formatDate, formatNumber, titleCase } from "./format.js";
import { NamedSources, SourcedText } from "./source-links.js";

function EvidenceSection({ section, scores }: { section: EvaluationSection; scores: EvaluationScores }) {
  const rows = section.evidence.map(evidence => ({ evidence, standing: evaluationStanding(evidence, scores) }))
    .sort((left, right) => Number(right.evidence.name === "intelligence_index") - Number(left.evidence.name === "intelligence_index")
      || (left.standing ? left.standing.place / left.standing.total : 2) - (right.standing ? right.standing.place / right.standing.total : 2));
  const hasRank = rows.some(({ evidence }) => evidence.rank != null);
  const units = [...new Set(section.evidence.map(evidence => evidence.unit))];
  const scoreLabel = units.length === 1 && units[0] === "elo" ? "Elo" : units.length === 1 && units[0] === "milliseconds" ? "Time" : "Score";
  const sourceModels = [...new Set(section.evidence.map(evidence => evidence.source_model))];
  const published = [...new Set(section.evidence.map(evidence => evidence.published_at).filter(Boolean))];
  const fetched = section.evidence.map(evidence => evidence.fetched_at).sort().at(-1);
  return <section aria-label={section.title}>
    <div className="evaluation-heading"><h3>{section.title} <span className="detail-count">{rows.length}</span></h3></div>
    <Table className="evaluation-table" aria-label={section.title}>
      <TableHeader><TableRow>
        <TableHead scope="col">Evaluation</TableHead>
        <TableHead scope="col" className="evaluation-score">{scoreLabel}</TableHead>
        <TableHead scope="col" className="evaluation-standing">In this catalog</TableHead>
        {hasRank ? <TableHead scope="col" className="evaluation-rank">Source rank</TableHead> : null}
      </TableRow></TableHeader>
      <TableBody>{rows.map(({ evidence, standing }) => {
        const notes = evaluationVariantLabels(evidence.variant);
        if (evidence.variant?.harness) notes.push(evidence.variant.harness);
        if (evidence.variant?.context) notes.push(`${formatNumber(evidence.variant.context)} tokens`);
        if (evidence.period_start || evidence.period_end) notes.push(`${formatDate(evidence.period_start)} – ${formatDate(evidence.period_end)}`);
        if (evidence.usable === false) notes.push(`Not used for tiers: ${evidence.issue ?? "not eligible"}`);
        else if (evidence.issue) notes.push(evidence.issue);
        return <TableRow key={evidence.id}>
          <TableCell>{evaluationName(evidence)}{notes.length ? <span className="metric-detail">{notes.join(" · ")}</span> : null}</TableCell>
          <TableCell className="evaluation-score"><strong>{evaluationScore(evidence)}</strong></TableCell>
          <TableCell className="evaluation-standing">{standing ? <span className="standing">
            <span className="standing-track" aria-hidden><span style={{ width: `${100 * (standing.total - standing.place + 1) / standing.total}%` }} /></span>
            <span><strong>#{standing.place}</strong> of {standing.total}</span>
          </span> : <span className="muted">—</span>}</TableCell>
          {hasRank ? <TableCell className="evaluation-rank">{evidence.rank != null ? `#${evidence.rank}` : "—"}</TableCell> : null}
        </TableRow>;
      })}</TableBody>
    </Table>
    <p className="evaluation-provenance">
      <NamedSources evidence={section.evidence} />
      <span>Evaluated as {sourceModels.join(", ")}</span>
      {published.length ? <span>Published {published.map(formatDate).join(", ")}</span> : null}
      {fetched ? <span>Retrieved {formatDate(fetched.slice(0, 10))}</span> : null}
    </p>
  </section>;
}

export function EvaluationDetails({ model, scores }: { model: CatalogModel; scores: EvaluationScores }) {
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
    {evaluationSections(additional).map(section => <EvidenceSection key={section.title} section={section} scores={scores} />)}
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
