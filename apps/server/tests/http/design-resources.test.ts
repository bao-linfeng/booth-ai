import assert from 'node:assert/strict';
import test from 'node:test';
import type pg from 'pg';
import { registerAdminCanvasTemplateRoutes } from '../../src/http/admin/design/canvas-templates/index.js';
import { registerAdminArtworkJobRoutes } from '../../src/http/admin/scheme-artwork-jobs/index.js';
import { registerClientCanvasTemplateRoutes } from '../../src/http/client/design/canvas-templates/index.js';
import { contractApp } from '../helpers/http-app.js';

test('design templates have one public, cacheable contract with ordered enabled items', async t => {
  const app = contractApp();
  t.after(() => app.close());
  const item = {
    id: '1',
    key: 'classic',
    name: 'Classic',
    description: '',
    paper: '#ffffff',
    ink: '#000000',
    accent: '#cccccc',
    marks: 'a',
    sortOrder: 1,
  };
  const pool = {
    async query(sql: string) {
      assert.match(sql, /FROM design_canvas_templates WHERE enabled = true ORDER BY sort_order ASC, id ASC/);
      return { rows: [item] };
    },
  } as unknown as pg.Pool;
  app.addHook('onRequest', async request => {
    assert.equal(request.routeOptions.config.authentication, 'public');
  });
  await registerClientCanvasTemplateRoutes(app, pool);
  const response = await app.inject('/design/canvas-templates');
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { code: 0, data: { items: [item] } });
  assert.match(String(response.headers['cache-control']), /^public, max-age=60/);
  assert.equal(app.hasRoute({ method: 'GET', url: '/canvas-templates' }), false);
  assert.equal(app.hasRoute({ method: 'GET', url: '/booth-designs/canvas-templates' }), false);
});

test('admin can create disabled templates and omitted status defaults to enabled', async t => {
  const app = contractApp();
  t.after(() => app.close());
  const payload = { key: 'new', name: 'New', paper: '#ffffff', ink: '#000000', accent: '#cccccc', marks: '#111111' };
  const pool = {
    async query(sql: string, values: unknown[]) {
      if (sql.startsWith('SELECT')) return { rows: [] };
      assert.match(sql, /sort_order, enabled, created_by/);
      return {
        rows: [
          {
            ...payload,
            id: '1',
            description: '',
            sortOrder: 0,
            enabled: values[8],
            revision: 1,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ],
      };
    },
  } as unknown as pg.Pool;
  app.addHook('onRequest', async request => {
    request.principal = { site: 'admin', localId: 'admin-id' } as typeof request.principal;
  });
  await registerAdminCanvasTemplateRoutes(app, pool);
  for (const enabled of [false, true, undefined]) {
    const response = await app.inject({ method: 'POST', url: '/design/canvas-templates', payload: { ...payload, enabled } });
    assert.equal(response.statusCode, 200);
    assert.equal(response.json().data.enabled, enabled ?? true);
  }
});

test('admin artwork and background routes never read from the other job domain', async t => {
  const app = contractApp();
  t.after(() => app.close());
  const queries: string[] = [];
  const pool = {
    async query(sql: string) {
      queries.push(sql);
      return { rows: [] };
    },
  } as unknown as pg.Pool;
  await registerAdminArtworkJobRoutes(app, pool, {} as Parameters<typeof registerAdminArtworkJobRoutes>[2]);
  for (const [path, table] of [
    ['/scheme-artwork-jobs', 'scheme_artwork_jobs'],
    ['/design/background-jobs', 'design_background_jobs'],
  ] as const) {
    queries.length = 0;
    assert.equal((await app.inject(path)).statusCode, 200);
    assert.equal((await app.inject(path + '/00000000-0000-4000-8000-000000000001')).statusCode, 404);
    assert.equal(queries.length, 3);
    assert.ok(queries.every(sql => sql.includes('FROM ' + table + ' ')));
    assert.equal((await app.inject(path + '?purpose=artwork')).statusCode, 400);
  }
});
