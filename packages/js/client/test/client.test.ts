import { afterEach, describe, expect, test } from 'bun:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  PUBLISHED_CATALOG_INDEX_URL,
  PUBLISHED_CATALOG_SEARCH_INDEX_URL,
  PUBLISHED_CATALOG_SCHEMA_VERSION,
  PUBLISHED_CATALOG_URL,
  createModelCatalogClient,
} from '../src/index.js';
import { createModelCatalogClient as createBrowserModelCatalogClient } from '../src/browser.js';

const catalogPath = fileURLToPath(new URL('../../web/catalog.json', import.meta.url));
const searchIndexPath = fileURLToPath(new URL('../../web/search-index.json', import.meta.url));
const catalog = await Bun.file(catalogPath).json();
const searchIndex = await Bun.file(searchIndexPath).json();
const previousCatalogPath = process.env.DBX_MODEL_CATALOG_PATH;

afterEach(() => {
  if (previousCatalogPath === undefined) delete process.env.DBX_MODEL_CATALOG_PATH;
  else process.env.DBX_MODEL_CATALOG_PATH = previousCatalogPath;
});

/** Serves the committed catalog for any URL ending in `catalog.json`, else the search index. */
function catalogFetch() {
  const requested: string[] = [];
  const fetcher = Object.assign(
    async (input: Parameters<typeof fetch>[0]) => {
      const url = String(input);
      requested.push(url);
      return Response.json(url.endsWith('catalog.json') ? catalog : searchIndex);
    },
    { preconnect: fetch.preconnect },
  ) as typeof fetch;
  return { requested, fetcher };
}

test('exports schema-scoped catalog URLs', () => {
  expect(PUBLISHED_CATALOG_SCHEMA_VERSION).toBe(catalog.schema_version);
  expect(PUBLISHED_CATALOG_URL).toEndWith(`/catalog/v${catalog.schema_version}/catalog.json`);
  expect(PUBLISHED_CATALOG_INDEX_URL).toEndWith('/catalog/index.json');
});

describe('createModelCatalogClient source dispatch (Node)', () => {
  test('no source loads the published catalog and search index', async () => {
    delete process.env.DBX_MODEL_CATALOG_PATH;
    const { requested, fetcher } = catalogFetch();
    await using client = await createModelCatalogClient(undefined, { fetch: fetcher });
    expect(client.source).toEqual({ kind: 'published', location: PUBLISHED_CATALOG_URL });
    expect(requested).toEqual([PUBLISHED_CATALOG_URL, PUBLISHED_CATALOG_SEARCH_INDEX_URL]);
    expect((await client.resolve('system.ai.gpt-6-1-sol'))?.record.id).toBe('databricks-gpt-6-1-sol');
  });

  test('no source with DBX_MODEL_CATALOG_PATH reads local files without starting Python', async () => {
    process.env.DBX_MODEL_CATALOG_PATH = catalogPath;
    await using client = await createModelCatalogClient();
    const models = await client.list({ query: 'gpt', limit: 2 });
    expect(client.source).toEqual({ kind: 'file', location: catalogPath });
    expect(models).toHaveLength(2);
    expect((await client.get('databricks-gpt-6-1-sol'))?.name).toBe(catalog.models['databricks-gpt-6-1-sol'].name);
    expect(models.every(model => `${model.id} ${model.name}`.toLowerCase().includes('gpt'))).toBe(true);
    expect((await client.searchIndex()).documents.length).toBeGreaterThan(0);
  });

  test('a path or file: URL reads the catalog and the search index beside it', async () => {
    for (const source of [catalogPath, pathToFileURL(catalogPath), pathToFileURL(catalogPath).href]) {
      await using client = await createModelCatalogClient(source);
      expect(client.source).toEqual({ kind: 'file', location: catalogPath });
      expect((await client.searchIndex()).documents).toHaveLength(searchIndex.documents.length);
    }
  });

  test('an http(s) URL downloads the catalog and the search index beside it, or the given one', async () => {
    const { requested, fetcher } = catalogFetch();
    await using derived = await createModelCatalogClient('https://example.com/v16/catalog.json', { fetch: fetcher });
    expect(derived.source).toEqual({ kind: 'url', location: 'https://example.com/v16/catalog.json' });
    await using explicit = await createModelCatalogClient(new URL('https://example.com/catalog.json'), {
      fetch: fetcher,
      searchIndex: 'https://cdn.example.com/index.json',
    });
    expect(explicit.source.kind).toBe('url');
    expect(requested).toEqual([
      'https://example.com/v16/catalog.json',
      'https://example.com/v16/search-index.json',
      'https://example.com/catalog.json',
      'https://cdn.example.com/index.json',
    ]);
  });

  test('a failed download names what failed', async () => {
    const fetcher = Object.assign(async () => new Response('missing', { status: 404 }), {
      preconnect: fetch.preconnect,
    }) as typeof fetch;
    await expect(createModelCatalogClient('https://example.com/catalog.json', { fetch: fetcher }))
      .rejects.toThrow('Catalog request failed with 404');
  });

  test('an in-memory catalog needs its search index payload', async () => {
    await using client = await createModelCatalogClient(catalog, { searchIndex });
    expect(client.source).toEqual({ kind: 'memory' });
    expect(await client.catalog()).toEqual(catalog);
    await expect(createModelCatalogClient(catalog)).rejects.toThrow('options.searchIndex');
  });

  test('close and await using are the same', async () => {
    const client = await createModelCatalogClient(catalog, { searchIndex });
    expect(client[Symbol.asyncDispose]).toBe(client.close);
    await client.close();
  });
});

describe('createModelCatalogClient source dispatch (browser)', () => {
  test('no source loads the published catalog and a URL downloads beside it', async () => {
    const { requested, fetcher } = catalogFetch();
    await using published = await createBrowserModelCatalogClient(undefined, { fetch: fetcher });
    await using remote = await createBrowserModelCatalogClient('https://example.com/catalog.json', { fetch: fetcher });
    expect([published.source.kind, remote.source.kind]).toEqual(['published', 'url']);
    expect(requested).toEqual([
      PUBLISHED_CATALOG_URL,
      PUBLISHED_CATALOG_SEARCH_INDEX_URL,
      'https://example.com/catalog.json',
      'https://example.com/search-index.json',
    ]);
  });

  test('an in-memory catalog with its search index needs no request', async () => {
    await using client = await createBrowserModelCatalogClient(catalog, { searchIndex });
    expect((await client.get('databricks-gpt-6-1-sol'))?.name).toBe(catalog.models['databricks-gpt-6-1-sol'].name);
  });

  test('a WebSocket source requires and lazily invokes an explicit browser transport', async () => {
    await expect(createBrowserModelCatalogClient('ws://example.test'))
      .rejects.toThrow('options.webSocketTransport');
    const requested: string[] = [];
    const webSocketTransport = async (url: string) => {
      requested.push(url);
      return { catalog, searchIndex };
    };
    await using client = await createBrowserModelCatalogClient('wss://example.test/catalog', {
      webSocketTransport,
    });
    expect(client.source).toEqual({ kind: 'websocket', location: 'wss://example.test/catalog' });
    expect(requested).toEqual(['wss://example.test/catalog']);

    const { fetcher } = catalogFetch();
    await using published = await createBrowserModelCatalogClient(undefined, { fetch: fetcher, webSocketTransport });
    expect(published.source.kind).toBe('published');
    expect(requested).toHaveLength(1);
  });
});
