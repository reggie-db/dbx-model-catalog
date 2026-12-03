import assert from "node:assert/strict";
import { describe, it } from "bun:test";
import { duet } from "pyduet";
import { identity } from "./contracts.js";
import { pythonRuntime } from "./support.js";

duet(
  "identity",
  { javascript: identity, python: "dbx_model_catalog.identity", runtime: pythonRuntime },
  (implementation, language) => {
    const { modelProviderFamily, normalizeModelIdentity } = implementation;

    describe(`model identity (${language})`, () => {
      it("normalizes routing identities independently of catalog lineage", async () => {
        assert.equal(await normalizeModelIdentity("system.ai.databricks-gpt-6.1-sol"), "gpt-6-1-sol");
        assert.equal(await normalizeModelIdentity("  Databricks-Claude-Sonnet4.5 "), "claude-sonnet-4-5");
      });

      it("derives the provider family from identity tokens", async () => {
        assert.equal(await modelProviderFamily("openai/gpt-6.1-sol"), "gpt");
        assert.equal(await modelProviderFamily("anthropic/claude-sonnet-4-6"), "claude");
        assert.equal((await modelProviderFamily("workspace-custom-model")) ?? null, null);
      });
    });
  },
);
