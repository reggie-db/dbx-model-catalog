import { describe, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const scripts = fileURLToPath(new URL('../../../../scripts/', import.meta.url));

async function runContainerScript(script: string, host: string, skipBuild: boolean) {
  const root = await mkdtemp(join(tmpdir(), 'catalog-container-scripts-'));
  const calls = join(root, 'calls');
  try {
    await writeFile(calls, '');
    const commands = {
      uname: '#!/bin/sh\nprintf "%s\\n" "$TEST_HOST"\n',
      docker: `#!/bin/sh
printf 'docker %s\\n' "$*" >> "$TEST_CALLS"
case "$1" in
  run) echo container-id ;;
  port) echo 127.0.0.1:8080 ;;
  exec) exit 1 ;;
esac
`,
      curl: `#!/bin/sh
printf 'curl %s\\n' "$*" >> "$TEST_CALLS"
case "$*" in
  */healthz) printf 'ok\\n' ;;
  *) printf '<meta name="container-smoke" content="passed">\\n' ;;
esac
`,
      sleep: '#!/bin/sh\necho "Unexpected sleep" >&2\nexit 1\n',
    };
    for (const [command, contents] of Object.entries(commands)) {
      await writeFile(join(root, command), contents, { mode: 0o755 });
    }
    const child = Bun.spawn(['bash', join(scripts, script)], {
      env: {
        ...process.env,
        PATH: `${root}${delimiter}${process.env.PATH ?? ''}`,
        TEST_CALLS: calls,
        TEST_HOST: host,
        CONTAINER_IMAGE: 'catalog-test-image',
        CONTAINER_SKIP_BUILD: String(skipBuild),
        CONTAINER_PORT: '8080',
        CONTAINER_NAME: 'catalog-test',
        CONTAINER_DRY_RUN: 'false',
        DOCKER_DEFAULT_PLATFORM: 'linux/amd64',
        DBX_MODEL_CATALOG_HEAD_HTML: '',
      },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const [exitCode, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    return { exitCode, stdout, stderr, calls: await readFile(calls, 'utf8') };
  } finally {
    await rm(root, { force: true, recursive: true });
  }
}

describe('container host checks', () => {
  for (const [script, skipBuild] of [
    ['container-run.sh', false],
    ['container-smoke.sh', false],
    ['container-smoke.sh', true],
  ] as const) {
    test(`${script} rejects macOS before Docker (skip build: ${skipBuild})`, async () => {
      const result = await runContainerScript(script, 'Darwin', skipBuild);
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain('disabled on macOS');
      expect(result.stderr).toContain('bun run serve');
      expect(result.stderr).toContain('native Linux amd64');
      expect(result.stdout).toBe('');
      expect(result.calls).toBe('');
    });
  }

  test('container:run still starts the configured image on Linux', async () => {
    const result = await runContainerScript('container-run.sh', 'Linux', false);
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.calls).toBe(
      'docker run --rm --publish 8080:8080 --name catalog-test catalog-test-image\n',
    );
  });

  test('container:smoke still checks the image and cleans up on Linux', async () => {
    const result = await runContainerScript('container-smoke.sh', 'Linux', true);
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('Container smoke test passed');
    expect(result.calls).toContain('docker run --detach');
    expect(result.calls).toContain('catalog-test-image');
    expect(result.calls).toContain('curl --fail --silent http://127.0.0.1:8080/healthz');
    expect(result.calls).toContain('docker exec');
    expect(result.calls).toContain('docker container rm --force');
    expect(result.calls).not.toContain('build');
  });
});
