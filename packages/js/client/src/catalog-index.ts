import type {
  CatalogFilters,
  CatalogModelRecord,
  CatalogSearchIndexPayload,
  ModelCatalog,
  SelectionFeed,
} from "./_generated/schemas.js";
import { modelIdentities, normalizeModelIdentity, type ModelIdentity } from "./identity.js";
import { filterCatalogRecords } from "./filter.js";
import { searchCatalogMatches, type CatalogSearchMatch } from "./search.js";
import { buildSelectionFeed } from "./selection.js";
import { classifyTiers } from "./tiers.js";
import { SelectionMetadataSchema } from "./validation.js";

export interface CatalogIdentityMatch {
  readonly identity: ModelIdentity;
  readonly record: CatalogModelRecord;
}

export interface EnrichedLiveModel<T> {
  readonly live: T;
  readonly published?: CatalogIdentityMatch;
}

/**
 * Exact (case-insensitive) then normalized identity lookup; never fuzzy. A normalized key is
 * ambiguous, and resolves to nothing, only when identities of two different records normalize
 * to it; identities of one record that normalize alike keep the first identity's match.
 */
export class CatalogIdentityIndex {
  private readonly exact = new Map<string, CatalogIdentityMatch>();
  private readonly normalized = new Map<string, CatalogIdentityMatch | null>();

  constructor(records: Iterable<CatalogModelRecord>) {
    for (const record of records) {
      for (const identity of modelIdentities(record)) {
        this.exact.set(identity.value.toLowerCase(), { identity, record });
        const key = normalizeModelIdentity(identity.value);
        const current = this.normalized.get(key);
        if (current === undefined) this.normalized.set(key, { identity, record });
        else if (current !== null && current.record.id !== record.id) this.normalized.set(key, null);
      }
    }
  }

  resolve(value: string): CatalogIdentityMatch | undefined {
    const exact = this.exact.get(value.trim().toLowerCase());
    if (exact) return exact;
    return this.normalized.get(normalizeModelIdentity(value)) ?? undefined;
  }

  matchAny(values: readonly string[]): CatalogIdentityMatch | undefined {
    for (const value of values) {
      const match = this.resolve(value);
      if (match) return match;
    }
    return undefined;
  }
}

/** Immutable identity and search index over one catalog snapshot. */
export class ModelCatalogIndex {
  readonly records: readonly CatalogModelRecord[];
  private readonly identities: CatalogIdentityIndex;

  constructor(
    readonly catalog: ModelCatalog,
    readonly searchIndex: CatalogSearchIndexPayload,
  ) {
    if (catalog.schema_version !== searchIndex.catalog_schema_version) {
      throw new Error(
        `Catalog schema v${catalog.schema_version} does not match search index schema v${searchIndex.catalog_schema_version}`,
      );
    }
    if (catalog.updated_at !== searchIndex.updated_at) {
      throw new Error("Catalog and search index timestamps do not match");
    }
    this.records = catalogRecords(catalog);
    this.identities = new CatalogIdentityIndex(this.records);
  }

  get(id: string): CatalogModelRecord | undefined {
    return this.catalog.models[id] ? { ...this.catalog.models[id]!, id } : undefined;
  }

  resolve(value: string): CatalogIdentityMatch | undefined {
    return this.identities.resolve(value);
  }

  matchAny(values: readonly string[]): CatalogIdentityMatch | undefined {
    return this.identities.matchAny(values);
  }

  list(filters: CatalogFilters = {}): CatalogModelRecord[] {
    return filterCatalogRecords(this.records, this.searchIndex, filters);
  }

  /** Active selection candidates, without a default result limit. */
  selection(
    filters: CatalogFilters = {},
    accessible?: ReadonlyMap<string, string | null>,
    evaluatedAt?: string,
    publicCatalog: ModelCatalog = this.catalog,
  ): SelectionFeed {
    const limit = filters.limit ?? null;
    if (limit !== null && (!Number.isSafeInteger(limit) || limit < 0 || limit > 1_000)) {
      throw new RangeError("limit must be an integer between 0 and 1000, or null");
    }
    // Public identities remain usable when the workspace route has a custom name.
    const identities = accessible && filters.id?.length ? this.records.map(record => {
      const publicId = accessible.get(record.id);
      const published = publicId ? publicCatalog.models[publicId] : undefined;
      return published ? { ...record, aliases: [...record.aliases, publicId!, ...published.aliases] } : record;
    }) : this.records;
    let records = filterCatalogRecords(identities, this.searchIndex, {
      status: ["active"], ...filters, tier: [], limit: null,
    }).map(record => this.get(record.id)!);
    const restricted = accessible !== undefined || Boolean(
      filters.id?.length || filters.family?.length || filters.publisher?.length
      || filters.type?.length || filters.task?.length || filters.capability?.length
      || filters.cloud || filters.query?.trim(),
    );
    let catalog = this.catalog;
    if (restricted) {
      if (accessible !== undefined) records = records.filter(record => accessible.has(record.id));
      const canonical = new Map<string, string>();
      const models: ModelCatalog["models"] = {};
      for (const record of records) {
        const id = accessible?.get(record.id) ?? record.id;
        canonical.set(record.id, id);
        if (!models[id]) {
          const known = accessible === undefined || accessible.get(record.id) != null;
          const model = structuredClone(known ? publicCatalog.models[id] ?? record : record);
          if (!known) Object.assign(model, { availability: {}, price: {}, evidence: [], tiers: [] });
          models[id] = model;
        }
      }
      const metadata = structuredClone(this.catalog.selection ?? SelectionMetadataSchema.parse({}));
      metadata.scope = "available";
      metadata.evaluated_at = evaluatedAt ?? this.catalog.updated_at;
      catalog = { ...this.catalog, models };
      classifyTiers(catalog, metadata);
      records = records.map(record => {
        const classified = models[canonical.get(record.id)!]!;
        return { ...record, tiers: classified.tiers ?? [], evidence: classified.evidence ?? [] };
      });
    }
    records = records.filter(record => (filters.tier ?? []).every(tier =>
      record.tiers?.some(membership => membership.tier === tier),
    ));
    return buildSelectionFeed(catalog, limit === null ? records : records.slice(0, limit), accessible);
  }

  search(query: string, limit: number | null = 50): CatalogSearchMatch[] {
    return searchCatalogMatches(this.searchIndex, this.records, query, limit);
  }
}

/** Catalog records with their map keys as ids, in catalog order. */
export function catalogRecords(catalog: ModelCatalog): CatalogModelRecord[] {
  return Object.entries(catalog.models).map(([id, model]) => ({ ...model, id }));
}

export function createModelCatalogIndex(
  catalog: ModelCatalog,
  searchIndex: CatalogSearchIndexPayload,
): ModelCatalogIndex {
  return new ModelCatalogIndex(catalog, searchIndex);
}

/** Join live models to published facts without dropping undocumented live entries. */
export function enrichLiveModels<T>(
  index: ModelCatalogIndex,
  models: readonly T[],
  identities: (model: T) => readonly string[],
): EnrichedLiveModel<T>[] {
  return models.map(live => {
    const published = index.matchAny(identities(live));
    return published ? { live, published } : { live };
  });
}
