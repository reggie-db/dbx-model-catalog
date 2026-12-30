import { z } from "zod";
import {
  CATALOG_SEARCH_INDEX_JSON_SCHEMA,
  MODEL_CATALOG_JSON_SCHEMA,
  SELECTION_FEED_JSON_SCHEMA,
} from "./_generated/json-schema.js";
import type {
  AveragePrice,
  Capabilities,
  CatalogFilters,
  CatalogModel,
  CatalogModelRecord,
  CatalogSearchIndexPayload,
  EffectiveModelCatalog,
  Latency,
  ModelCatalog,
  Tier,
  TierDefinition,
  TierMembership,
  Price,
  Rankings,
  Rankings1,
  RateLimits,
  SelectionFeed,
  SelectionModel,
  SelectionMetadata,
  ModelService,
  ServingEndpoint,
  ServingEndpointsResponse,
  Status,
  WorkspaceRefresh,
} from "./_generated/schemas.js";

type JsonSchemaInput = Parameters<typeof z.fromJSONSchema>[0];
type ModelCatalogDefinition = keyof typeof MODEL_CATALOG_JSON_SCHEMA.$defs;

function modelCatalogDefinitionSchema<T>(definition: ModelCatalogDefinition): z.ZodType<T> {
  return z.fromJSONSchema({
    ...MODEL_CATALOG_JSON_SCHEMA.$defs[definition],
    $defs: MODEL_CATALOG_JSON_SCHEMA.$defs,
  } as unknown as JsonSchemaInput) as z.ZodType<T>;
}

/** Runtime schema for catalog query options used by the CLI. */
export const CatalogFiltersSchema = modelCatalogDefinitionSchema<CatalogFilters>("CatalogFilters");

/** Runtime schema for the complete published model catalog. */
export const ModelCatalogSchema = z.fromJSONSchema(
  MODEL_CATALOG_JSON_SCHEMA as unknown as JsonSchemaInput,
) as z.ZodType<ModelCatalog>;

/** Runtime schema for the published catalog search index. */
export const CatalogSearchIndexSchema = z.fromJSONSchema(
  CATALOG_SEARCH_INDEX_JSON_SCHEMA as unknown as JsonSchemaInput,
) as z.ZodType<CatalogSearchIndexPayload>;

/** Task objectives with per-tier descriptions and use cases from the Python-owned contract. */
export const TierSchema = modelCatalogDefinitionSchema<Tier>("Tier");

/** A tier's purpose, task patterns, reproducible rule, and missing-evidence fallback. */
export const TierDefinitionSchema = modelCatalogDefinitionSchema<TierDefinition>("TierDefinition");

/** Membership reason and supporting evidence; inspect measured, stale, or fallback basis. */
export const TierMembershipSchema = modelCatalogDefinitionSchema<TierMembership>("TierMembership");

/** Runtime schema for the published selection feed. */
export const SelectionFeedSchema = z.fromJSONSchema(
  SELECTION_FEED_JSON_SCHEMA as unknown as JsonSchemaInput,
) as z.ZodType<SelectionFeed>;

/** Runtime schema for the catalog-owned selection projection. */
export const SelectionModelSchema = modelCatalogDefinitionSchema<SelectionModel>("SelectionModel");
export const SelectionMetadataSchema = modelCatalogDefinitionSchema<SelectionMetadata>("SelectionMetadata");

/** Runtime schema for one catalog model without its map key. */
export const CatalogModelSchema = modelCatalogDefinitionSchema<CatalogModel>("CatalogModel");

/** Runtime schema for one catalog model with its stable id. */
export const CatalogModelRecordSchema =
  modelCatalogDefinitionSchema<CatalogModelRecord>("CatalogModelRecord");

/** Runtime schema for catalog-owned model capabilities. */
export const CatalogCapabilitiesSchema =
  modelCatalogDefinitionSchema<Capabilities>("Capabilities");

/** Runtime schema for catalog-owned pay-per-token rate limits. */
export const CatalogRateLimitsSchema = modelCatalogDefinitionSchema<RateLimits>("RateLimits");

/** Runtime schema for catalog-owned latency measurements and score. */
export const CatalogLatencySchema = modelCatalogDefinitionSchema<Latency>("Latency");

/** Runtime schema for one catalog-owned cloud and currency price. */
export const CatalogPriceSchema = modelCatalogDefinitionSchema<Price>("Price");

/** Runtime schema for one catalog-owned normalized currency price. */
export const CatalogAveragePriceSchema =
  modelCatalogDefinitionSchema<AveragePrice>("AveragePrice");

/** Runtime schema for a preference-rating ranking. */
export const CatalogPreferenceRankingSchema =
  modelCatalogDefinitionSchema<Rankings>("Rankings");

/** Runtime schema for a scored-evaluation ranking. */
export const CatalogScoreRankingSchema = modelCatalogDefinitionSchema<Rankings1>("Rankings1");

/** Runtime schema for either catalog ranking representation. */
export const CatalogRankingSchema = z.union([
  CatalogPreferenceRankingSchema,
  CatalogScoreRankingSchema,
]);

/** Runtime schema for a catalog model lifecycle status. */
export const CatalogStatusSchema = modelCatalogDefinitionSchema<Status>("Status");

/** Runtime schema for a workspace-effective catalog (public catalog plus accessible endpoints). */
export const EffectiveModelCatalogSchema =
  modelCatalogDefinitionSchema<EffectiveModelCatalog>("EffectiveModelCatalog");

/** Runtime schema for workspace overlay refresh state. */
export const WorkspaceRefreshSchema = modelCatalogDefinitionSchema<WorkspaceRefresh>("WorkspaceRefresh");

/** Runtime schema for a raw `GET /api/2.0/serving-endpoints` response; unknown members are ignored. */
export const ServingEndpointsResponseSchema =
  modelCatalogDefinitionSchema<ServingEndpointsResponse>("ServingEndpointsResponse");

/** Runtime schema for one raw serving endpoint. */
export const ServingEndpointSchema = modelCatalogDefinitionSchema<ServingEndpoint>("ServingEndpoint");

/** Runtime schema for one raw Unity Gateway model service. */
export const ModelServiceSchema = modelCatalogDefinitionSchema<ModelService>("ModelService");

/** Validate an untrusted catalog payload against the Python-owned contract. */
export function parseModelCatalog(value: unknown): ModelCatalog {
  return ModelCatalogSchema.parse(value);
}

/** Validate an untrusted search-index payload against the Python-owned contract. */
export function parseCatalogSearchIndex(value: unknown): CatalogSearchIndexPayload {
  return CatalogSearchIndexSchema.parse(value);
}

/** Validate a selection feed against the Python-owned contract. */
export function parseSelectionFeed(value: unknown): SelectionFeed {
  return SelectionFeedSchema.parse(value);
}

/** Validate one untrusted catalog model record. */
export function parseCatalogModelRecord(value: unknown): CatalogModelRecord {
  return CatalogModelRecordSchema.parse(value);
}

/** Validate an untrusted effective catalog payload. */
export function parseEffectiveModelCatalog(value: unknown): EffectiveModelCatalog {
  return EffectiveModelCatalogSchema.parse(value);
}

/** Validate a raw Serving Endpoints listing. */
export function parseServingEndpointsResponse(value: unknown): ServingEndpointsResponse {
  return ServingEndpointsResponseSchema.parse(value ?? {});
}

/** Validate one raw serving endpoint. */
export function parseServingEndpoint(value: unknown): ServingEndpoint {
  return ServingEndpointSchema.parse(value);
}

/** Validate one raw Unity Gateway model service. */
export function parseModelService(value: unknown): ModelService {
  return ModelServiceSchema.parse(value);
}
