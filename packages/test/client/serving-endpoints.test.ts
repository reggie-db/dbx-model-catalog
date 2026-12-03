import assert from "node:assert/strict";
import { describe, it } from "bun:test";
import { duet } from "pyduet";
import { servingEndpoints } from "./contracts.js";
import { fixture, plain, pythonRuntime } from "./support.js";

duet(
  "servingEndpoints",
  { javascript: servingEndpoints, python: "dbx_model_catalog.serving_endpoints", runtime: pythonRuntime },
  (implementation, language) => {
    const { endpointIdentityCandidates, normalizeServingEndpoints } = implementation;

    describe(`Serving Endpoints normalization (${language})`, () => {
      it("identity candidates are exact and ordered", async () => {
        const [raw] = fixture("cases/external/serving-endpoints.json").endpoints;
        assert.deepEqual((await endpointIdentityCandidates(raw)).map(({ kind, value }) => [kind, value]), [
          ["endpoint_name", "team-openai-gpt"],
          ["external_model", "gpt-5.2"],
          ["external_model", "openai/gpt-5.2"],
        ]);
      });

      it("absent capabilities stay unknown rather than false", async () => {
        const [endpoint] = await normalizeServingEndpoints({ endpoints: [{ name: "private-model", task: "llm/v1/chat" }] });
        assert.deepEqual(plain(endpoint?.capabilities), {});
        assert.equal(endpoint?.type, "chat");
      });

      it("explicit capabilities are kept as listed", async () => {
        const endpoints = await normalizeServingEndpoints({
          endpoints: [{ name: "b", capabilities: { function_calling: false } }, { name: "a" }],
        });
        assert.deepEqual(endpoints.map(endpoint => endpoint.name).sort(), ["a", "b"]);
        assert.equal(endpoints.find(endpoint => endpoint.name === "b")?.capabilities.function_calling, false);
      });
    });
  },
);
