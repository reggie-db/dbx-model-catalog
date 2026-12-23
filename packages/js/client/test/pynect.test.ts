import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { createModelCatalogClient } from "../src/index.js";

// `uv run` first builds the server environment in a fresh checkout.
const SERVER_START_TIMEOUT_MS = 120_000;
const workspaceRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const catalogPath = fileURLToPath(new URL("../../web/catalog.json", import.meta.url));
const unpublished = await Bun.file(
  new URL("../../../../fixtures/workspace-overlay/cases/unpublished/serving-endpoints.json", import.meta.url),
).json();

test("a ws:// source pulls the catalog from the Python server into the local client", async () => {
  const reservation = Bun.serve({
    port: 0,
    fetch: () => new Response(null, { status: 503 }),
  });
  const port = reservation.port;
  await reservation.stop(true);
  if (port === undefined) throw new Error("Could not reserve a demo server port");
  const server = Bun.spawn(
    [
      "uv",
      "run",
      "--project",
      "packages/py/server",
      "uvicorn",
      "dbx_model_catalog_server.app:app",
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
    ],
    {
      cwd: workspaceRoot,
      env: { ...process.env, DBX_MODEL_CATALOG_PATH: catalogPath },
      stderr: "ignore",
      stdout: "ignore",
    },
  );

  try {
    await waitForHealth(port, server);
    const baseUrl = `ws://127.0.0.1:${port}`;
    const local = await createModelCatalogClient(catalogPath);
    const workspace = {
      host: "https://adb-1234567890123456.7.azuredatabricks.net",
      headers: { Authorization: "Bearer t" },
    };
    const fetcher = Object.assign(
      async (input: Parameters<typeof fetch>[0]) =>
        String(input).endsWith("/Me") ? Response.json({ id: "42" }) : Response.json(unpublished),
      { preconnect: fetch.preconnect },
    ) as typeof fetch;
    // The server only supplies the public catalog; enrichment runs in the same local client.
    await using client = await createModelCatalogClient(baseUrl, {
      fetch: fetcher,
      modelServingClient: workspace,
      workspaceCache: { persistent: false },
    });
    expect(client.source).toEqual({ kind: "websocket", location: baseUrl });
    expect((await client.workspaceStatus()).status).toBe("current");
    expect(await client.isAccessible("databricks-gpt-6-3")).toBe(true);
    await using publicOnly = await createModelCatalogClient(baseUrl);
    expect((await publicOnly.workspaceStatus()).status).toBe("disabled");
    expect((await publicOnly.list({ query: "gpt", limit: 2 })).map(model => model.id)).toEqual(
      (await local.list({ query: "gpt", limit: 2 })).map(model => model.id),
    );
  } finally {
    server.kill("SIGTERM");
    await server.exited;
  }
}, SERVER_START_TIMEOUT_MS + 30_000);

async function waitForHealth(port: number, server: ReturnType<typeof Bun.spawn>): Promise<void> {
  const healthUrl = `http://127.0.0.1:${port}/health`;
  const deadline = Date.now() + SERVER_START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error(`Python server exited with ${server.exitCode}`);
    try {
      const response = await fetch(healthUrl);
      if (response.ok) return;
    } catch {}
    await Bun.sleep(50);
  }
  throw new Error(`Python server did not become ready at ${healthUrl}`);
}

test("a ws:// source without the optional peers says to install them", async () => {
  const child = Bun.spawn([process.execPath, fileURLToPath(new URL("./support/without-optional-peers.ts", import.meta.url))], {
    stderr: "pipe",
    stdout: "pipe",
  });
  const output = await new Response(child.stdout).text();
  expect(await child.exited).toBe(0);
  expect(output).toContain(
    "WebSocket catalog sources need the optional peers pynect and @chanx-js/client; install them with `bun add pynect @chanx-js/client`",
  );
}, 30_000);
