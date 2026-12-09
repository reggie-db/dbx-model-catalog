import { afterAll, expect, test } from "bun:test";
import { downloadExplorerCatalog } from "../src/transport.js";

const catalog = await Bun.file(new URL("../../../../fixtures/search-ranking/catalog.json", import.meta.url)).json();
const searchIndex = await Bun.file(new URL("../../../../fixtures/search-ranking/search-index.json", import.meta.url)).json();
const requests: string[] = [];
const closed = Promise.withResolvers<void>();

const server = Bun.serve({
  port: 0,
  fetch(request, server) {
    if (server.upgrade(request)) return;
    return new Response("Upgrade required", { status: 426 });
  },
  websocket: {
    close() {
      closed.resolve();
    },
    message(socket, raw) {
      const frame = JSON.parse(String(raw)) as { action: string; ref?: string };
      requests.push(frame.action);
      const response = frame.action === "get_catalog"
        ? { action: "catalog", payload: catalog }
        : { action: "search_index", payload: searchIndex };
      socket.send(JSON.stringify({ ...response, ref: frame.ref }));
    },
  },
});

afterAll(() => server.stop(true));

test("downloads the catalog and index through the generated browser channel", async () => {
  const result = await downloadExplorerCatalog(server.url.toString().replace(/^http/, "ws"));
  expect(result.catalog).toEqual(catalog);
  expect(result.searchIndex).toEqual(searchIndex);
  expect(requests.sort()).toEqual(["get_catalog", "get_search_index"]);
  await closed.promise;
});
