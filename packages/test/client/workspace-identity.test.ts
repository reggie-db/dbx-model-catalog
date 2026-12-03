import assert from "node:assert/strict";
import { describe, it } from "bun:test";
import { polygotTest } from "@dbx-model-catalog/test-harness/polyglot";
import { workspace } from "./contracts.js";
import { Language, fixture } from "./support.js";

await polygotTest(
  async () => ({ workspace }),
  "workspace",
  (implementation, language) => {
    const { principalIdentity, workspaceIdentity } = implementation;

    describe(`workspace identity (${language})`, () => {
      it("AWS host falls back to the normalized host", () => {
        assert.equal(workspaceIdentity("https://fevm-x.cloud.databricks.com"), "host:fevm-x.cloud.databricks.com");
      });

      it("Azure and GCP hosts yield the workspace id", () => {
        assert.equal(workspaceIdentity("adb-123.4.azuredatabricks.net"), "id:123");
        assert.equal(workspaceIdentity("HTTPS://ADB-123.4.AzureDatabricks.net/"), "id:123");
        assert.equal(workspaceIdentity("123.4.gcp.databricks.com"), "id:123");
      });

      it("o query parameter yields the workspace id", () => {
        assert.equal(workspaceIdentity("https://fevm-x.cloud.databricks.com/?o=456"), "id:456");
      });

      it("org id header takes precedence, matched case-insensitively", () => {
        assert.equal(
          workspaceIdentity("https://adb-123.4.azuredatabricks.net/?o=456", { "X-DATABRICKS-ORG-ID": "999" }),
          "id:999",
        );
      });

      it("workspace id header sent by the modern SDK yields the workspace id", () => {
        assert.equal(
          workspaceIdentity("https://fevm-x.cloud.databricks.com/?o=456", { "X-Databricks-Workspace-Id": "246" }),
          "id:246",
        );
        assert.equal(
          workspaceIdentity("fevm-x.cloud.databricks.com", {
            "x-databricks-workspace-id": "246",
            "X-Databricks-Org-Id": "777",
          }),
          "id:777",
        );
      });

      it("bare host and URL normalize identically; non-root paths are kept", () => {
        assert.equal(workspaceIdentity("https://FEVM-X.cloud.databricks.com/"), workspaceIdentity("fevm-x.cloud.databricks.com"));
        assert.equal(workspaceIdentity("https://Proxy.example.com/dbx/ws1/"), "host:proxy.example.com/dbx/ws1");
      });

      it("matches every shared workspace-identity fixture case", () => {
        for (const { host, headers, expected } of fixture("workspace-identity.json").cases) {
          assert.equal(workspaceIdentity(host, headers), expected, host);
        }
      });
    });

    describe(`principal identity (${language})`, () => {
      it("prefers the SCIM id, then userName", () => {
        assert.equal(principalIdentity({ id: "42", userName: "a@example.com" }), "42");
        assert.equal(principalIdentity({ userName: " a@example.com " }), "a@example.com");
        assert.equal(principalIdentity({}), null);
        assert.equal(principalIdentity(null), null);
      });
    });
  },
  { identifiers: { [Language.Python]: "dbx_model_catalog.workspace" } },
);
