/**
 * Node WebSocket catalog transport over the Python server. Internal: the Node
 * `createModelCatalogClient` imports this module dynamically for `ws://` and `wss://` sources,
 * so the optional `pynect` and `@chanx-js/client` peers load only then.
 */
import { createPynectClient } from "pynect/client";
import { models } from "./_generated/channels.js";
import type { CatalogSearchIndexPayload, ModelCatalog } from "./_generated/schemas.js";
import { parseCatalogSearchIndex, parseModelCatalog } from "./validation.js";

const READY_TIMEOUT_MS = 10_000;

/** Pull the catalog and its search index from the server, then close the connection. */
export async function downloadWebSocketCatalog(
  baseUrl: string,
): Promise<{ catalog: ModelCatalog; searchIndex: CatalogSearchIndexPayload }> {
  const connection = createPynectClient({ baseUrl }).connect(models);
  try {
    await connection.ready({ timeout: READY_TIMEOUT_MS });
    const [catalog, searchIndex] = await Promise.all([
      connection.request({ action: "get_catalog", payload: {} }),
      connection.request({ action: "get_search_index", payload: {} }),
    ]);
    return {
      catalog: parseModelCatalog(catalog.payload),
      searchIndex: parseCatalogSearchIndex(searchIndex.payload),
    };
  } finally {
    connection.close();
  }
}
