#!/usr/bin/env bun

import { type CatalogFilters, createModelCatalogClient } from './index.js';
import { CatalogFiltersSchema } from './validation.js';

type Command = 'catalog' | 'models' | 'model-feed' | 'selection';

interface CliOptions {
  readonly command: Command;
  readonly filters: CatalogFilters;
  readonly url?: string;
}

const listOptions = new Set([
  '--status',
  '--type',
  '--publisher',
  '--id',
  '--family',
  '--task',
  '--capability',
  '--tier',
]);
const scalarOptions = new Set(['--url', '--limit', '--cloud']);

function parseArgs(args: string[]): CliOptions {
  const command = args.shift();
  if (command === undefined || command === '--help' || command === '-h') {
    throw new Error(
      'Usage: bun run dbx-model-catalog <catalog|models|model-feed|selection> [query] '
      + '[--status VALUE] [--type VALUE] [--publisher VALUE] [--id VALUE] [--family VALUE] [--task VALUE] '
      + '[--capability VALUE] [--tier VALUE] [--cloud VALUE] [--limit NUMBER] '
      + '[--url https://HOST/catalog.json | ws://HOST:PORT | PATH/catalog.json]',
    );
  }
  if (!['catalog', 'models', 'model-feed', 'selection'].includes(command)) {
    throw new Error(`Unknown command: ${command}`);
  }

  const positional: string[] = [];
  const values = new Map<string, string[]>();
  while (args.length > 0) {
    const option = args.shift()!;
    if (!option.startsWith('--')) {
      positional.push(option);
      continue;
    }
    if (!listOptions.has(option) && !scalarOptions.has(option)) {
      throw new Error(`Unknown option: ${option}`);
    }
    const value = args.shift();
    if (!value || value.startsWith('--')) throw new Error(`Missing value for ${option}`);
    values.set(option, [...(values.get(option) ?? []), value]);
  }
  if (positional.length > 1) throw new Error('Only one query may be provided.');

  const limit = numberOption(values, '--limit');
  const filters = {
    ...(positional[0] ? { query: positional[0] } : {}),
    ...(values.get('--status') ? { status: values.get('--status')! } : {}),
    ...(values.get('--type') ? { type: values.get('--type')! } : {}),
    ...(values.get('--publisher') ? { publisher: values.get('--publisher')! } : {}),
    ...(values.get('--id') ? { id: values.get('--id')! } : {}),
    ...(values.get('--family') ? { family: values.get('--family')! } : {}),
    ...(values.get('--task') ? { task: values.get('--task')! } : {}),
    ...(values.get('--capability') ? { capability: values.get('--capability')! } : {}),
    ...(values.get('--tier') ? { tier: values.get('--tier')! } : {}),
    ...(values.get('--cloud')?.[0] ? { cloud: values.get('--cloud')![0] } : {}),
    ...(limit === undefined ? {} : { limit }),
  };
  CatalogFiltersSchema.parse(filters);
  return {
    command: command as Command,
    filters: filters as CatalogFilters,
    ...(values.get('--url')?.[0] ? { url: values.get('--url')![0] } : {}),
  };
}

function numberOption(values: Map<string, string[]>, name: string): number | undefined {
  const value = values.get(name)?.[0];
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error(`${name} must be a non-negative integer.`);
  }
  return parsed;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  await using client = await createModelCatalogClient(options.url);
  process.stderr.write(`Using ${client.source.kind} catalog ${client.source.location ?? ''}\n`);

  if (options.command === 'catalog') {
    process.stdout.write(`${JSON.stringify(await client.catalog())}\n`);
  } else if (options.command === 'models') {
    process.stdout.write(`${JSON.stringify(await client.list(options.filters), null, 2)}\n`);
  } else if (options.command === 'selection') {
    process.stdout.write(`${JSON.stringify(await client.selection(options.filters), null, 2)}\n`);
  } else {
    for await (const model of client.stream(options.filters)) {
      process.stdout.write(`${JSON.stringify(model)}\n`);
    }
  }
}

void main().catch(error => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
