import assert from "node:assert/strict";
import { describe, it } from "bun:test";
import { polygotTest } from "@dbx-model-catalog/test-harness/polyglot";
import { servingEndpoints } from "./contracts.js";
import { Language, fixture, plain } from "./support.js";

await polygotTest(
  async () => ({ servingEndpoints }),
  "servingEndpoints",
  (implementation, language) => {
    const { endpointIdentityCandidates, normalizeServingEndpoints } = implementation;

    describe(`Serving Endpoints normalization (${language})`, () => {
      it("identity candidates are exact and ordered", () => {
        const [raw] = fixture("cases/external/serving-endpoints.json").endpoints;
        assert.deepEqual(endpointIdentityCandidates(raw).map(({ kind, value }) => [kind, value]), [
          ["endpoint_name", "team-openai-gpt"],
          ["external_model", "gpt-5.2"],
          ["external_model", "openai/gpt-5.2"],
        ]);
      });

      it("absent capabilities stay unknown rather than false", () => {
        const [endpoint] = normalizeServingEndpoints({ endpoints: [{ name: "private-model", task: "llm/v1/chat" }] });
        assert.deepEqual(plain(endpoint?.capabilities), {});
        assert.equal(endpoint?.type, "chat");
      });

      it("explicit capabilities are kept as listed", () => {
        const endpoints = normalizeServingEndpoints({
          endpoints: [{ name: "b", capabilities: { function_calling: false } }, { name: "a" }],
        });
        assert.deepEqual(endpoints.map(endpoint => endpoint.name).sort(), ["a", "b"]);
        assert.equal(endpoints.find(endpoint => endpoint.name === "b")?.capabilities.function_calling, false);
      });
    });
  },
  { identifiers: { [Language.Python]: "dbx_model_catalog.serving_endpoints" } },
);
