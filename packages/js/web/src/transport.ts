import { createClient } from "@chanx-js/client";
import type { BrowserWebSocketCatalogTransport } from "@dbx-tools/dbx-model-catalog/browser";
import { models } from "../../client/src/_generated/channels.js";

/** Download through the generated channel without importing the Node package runtime. */
export const downloadExplorerCatalog: BrowserWebSocketCatalogTransport = async baseUrl => {
  const connection = createClient({ baseUrl }).connect(models);
  try {
    await connection.ready({ timeout: 10_000 });
    const [catalog, searchIndex] = await Promise.all([
      connection.request({ action: "get_catalog", payload: {} }),
      connection.request({ action: "get_search_index", payload: {} }),
    ]);
    return { catalog: catalog.payload, searchIndex: searchIndex.payload };
  } finally {
    connection.close();
  }
};
