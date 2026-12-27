import assert from 'node:assert/strict';
import test from 'node:test';
import type pg from 'pg';
import { registerAdminSchemesRoutes } from '../../src/http/admin/schemes/index.js';
import { allPermissionCodes } from '../../src/modules/identity/permissions.js';
import type { Principal } from '../../src/modules/identity/principal.js';
import { contractApp } from '../helpers/http-app.js';

test('scheme list protects summary filters, omits restricted fields and tolerates a failed cover signature', async t => {
  const app = contractApp();
  t.after(() => app.close());
  let permissions: string[] = ['schemes.read'];
  app.decorateRequest('principal', null);
  app.addHook('onRequest', async req => {
    req.principal = { site: 'admin', localId: 'admin-id', permissions } as Principal;
  });
  let queries = 0;
  const base = {
    id: '1',
    code: 'A',
    name: 'A',
    parentCode: null,
    lengthMm: 6000,
    widthMm: 6000,
    heightMm: 3000,
    areaM2: '36',
    openingCount: 2,
    productSystemId: 'system',
    styleId: null,
    industryIds: [],
    budgetTierId: null,
    zoneIds: [],
    featureIds: [],
    description: null,
    keywords: null,
    source: null,
    visualTheme: null,
    publishStatus: 'draft',
    verificationStatus: 'unverified',
    notes: null,
    editRevision: 1,
    createdBy: null,
    updatedBy: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const pool = {
    query: async (sql: string, values: unknown[]) => {
      queries++;
      if (sql.includes('FROM scheme_design_templates')) return { rows: [] };
      if (sql.includes('AS "lastOverallReview"'))
        return {
          rows: [
            {
              ...base,
              revision: 1,
              assets: [],
              productSystemExists: true,
              hasInvalidTags: false,
              lastOverallReview: null,
              bomStatus: 'missing',
            },
          ],
        };
      if (sql.includes('AS "coverKey"'))
        return { rows: [{ id: '1', coverKey: values[3] ? 'cover' : null, latestReview: null, lastUnpublishReason: '' }] };
      return { rows: [base] };
    },
  } as unknown as pg.Pool;
  await registerAdminSchemesRoutes(app, pool, {
    signDownload: async () => {
      throw Error('unavailable');
    },
  });
  for (const filter of [
    'quickFilter=review',
    'maintenanceStatus=info',
    'missingAsset=rendering',
    'bomStatus=missing',
    'canPublish=false',
  ]) {
    assert.equal((await app.inject({ url: '/schemes?' + filter })).statusCode, 403);
  }
  assert.equal(queries, 0);
  const limited = await app.inject({ url: '/schemes' });
  assert.equal(limited.statusCode, 200, limited.body);
  assert.deepEqual(limited.json().data.counts, { all: 1, draft: 1, published: 0 });
  assert.equal(limited.json().data.data[0].assetCounts, null);
  assert.equal(limited.json().data.data[0].blockers, null);
  permissions = [...allPermissionCodes];
  const response = await app.inject({ url: '/schemes?quickFilter=resources&canPublish=false&missingAsset=mask' });
  assert.equal(response.statusCode, 200, response.body);
  const page = response.json().data;
  assert.equal(page.total, 1);
  assert.equal(page.counts.resources, 1);
  assert.equal(page.data[0].assetCounts.rendering, 0);
  assert.equal(page.data[0].maintenanceStatus, 'resources');
  assert.equal(page.data[0].coverFailed, true);
  assert.equal(page.data[0].coverUrl, null);
  assert.equal(queries, 6);
  const detail = await app.inject({ url: '/schemes/A' });
  assert.equal(detail.statusCode, 200, detail.body);
  assert.deepEqual(detail.json().data, { ...page.data[0], designTemplate: null });
});
