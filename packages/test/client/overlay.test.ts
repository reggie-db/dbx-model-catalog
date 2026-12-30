import assert from "node:assert/strict";
import { describe, it } from "bun:test";
import { duet } from "pyduet";
import { overlay } from "./contracts.js";
import { fixture, fixtureCases, hasFixture, plain, pythonContract, pythonRuntime, sameAcrossLanguages } from "./support.js";

// Goldens are written by the Python reference implementation; see fixtures/workspace-overlay/README.md.
const publicCatalog = fixture("public-catalog.json");
const publicIndex = fixture("public-search-index.json");
const listing = (name: string) =>
  hasFixture(`cases/${name}/serving-endpoints.json`) ? fixture(`cases/${name}/serving-endpoints.json`) : null;

duet(
  "overlay",
  { javascript: overlay, python: pythonContract("overlay_contract.py"), runtime: pythonRuntime },
  (implementation, language) => {
    const {
      buildEffectiveCatalog,
      buildEffectiveSearchIndex,
      normalizeServingEndpoints,
      publicSearchIndex,
      workspaceQueries,
    } = implementation;

    describe(`workspace overlay goldens (${language})`, () => {
      it("public search index", async () => {
        assert.deepEqual(plain(await publicSearchIndex(publicCatalog, publicIndex)), plain(publicIndex));
      });

      for (const name of fixtureCases) {
        it(`${name}: normalization, effective catalog, search index, and queries`, async () => {
          const directory = `cases/${name}/`;
          const { refresh, search, filters, resolve, routes } = fixture(`${directory}case.json`);
          const raw = listing(name);
          if (raw !== null) {
            assert.deepEqual(plain(await normalizeServingEndpoints(raw)), plain(fixture(`${directory}expected-endpoints.json`)));
          }
          assert.deepEqual(
            plain(await buildEffectiveCatalog(publicCatalog, raw, refresh)),
            plain(fixture(`${directory}expected-effective-catalog.json`)),
          );
          assert.deepEqual(
            plain(await buildEffectiveSearchIndex(publicCatalog, publicIndex, raw, refresh)),
            plain(fixture(`${directory}expected-search-index.json`)),
          );
          const { status, ...queries } = await workspaceQueries(publicCatalog, publicIndex, raw, refresh, {
            search,
            filters,
            resolve,
            ...(routes ? { routes } : {}),
          });
          assert.deepEqual(queries, fixture(`${directory}expected-queries.json`));
          // A served overlay is freshly fetched, so a fixture's stale state reads as current.
          assert.equal(status, refresh.status === "stale" ? "current" : refresh.status);
        });
      }
    });

    describe(`effective overlay rules (${language})`, () => {
      it("an empty overlay is the public catalog with no endpoints", async () => {
        const effective = await buildEffectiveCatalog(publicCatalog, null);
        assert.deepEqual(plain(effective.catalog), plain(publicCatalog));
        assert.deepEqual(effective.endpoints, {});
        assert.equal(effective.workspace.status, "disabled");
      });

      it("non-matching identities never fall back to fuzzy matching", async () => {
        const effective = await buildEffectiveCatalog(publicCatalog, {
          endpoints: [{ name: "claude-sonet-4-5" }, { name: "gpt-5-22" }],
        });
        assert.ok(Object.values(effective.endpoints).every(endpoint => endpoint.match == null));
      });

      it("absent capabilities stay unknown and sparse records invent no facts", async () => {
        const effective = await buildEffectiveCatalog(publicCatalog, {
          endpoints: [{ name: "private-model", task: "llm/v1/chat" }],
        });
        const record = effective.catalog.models["private-model"]!;
        assert.equal(record.capabilities.tools ?? null, null);
        assert.deepEqual([record.publisher, record.limits, record.retirement].map(value => value ?? null), [null, null, null]);
        const { fields } = effective.endpoints["private-model"]!;
        assert.equal("capabilities.tools" in fields, false);
        assert.equal(fields["capabilities.web_search"], "placeholder");
        assert.equal(fields.status, "placeholder");
        assert.equal(fields.type, "workspace");
      });

      it("live values override and omitted fields keep the public value and sources", async () => {
        const effective = await buildEffectiveCatalog(publicCatalog, listing("foundation"));
        const claude = effective.catalog.models["databricks-claude-sonnet-4-5"]!;
        const publicClaude = publicCatalog.models["databricks-claude-sonnet-4-5"];
        const { fields } = effective.endpoints["databricks-claude-sonnet-4-5"]!;
        assert.equal(claude.name, "Claude Sonnet 4.5");
        assert.notEqual(claude.name, publicClaude.name);
        assert.equal(fields.name, "workspace");
        assert.equal("name" in claude.sources, false);
        assert.deepEqual(plain(claude.limits), plain(publicClaude.limits));
        assert.deepEqual(plain(claude.sources.limits), plain(publicClaude.sources.limits));
        assert.equal(effective.catalog.models["databricks-gemini-3-pro-image"]?.type, "image");
        assert.equal(effective.endpoints["databricks-gemini-3-pro-image"]?.fields["capabilities.tools"], "public");
      });

      it("an unmatched endpoint without a mapped task gets no record", async () => {
        const custom = listing("custom");
        const effective = await buildEffectiveCatalog(publicCatalog, custom);
        const detector = effective.endpoints["lensiq-detector"]!;
        assert.equal(detector.type ?? null, null);
        assert.deepEqual(detector.fields, {});
        assert.equal("lensiq-detector" in effective.catalog.models, false);
        assert.equal(effective.catalog.models["support-agent"]?.type, "chat");
        const index = await buildEffectiveSearchIndex(publicCatalog, publicIndex, custom);
        assert.equal(index.documents.some(document => document.id === "lensiq-detector"), false);
        const onlyUntyped = await buildEffectiveCatalog(publicCatalog, { endpoints: [{ name: "lensiq-detector" }] });
        assert.deepEqual(plain(onlyUntyped.catalog), plain(publicCatalog));
        assert.deepEqual(Object.keys(onlyUntyped.endpoints), ["lensiq-detector"]);
      });

      it("a combined live listing builds the same overlay in both languages", async () => {
        const combined = {
          endpoints: [
            ...fixtureCases.flatMap(name => listing(name)?.endpoints ?? []),
            { name: "  spaced-endpoint  ", task: "llm/v1/embeddings", tags: [{ key: "displayName", value: " Spaced " }] },
            {
              name: "gte-pt",
              capabilities: { function_calling: false },
              config: {
                served_entities: [{
                  entity_name: "system.ai.gte-large-en",
                  foundation_model: {
                    name: "system.ai.gte-large-en",
                    model_class: "GTE Large",
                    ai_gateway_model_profile: { quality: 3, cost: 1 },
                  },
                }],
              },
            },
            { name: "databricks-gpt-5-2", description: "Live GPT", capabilities: { function_calling: false } },
          ],
        };
        const refresh = { status: "current", persistent: false } as const;
        const search = ["gpt", "gte large", "spaced", "claude sonnet 4.5", "mistral large"];
        const queries = await workspaceQueries(publicCatalog, publicIndex, combined, refresh, {
          search,
          filters: [{ type: ["embedding"], limit: null }],
          resolve: ["system.ai.gte-large-en", "spaced-endpoint"],
        });
        sameAcrossLanguages(language, "combined overlay", {
          endpoints: plain(await normalizeServingEndpoints(combined)),
          effective: plain(await buildEffectiveCatalog(publicCatalog, combined, refresh)),
          searchIndex: plain(await buildEffectiveSearchIndex(publicCatalog, publicIndex, combined, refresh)),
          queries,
        });
      });
    });
  },
);
