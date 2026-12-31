import type { TierDefinition } from "@dbx-tools/dbx-model-catalog/browser";
import type { DataTableHeaderFilter } from "@dbx-tools/ui/table/react";
import type { ColumnDef, FilterFn, SortingFn } from "@tanstack/react-table";
import { columnLabel } from "./columns.js";
import { formatDate, formatNumber, titleCase } from "./format.js";
import { Chips, CloudChips, PublisherMark, StatusMark, TierChips, TypeMark, cloudMeta, humanizeEnum } from "./marks.js";
import {
  type CatalogRow,
  type Cloud,
  activeCapabilities,
  activeClouds,
  bestCategoryRanking,
  bestOverallRanking,
  modelReasoningLabels,
  servingModes,
  topBenchmark,
} from "./model-values.js";
import { EvaluationVariantSummary, TableSourceLink } from "./source-links.js";
import { tierLabel } from "./tiers.js";

interface EnumOption {
  label: string;
  value: string;
}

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

function makeEnumOptions(
  values: Array<string | null | undefined>,
  label: (value: string) => string = titleCase,
): EnumOption[] {
  return [...new Set(values.filter((value): value is string => Boolean(value)))]
    .sort((left, right) => left.localeCompare(right, undefined, { numeric: true }))
    .map(value => ({ label: label(value), value }));
}

/** Multi-select header filter choices found in the loaded models. */
function headerFilterOptions(
  models: readonly CatalogRow[],
  definitions: readonly TierDefinition[],
): Record<string, EnumOption[]> {
  return {
    tiers: definitions.map(definition => ({ label: tierLabel(definition.id), value: definition.id })),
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
  };
}

/** Header filter control for each column in `columnIds`. */
export function tableHeaderFilters(
  columnIds: readonly string[],
  models: readonly CatalogRow[],
  definitions: readonly TierDefinition[],
): Record<string, DataTableHeaderFilter | false> {
  const filterOptions = headerFilterOptions(models, definitions);
  return Object.fromEntries(columnIds.map(id => {
    if (id === "relevance") return [id, false];
    const options = filterOptions[id];
    if (options) return [id, { type: "multi-select", options }];
    if (minimumFilterColumns.has(id)) return [id, { type: "number", placeholder: "Minimum value" }];
    if (maximumFilterColumns.has(id)) return [id, { type: "number", placeholder: "Maximum rank" }];
    return [id, { type: "text", placeholder: `Filter ${columnLabel(id).toLocaleLowerCase()}` }];
  })) as Record<string, DataTableHeaderFilter | false>;
}

export function catalogColumns(openModel: (model: CatalogRow) => void): ColumnDef<CatalogRow>[] {
  return [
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
    { id: "reasoningControls", accessorFn: row => modelReasoningLabels(row), header: "Reasoning controls", size: 220, filterFn: enumFilter, cell: ({ row }) => <Chips values={modelReasoningLabels(row.original)} kind="capability" limit={5} /> },
    {
      id: "tiers",
      accessorFn: row => (row.tiers ?? []).map(membership => membership.tier),
      header: "Tiers",
      enableSorting: false,
      filterFn: enumFilter,
      size: 240,
      minSize: 170,
      cell: ({ row }) => <TierChips memberships={row.original.tiers ?? []} />,
    },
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
  ];
}
