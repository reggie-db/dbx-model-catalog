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
        const listed = new Map(services.map(endpoint => [endpoint.name, endpoint]));

        // Gateway-only models: the documented serving endpoint is dropped and the model service is listed.
        const names = new Set(endpoints.map(endpoint => endpoint.name));
        type Deployment = { service_name?: string; endpoint_name?: string; status: string };
        for (const [id, record] of Object.entries(catalog.models) as [string, { aliases: string[]; availability: Record<string, Deployment> }][]) {
          const deployments = Object.values(record.availability);
          if (!deployments.some(item => item.service_name && !item.endpoint_name && item.status !== "retired")) continue;
          const published = new Set(deployments.flatMap(item => (item.endpoint_name ? [item.endpoint_name] : [])));
          for (const alias of record.aliases.filter(alias => alias.startsWith("databricks-") && !published.has(alias))) {
            assert.ok(!names.has(alias), `${alias} is gateway-only and should be dropped`);
          }
          for (const item of deployments) {
            const service = item.service_name && !item.endpoint_name ? listed.get(item.service_name) : undefined;
            if (service) assert.equal(service.match, id, `${service.name} should match ${id}`);
          }
        }

        // Each matched serving endpoint links the listed model service for the same record, including
        // endpoints whose served entity is a legacy name Unity Gateway doesn't list.
        for (const endpoint of endpoints.filter(item => item.kind === "serving_endpoint")) {
          const peers = services.filter(service => endpoint.match !== null && service.match === endpoint.match);
          if (!peers.length) {
            assert.equal(endpoint.model_service, null, endpoint.name);
            continue;
          }
          assert.ok(peers.some(service => service.name === endpoint.model_service), `${endpoint.name} -> ${endpoint.model_service}`);
        }
        const linked = new Map(endpoints.map(endpoint => [endpoint.name, endpoint.model_service]));
        const legacy: [string, string][] = [
          ["databricks-meta-llama-3-3-70b-instruct", "system.ai.meta-llama-3-3-70b-instruct"],
          ["databricks-bge-large-en", "system.ai.bge-large-en"],
        ];
        for (const [endpoint, service] of legacy) {
          if (linked.has(endpoint) && listed.has(service)) assert.equal(linked.get(endpoint), service, endpoint);
        }

        // A model service's explicit function calling wins over its serving endpoint's for the same model.
        for (const endpoint of endpoints.filter(item => item.kind === "serving_endpoint" && item.match)) {
          const service = services.find(item => item.match === endpoint.match && item.function_calling !== null);
          if (service) assert.equal(endpoint.tools, service.function_calling, endpoint.name);
        }

        sameAcrossLanguages(
          language,
          "live inventory",
          endpoints.map(endpoint => [endpoint.name, endpoint.kind, endpoint.match, endpoint.tools, endpoint.model_service]),
        );
      });
    });
  },
);
