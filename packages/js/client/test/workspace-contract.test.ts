import { expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { z } from "zod";
import {
  EFFECTIVE_MODEL_CATALOG_JSON_SCHEMA,
  SERVING_ENDPOINTS_RESPONSE_JSON_SCHEMA,
} from "../src/_generated/json-schema.js";
import { WORKSPACE_OVERLAY_RULES } from "../src/_generated/workspace-rules.js";
import { parseCatalogSearchIndex, parseModelCatalog } from "../src/validation.js";

type JsonSchemaInput = Parameters<typeof z.fromJSONSchema>[0];

const fixtures = new URL("../../../../fixtures/workspace-overlay/", import.meta.url);
const rulesUrl = new URL(
  "../../../py/core/src/dbx_model_catalog/schema/workspace-overlay-rules.json",
  import.meta.url,
);
const cases = readdirSync(new URL("cases/", fixtures));
const effectiveSchema = z.fromJSONSchema(
  EFFECTIVE_MODEL_CATALOG_JSON_SCHEMA as unknown as JsonSchemaInput,
);
const servingEndpointsSchema = z.fromJSONSchema(
  SERVING_ENDPOINTS_RESPONSE_JSON_SCHEMA as unknown as JsonSchemaInput,
);

const json = (path: string): Promise<unknown> => Bun.file(new URL(path, fixtures)).json();
const exists = (path: string): Promise<boolean> => Bun.file(new URL(path, fixtures)).exists();

test("generated workspace rules match the Python-owned table", async () => {
  expect(WORKSPACE_OVERLAY_RULES).toEqual(await Bun.file(rulesUrl).json());
});

test("shared workspace fixtures satisfy the generated contracts", async () => {
  expect(cases.length).toBeGreaterThanOrEqual(6);
  parseModelCatalog(await json("public-catalog.json"));
  parseCatalogSearchIndex(await json("public-search-index.json"));
  for (const name of cases) {
    if (await exists(`cases/${name}/serving-endpoints.json`)) {
      servingEndpointsSchema.parse(await json(`cases/${name}/serving-endpoints.json`));
    }
    const effective = effectiveSchema.parse(
      await json(`cases/${name}/expected-effective-catalog.json`),
    ) as { catalog: unknown };
    parseModelCatalog(effective.catalog);
    parseCatalogSearchIndex(await json(`cases/${name}/expected-search-index.json`));
  }
});
