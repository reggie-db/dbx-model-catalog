import assert from "node:assert/strict";
import { describe, it } from "bun:test";
import { polygotTest } from "@dbx-model-catalog/test-harness/polyglot";
import { identity } from "./contracts.js";
import { Language } from "./support.js";

await polygotTest(
  async () => ({ identity }),
  "identity",
  (implementation, language) => {
    const { modelProviderFamily, normalizeModelIdentity } = implementation;

    describe(`model identity (${language})`, () => {
      it("normalizes routing identities independently of catalog lineage", () => {
        assert.equal(normalizeModelIdentity("system.ai.databricks-gpt-6.1-sol"), "gpt-6-1-sol");
        assert.equal(normalizeModelIdentity("  Databricks-Claude-Sonnet4.5 "), "claude-sonnet-4-5");
      });

      it("derives the provider family from identity tokens", () => {
        assert.equal(modelProviderFamily("openai/gpt-6.1-sol"), "gpt");
        assert.equal(modelProviderFamily("anthropic/claude-sonnet-4-6"), "claude");
        assert.equal(modelProviderFamily("workspace-custom-model") ?? null, null);
      });
    });
  },
  { identifiers: { [Language.Python]: "dbx_model_catalog.identity" } },
);
