import assert from "node:assert/strict";
import { describe, it } from "bun:test";
import { duet } from "pyduet";
import { liveWorkspace } from "./contracts.js";
import { published, pythonContract, pythonRuntime, sameAcrossLanguages } from "./support.js";

// Live workspace tests. Bun loads the repository `.env` into the environment, so the Databricks
// CLI subprocess sees any DATABRICKS_CONFIG_PROFILE or host and token settings it holds; otherwise
// the CLI uses ambient authentication. `databricks auth token` runs once, and its token and host
// are shared by both languages. DBX_MODEL_CATALOG_LIVE_TESTS (the release script's `liveTests`
// option) selects the mode: unset skips when the CLI is missing or yields no token, `true`
// requires the live tests, and `false` skips them. `bun run release` sets `true` unless
// --no-live-tests.
function cli(args: string[]): unknown {
  try {
    const result = Bun.spawnSync(["databricks", ...args, "-o", "json"], { stdout: "pipe", stderr: "ignore", timeout: 60_000 });
    return result.exitCode === 0 ? JSON.parse(result.stdout.toString()) : undefined;
  } catch {
    return undefined;
  }
}

const mode = process.env.DBX_MODEL_CATALOG_LIVE_TESTS?.trim().toLowerCase();
const required = mode === "true" || mode === "1";
const disabled = mode === "false" || mode === "0";

function liveConnection(): { host: string; headers: Record<string, string> } | undefined {
  if (disabled) return undefined;
  const token = cli(["auth", "token"]) as { access_token?: string } | undefined;
  if (!token?.access_token) return undefined;
  const described = cli(["auth", "describe"]) as { details?: { host?: string } } | undefined;
  const host = described?.details?.host;
  return host ? { host, headers: { Authorization: `Bearer ${token.access_token}` } } : undefined;
}

const connection = liveConnection();

if (required && !connection) {
  describe("live workspace", () => {
    it("requires Databricks CLI authentication", () => {
      assert.fail(
        "DBX_MODEL_CATALOG_LIVE_TESTS=true, but `databricks auth token` and `databricks auth describe` returned "
          + "no token and host. Set DATABRICKS_CONFIG_PROFILE (for example in .env) to a profile with valid auth, "
          + "or pass --no-live-tests to the release.",
      );
    });
  });
}
const catalog = published("catalog.json");
const searchIndex = published("search-index.json");

duet(
  "liveWorkspace",
  { javascript: liveWorkspace, python: pythonContract("live_workspace_contract.py"), runtime: pythonRuntime },
  (implementation, language) => {
    describe.skipIf(!connection)(`live workspace (${language})`, () => {
      it("lists serving endpoints and Unity Gateway model services and merges them", async () => {
        const { status, error, endpoints } = await implementation.inventory(catalog, searchIndex, connection!);
        assert.equal(status, "current", error ?? undefined);
        const services = endpoints.filter(endpoint => endpoint.kind === "model_service");
        assert.ok(endpoints.some(endpoint => endpoint.kind === "serving_endpoint"), "no serving endpoints listed");
        assert.ok(services.length > 0, "no Unity Gateway model services listed in system.ai");
        assert.ok(services.every(endpoint => endpoint.name.startsWith("system.ai.")));

        // Every published gateway-only model the workspace lists as a service is accessible by that name.
        const listed = new Map(services.map(endpoint => [endpoint.name, endpoint]));
        for (const [id, record] of Object.entries(catalog.models) as [string, { availability: Record<string, { unity_gateway?: { required: boolean; model: string } }> }][]) {
          for (const access of Object.values(record.availability)) {
            const service = access.unity_gateway?.required ? listed.get(access.unity_gateway.model) : undefined;
            if (service) assert.equal(service.match, id, `${service.name} should match ${id}`);
          }
        }

        // A model service's explicit function calling wins over its serving endpoint's for the same model.
        for (const endpoint of endpoints.filter(item => item.kind === "serving_endpoint" && item.match)) {
          const service = services.find(item => item.match === endpoint.match && item.function_calling !== null);
          if (service) assert.equal(endpoint.tools, service.function_calling, endpoint.name);
        }

        sameAcrossLanguages(
          language,
          "live inventory",
          endpoints.map(endpoint => [endpoint.name, endpoint.kind, endpoint.match, endpoint.tools]),
        );
      });
    });
  },
);
