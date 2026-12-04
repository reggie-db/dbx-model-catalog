import { resolve } from 'node:path';
import { buildJavaScriptArtifacts } from './build-artifacts.js';

const root = resolve(import.meta.dir, '..');
const workspaceRoot = resolve(root, '../../..');
await buildJavaScriptArtifacts();
await emitDeclarations();

async function emitDeclarations(): Promise<void> {
  const child = Bun.spawn(
    [process.execPath, 'run', 'tsc', '--project', resolve(root, 'tsconfig.build.json')],
    {
      cwd: workspaceRoot,
      stderr: 'inherit',
      stdout: 'inherit',
    },
  );
  if (await child.exited !== 0) {
    throw new Error('TypeScript declaration generation failed');
  }
}
