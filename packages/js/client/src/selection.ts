import { SELECTION_FEED_JSON_SCHEMA } from "./_generated/json-schema.js";
import type {
  CatalogModelRecord,
  ModelCatalog,
  SelectionFeed,
  SelectionModel,
} from "./_generated/schemas.js";
import { SelectionModelSchema } from "./validation.js";

// The Python-owned projection determines which catalog fields belong in the compact feed.
const modelFields = Object.keys(SELECTION_FEED_JSON_SCHEMA.$defs.SelectionModel.properties);

/** Project catalog candidates, optionally annotating accessible workspace endpoint identities. */
export function buildSelectionFeed(
  catalog: ModelCatalog,
  records: Iterable<CatalogModelRecord> = Object.entries(catalog.models)
    .filter(([, model]) => model.status === "active")
    .map(([id, model]) => ({ ...model, id })),
  accessible?: ReadonlyMap<string, string | null>,
): SelectionFeed {
  const models: Record<string, SelectionModel> = {};
  for (const record of records) {
    const model = SelectionModelSchema.parse(Object.fromEntries(modelFields
      .filter(field => Object.hasOwn(record, field))
      .map(field => [field, record[field as keyof CatalogModelRecord]])));
    if (accessible) {
      model.accessible = accessible.has(record.id);
      const publicId = accessible.get(record.id);
      if (publicId != null) model.public_id = publicId;
    }
    models[record.id] = model;
  }
  return {
    schema_version: catalog.schema_version,
    updated_at: catalog.updated_at,
    ...(catalog.selection === undefined ? {} : { selection: catalog.selection }),
    models,
  };
}
