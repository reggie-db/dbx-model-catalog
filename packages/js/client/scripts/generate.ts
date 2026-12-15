import { fileURLToPath } from 'node:url';

const serverRoot = fileURLToPath(
  new URL('../../../py/server', import.meta.url),
);
const catalogPath = fileURLToPath(
  new URL('../../web/catalog.json', import.meta.url),
);
process.env.DBX_MODEL_CATALOG_PATH ??= catalogPath;
const { generateProject } = await import('pynect');
const result = await generateProject({ root: serverRoot });
const catalogSchema = Bun.spawnSync([
  'uv', 'run', '--project', serverRoot, 'python', '-c',
  'import json; from dbx_model_catalog.models import ModelCatalog; print(json.dumps(ModelCatalog.model_json_schema(), indent=2))',
]);
if (catalogSchema.exitCode !== 0) {
  throw new Error(`Catalog schema generation failed: ${catalogSchema.stderr.toString()}`);
}
await Bun.write(
  new URL('../../../py/core/src/dbx_model_catalog/schema/model-catalog.schema.json', import.meta.url),
  catalogSchema.stdout,
);
const asyncApiPath = new URL('../src/_generated/asyncapi.json', import.meta.url);
const asyncApi = (await Bun.file(asyncApiPath).json()) as {
  components?: { schemas?: Record<string, unknown> };
};
const schemas = asyncApi.components?.schemas;
if (
  !schemas?.ModelCatalog ||
  !schemas.SelectionFeed ||
  !schemas.CatalogSearchIndexPayload ||
  !schemas.EffectiveModelCatalog ||
  !schemas.ServingEndpointsResponse
) {
  throw new Error('Generated AsyncAPI is missing catalog schemas');
}
const rewriteReferences = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(rewriteReferences);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      // Pydantic marks optional members `default: null`; zod would materialize those nulls,
      // while published payloads (and Python) omit unknown members.
      .filter(([key, nested]) => !(key === 'default' && nested === null))
      .map(([key, nested]) => [
        key,
        key === '$ref' && typeof nested === 'string'
          ? nested.replace('#/components/schemas/', '#/$defs/')
          : rewriteReferences(nested),
      ]),
  );
};
const schemaDocument = (name: string) => ({
  ...(rewriteReferences(schemas[name]) as Record<string, unknown>),
  $defs: rewriteReferences(schemas),
});
await Bun.write(
  new URL('../src/_generated/json-schema.ts', import.meta.url),
  '// Generated from the Python-owned AsyncAPI contract. Do not edit.\n' +
    `export const MODEL_CATALOG_JSON_SCHEMA = ${JSON.stringify(schemaDocument('ModelCatalog'))} as const;\n` +
    `export const SELECTION_FEED_JSON_SCHEMA = ${JSON.stringify(schemaDocument('SelectionFeed'))} as const;\n` +
    `export const CATALOG_SEARCH_INDEX_JSON_SCHEMA = ${JSON.stringify(schemaDocument('CatalogSearchIndexPayload'))} as const;\n` +
    `export const EFFECTIVE_MODEL_CATALOG_JSON_SCHEMA = ${JSON.stringify(schemaDocument('EffectiveModelCatalog'))} as const;\n` +
    `export const SERVING_ENDPOINTS_RESPONSE_JSON_SCHEMA = ${JSON.stringify(schemaDocument('ServingEndpointsResponse'))} as const;\n`,
);
const rules = await Bun.file(
  new URL(
    '../../../py/core/src/dbx_model_catalog/schema/workspace-overlay-rules.json',
    import.meta.url,
  ),
).json();
await Bun.write(
  new URL('../src/_generated/workspace-rules.ts', import.meta.url),
  '// Generated from the Python-owned workspace overlay rules. Do not edit.\n' +
    `export const WORKSPACE_OVERLAY_RULES = ${JSON.stringify(rules, null, 2)} as const;\n`,
);
const catalog = (await Bun.file(catalogPath).json()) as {
  schema_version?: unknown;
};
const selectionRules = await Bun.file(
  new URL('../../../py/core/src/dbx_model_catalog/schema/selection-rules.json', import.meta.url),
).json();
await Bun.write(
  new URL('../src/_generated/selection-rules.ts', import.meta.url),
  '// Generated from the Python-owned selection rules. Do not edit.\n' +
    `export const SELECTION_RULES = ${JSON.stringify(selectionRules, null, 2)} as const;\n`,
);
if (!Number.isInteger(catalog.schema_version) || Number(catalog.schema_version) < 1) {
  throw new Error(`Invalid catalog schema_version: ${catalog.schema_version}`);
}
const schemaVersion = Number(catalog.schema_version);
const publishedRootUrl =
  'https://raw.githubusercontent.com/reggie-db/dbx-model-catalog/main/packages/js/web';
await Bun.write(
  new URL('../src/_generated/published.ts', import.meta.url),
  `export const PUBLISHED_CATALOG_SCHEMA_VERSION = ${schemaVersion} as const;\n` +
    `export const PUBLISHED_CATALOG_ROOT_URL = ${JSON.stringify(publishedRootUrl)};\n` +
    'export const PUBLISHED_CATALOG_INDEX_URL = `${PUBLISHED_CATALOG_ROOT_URL}/catalog/index.json`;\n' +
    'export const PUBLISHED_CATALOG_SCHEMA_URL = `${PUBLISHED_CATALOG_ROOT_URL}/catalog/v${PUBLISHED_CATALOG_SCHEMA_VERSION}`;\n' +
    'export const PUBLISHED_CATALOG_URL = `${PUBLISHED_CATALOG_SCHEMA_URL}/catalog.json`;\n' +
    'export const PUBLISHED_CATALOG_SEARCH_INDEX_URL = `${PUBLISHED_CATALOG_SCHEMA_URL}/search-index.json`;\n' +
    'export const PUBLISHED_CATALOG_DATABASE_URL = `${PUBLISHED_CATALOG_SCHEMA_URL}/catalog.sqlite`;\n' +
    'export const PUBLISHED_CATALOG_SELECTION_URL = `${PUBLISHED_CATALOG_SCHEMA_URL}/selection.json`;\n',
);

process.stdout.write(`Generated ${result.channels} channel(s) in ${result.outDir}\n`);
