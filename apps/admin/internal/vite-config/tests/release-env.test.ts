// @vitest-environment node
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { build, loadEnv } from 'vite';
import { expect, it, vi } from 'vitest';

import { viteExtraAppConfigPlugin } from '../src/plugins/extra-app-config';
import { getConfFiles } from '../src/utils/env';

it.each([
  ['development', 'booth-dev', '/api'],
  ['aliyun', 'booth-aliyun', '/api'],
  ['lingtong-test', 'booth-lt-test', '/api'],
  ['lingtong-prod', 'booth-lt-prod', '/api'],
])('loads the complete admin mode %s', (mode, namespace, api) => {
  expect(getConfFiles(mode)).toContain(`.env.${mode}`);
  const env = loadEnv(
    mode,
    resolve(import.meta.dirname, '../../../apps/web-antd'),
  );
  expect(env.VITE_APP_NAMESPACE).toBe(namespace);
  expect(env.VITE_GLOB_API_URL).toBe(api);
  expect(env.VITE_NITRO_MOCK).toBe('false');
});

it('emits the resolved Vite runtime config even with a different lifecycle script', async () => {
  const root = await mkdtemp(join(tmpdir(), 'admin-env-'));
  try {
    vi.stubEnv('npm_lifecycle_script', 'vite build --mode aliyun');
    await writeFile(join(root, 'package.json'), '{"version":"1.0.0"}');
    await writeFile(
      join(root, 'index.html'),
      '<html><head></head><body></body></html>',
    );
    await writeFile(
      join(root, '.env.lingtong-test'),
      'VITE_GLOB_API_URL=/api\nVITE_OTHER=private',
    );
    await build({
      configFile: false,
      logLevel: 'silent',
      mode: 'lingtong-test',
      plugins: [await viteExtraAppConfigPlugin({ isBuild: true, root })],
      root,
    });
    const html = await readFile(join(root, 'dist/index.html'), 'utf8');
    const file = html.match(/src="\/(_app-config-[^"]+\.js)"/)?.[1];
    if (!file) throw new Error('Missing runtime config script');
    const source = await readFile(join(root, 'dist', file), 'utf8');
    expect(source).toContain('"VITE_GLOB_API_URL":"/api"');
    expect(source).not.toContain('VITE_OTHER');
  } finally {
    vi.unstubAllEnvs();
    await rm(root, { force: true, recursive: true });
  }
});
