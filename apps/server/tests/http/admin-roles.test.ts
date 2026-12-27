import assert from 'node:assert/strict';
import test from 'node:test';
import type pg from 'pg';
import type { Redis } from 'ioredis';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { fetchExternalRoles, fetchExternalUserDetail } from '../../src/infra/external-auth.js';
import { createSession } from '../../src/infra/session.js';
import { adminRoutePolicies, routePermissions } from '../helpers/admin-route-policies.js';
import {
  accessSummary,
  allPermissionCodes,
  permissionCatalog,
  permissionGroups,
  validatePermissionCodes,
} from '../../src/modules/identity/permissions.js';
import { resolveAdminPermissions, updateRolePermissions } from '../../src/modules/identity/roles.js';

const config = loadConfig({
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  DATABASE_URL: 'postgres://localhost/test',
  REDIS_URL: 'redis://localhost',
  S3_ENDPOINT: 'http://localhost:9000',
  S3_PUBLIC_ENDPOINT: 'http://localhost:19000',
  S3_BUCKET: 'test',
  S3_ACCESS_KEY: 'test',
  S3_SECRET_KEY: 'test',
  CORS_ORIGINS: 'http://localhost:5173',
  SESSION_SECRET: 'test-session-secret-must-be-at-least-32-bytes',
  AI_MODEL_ENCRYPTION_KEY: 'a'.repeat(64),
  EXTERNAL_API_URL: 'https://api.example.test',
});
const healthy = { database: async () => {}, redis: async () => {}, storage: async () => {} };

test('external role list projects only id/name and rejects errors, duplicates and malformed IDs', async t => {
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  let data: unknown = [{ id: 5, name: 'ROLE_ADMIN', roleEntityPermissions: [{ permission: 'roles.write' }] }];
  globalThis.fetch = async (url, init) => {
    assert.equal(url, 'https://api.example.test/api/role/all');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer upstream-jwt');
    return Response.json({ code: '200', success: true, data });
  };
  assert.deepEqual(await fetchExternalRoles(config, 'upstream-jwt'), [{ id: 5, name: 'ROLE_ADMIN' }]);
  for (const invalid of [
    [{ id: '5', name: 'ROLE_ADMIN' }],
    [{ id: 1, name: '' }],
    [
      { id: 1, name: 'A' },
      { id: 1, name: 'B' },
    ],
    [
      { id: 1, name: 'A' },
      { id: 2, name: 'A' },
    ],
    null,
  ]) {
    data = invalid;
    await assert.rejects(fetchExternalRoles(config, 'upstream-jwt'), { statusCode: 502 });
  }
  globalThis.fetch = async () => Response.json({ code: '500', success: false, data: [] });
  await assert.rejects(fetchExternalRoles(config, 'upstream-jwt'), { statusCode: 502 });
  globalThis.fetch = async () =>
    Response.json({
      success: true,
      data: {
        id: 1,
        username: 'test',
        enabled: true,
        roles: [{ name: 'ROLE_ADMIN_PRODUCT', roleEntityPermissions: [{ permission: 'roles.write' }] }, { name: 'ROLE_USER_VIP' }],
      },
    });
  const profile = await fetchExternalUserDetail(config, 'test', 'jwt');
  assert.deepEqual(profile.roles, ['ROLE_ADMIN_PRODUCT', 'ROLE_USER_VIP']);
  assert.deepEqual(profile.permissions, []);
});

test('permission catalog rejects unknown and orphan actions; route grants follow local permissions', async () => {
  const adminRoutePermissions = await routePermissions();
  assert.throws(() => validatePermissionCodes(['roles.write']), { statusCode: 400 });
  assert.throws(() => validatePermissionCodes(['unknown.read']), { statusCode: 400 });
  assert.throws(() => validatePermissionCodes(['scheme-boms.read']), { statusCode: 400 });
  assert.deepEqual(validatePermissionCodes(['scheme-boms.read', 'schemes.read', 'dictionaries.read']), [
    'dictionaries.read',
    'scheme-boms.read',
    'schemes.read',
  ]);
  assert.deepEqual(validatePermissionCodes(['roles.write', 'roles.read', 'roles.read']), ['roles.read', 'roles.write']);
  const summary = accessSummary(['schemes.read', 'schemes.create']);
  assert.ok(summary.routeNames.includes('SchemeCreate'));
  assert.deepEqual(accessSummary(['scheme-generation-jobs.read']).routeNames, ['Profile', 'GenerationJobs']);
  assert.deepEqual(accessSummary(['design-records.read']).routeNames, ['Profile', 'DesignRecords', 'DesignLayouts']);
  assert.deepEqual(accessSummary(['design-backgrounds.read']).routeNames, ['Profile', 'DesignBackgrounds']);
  assert.deepEqual(accessSummary(['design-concepts.read']).routeNames, ['Profile', 'DesignConcepts']);
  assert.deepEqual(accessSummary(['design-model-jobs.read']).routeNames, ['Profile', 'DesignStructures', 'DesignModelJobs']);
  assert.ok(!accessSummary(['design-records.read', 'scheme-generation-jobs.detail']).routeNames.includes('DesignDetail'));
  assert.ok(accessSummary(['design-records.read', 'design-records.detail']).routeNames.includes('DesignDetail'));
  assert.throws(() => validatePermissionCodes(['design-backgrounds.detail', 'design-concepts.read']), { statusCode: 400 });
  assert.ok(!summary.routeNames.includes('UserRoles'));
  assert.equal(summary.homePath, '/profile');
  assert.equal(adminRoutePermissions('POST', '/api/v1/admin/schemes/:code/publish')?.[0], 'schemes.publish');
  assert.ok(adminRoutePermissions('GET', '/api/v1/admin/schemes/:code/assets/:assetId/download')?.includes('assets-masks.read'));
  assert.equal(adminRoutePermissions('PUT', '/api/v1/admin/roles/:id/permissions')?.[0], 'roles.write');
  assert.equal(adminRoutePermissions('GET', '/api/v1/admin/unregistered'), undefined);
});

test('page grants and business actions are independent and enforce their real dependencies', async () => {
  const adminRoutePermissions = await routePermissions();
  assert.deepEqual(accessSummary(['match-records.read']).routeNames, ['Profile', 'MatchRecords']);
  assert.deepEqual(accessSummary(['match-analytics.read']).routeNames, ['Profile', 'MatchAnalytics']);
  assert.deepEqual(accessSummary(['assets-drawings.read']).routeNames, ['Profile', 'AssetsVenueMaterials']);
  assert.ok(!accessSummary(['dashboard.read']).routeNames.includes('Workspace'));
  assert.equal(accessSummary(['workspace.read']).homePath, '/dashboard/workspace');
  assert.throws(() => validatePermissionCodes(['assets-masks.read', 'assets-masks.preview', 'schemes.read']), { statusCode: 400 });
  assert.throws(() => validatePermissionCodes(['prompts.read', 'prompts.update', 'schemes.read']), { statusCode: 400 });
  assert.throws(() => validatePermissionCodes(['credits.sign_in_config']), { statusCode: 400 });
  assert.deepEqual(validatePermissionCodes(['credits.sign_in_config', 'credits.read', 'users.read']), [
    'credits.read',
    'credits.sign_in_config',
    'users.read',
  ]);
  assert.equal(new Set(allPermissionCodes).size, allPermissionCodes.length);
  validatePermissionCodes(allPermissionCodes);
  for (const missing of [
    'design-records.detail',
    'schemes.create',
    'assets-renderings.upload',
    'assets-models.upload',
    'scheme-boms.import',
  ]) {
    assert.throws(() => validatePermissionCodes(allPermissionCodes.filter(p => p !== missing)), { statusCode: 400 });
  }
  for (const [method, route, expected] of [
    ['POST', '/credits/recharge', 'credits.recharge'],
    ['PUT', '/credits/sign-in-config', 'credits.sign_in_config'],
    ['GET', '/credits/sign-in-config', 'credits.read'],
    ['HEAD', '/credits/sign-in-config', 'credits.read'],
    ['GET', '/match/records/:matchId', 'match-records.detail'],
    ['GET', '/design/background-jobs', 'design-backgrounds.read'],
    ['GET', '/design/background-jobs/:backgroundJobId', 'design-backgrounds.detail'],
    ['GET', '/scheme-artwork-jobs', 'scheme-generation-jobs.read'],
    ['GET', '/scheme-artwork-jobs/:artworkJobId', 'scheme-generation-jobs.detail'],
    ['GET', '/design/records/:designId', 'design-records.detail'],
    ['POST', '/design/records/:designId/promote', 'schemes.promote-from-design'],
    ['GET', '/design/records/:designId/promotion-options', 'schemes.promote-from-design'],
    ['GET', '/design/material-mappings/workbook', 'design-material-mappings.read'],
    ['POST', '/design/material-mappings/import', 'design-material-mappings.update'],
    ['GET', '/design/material-mappings', 'design-material-mappings.read'],
    ['PUT', '/design/material-mappings', 'design-material-mappings.update'],
    ['DELETE', '/design/material-mappings', 'design-material-mappings.update'],
    ['GET', '/design/model-jobs', 'design-model-jobs.read'],
    ['GET', '/design/concept-jobs', 'design-concepts.read'],
    ['GET', '/match/analytics', 'match-analytics.read'],
    ['POST', '/schemes/:code/unpublish', 'schemes.unpublish'],
    ['GET', '/schemes/:code/deletion-impact', 'schemes.delete'],
    ['POST', '/schemes/:code/bom/imports/:importId/commit', 'scheme-boms.import'],
    ['DELETE', '/schemes/:code/bom/items/:itemId', 'scheme-boms.delete-item'],
    ['DELETE', '/schemes/:code/bom', 'scheme-boms.delete'],
    ['PUT', '/projects/:projectId/assignee', 'projects.assign'],
    ['POST', '/projects/:projectId/claim', 'projects.follow-up'],
    ['POST', '/projects/:projectId/follow-ups', 'projects.follow-up'],
    ['PUT', '/projects/:projectId/scheme', 'projects.link-scheme'],
    ['PUT', '/projects/:projectId/quotation', 'projects.quotation'],
    ['GET', '/projects/:projectId/quotation/download', 'projects.quotation-download'],
    ['GET', '/projects/:projectId/assets/:versionId/download', 'projects.asset-download'],
    ['POST', '/project-notifications/read-all', 'notifications.mark-all-read'],
    ['POST', '/project-notifications/:id/read', 'notifications.mark-read'],
    ['POST', '/dictionaries/:id/items', 'dictionaries.item-create'],
    ['DELETE', '/dictionaries/:id/items/:itemId', 'dictionaries.item-delete'],
    ['POST', '/ai-providers/probe', 'ai-models.discover'],
    ['POST', '/ai-providers/:id/catalog/refresh', 'ai-models.discover'],
    ['POST', '/ai-models', 'ai-models.model-create'],
    ['PUT', '/ai-model-assignments/:purpose', 'ai-models.assign'],
  ])
    assert.deepEqual(adminRoutePermissions(method!, `/api/v1/admin${route}`), [expected], `${method} ${route}`);
});

test('customer service permissions: supervise needs reply, routes map to the four codes and agents land on the workbench', async () => {
  const adminRoutePermissions = await routePermissions();
  assert.throws(() => validatePermissionCodes(['customer-service.read', 'customer-service.supervise']), { statusCode: 400 });
  assert.throws(() => validatePermissionCodes(['customer-service.reply']), { statusCode: 400 });
  assert.deepEqual(validatePermissionCodes(['customer-service.supervise', 'customer-service.reply', 'customer-service.read']), [
    'customer-service.read',
    'customer-service.reply',
    'customer-service.supervise',
  ]);
  assert.deepEqual(validatePermissionCodes(['customer-service.settings', 'customer-service.read']), [
    'customer-service.read',
    'customer-service.settings',
  ]);
  const agent = accessSummary(['customer-service.read', 'customer-service.reply']);
  assert.equal(agent.homePath, '/customer-service/workbench');
  assert.deepEqual(agent.routeNames, ['Profile', 'CustomerServiceWorkbench', 'CustomerServiceSettings']);
  assert.equal(accessSummary(['workspace.read', 'customer-service.read']).homePath, '/dashboard/workspace');
  assert.equal(accessSummary(['dashboard.read', 'customer-service.read']).homePath, '/dashboard/analytics');
  for (const [method, route, expected] of [
    ['GET', '/conversations', 'customer-service.read'],
    ['GET', '/conversations/:conversationId', 'customer-service.read'],
    ['GET', '/conversations/:conversationId/messages', 'customer-service.read'],
    ['POST', '/conversations/:conversationId/claim', 'customer-service.reply'],
    ['POST', '/conversations/:conversationId/release', 'customer-service.reply'],
    ['GET', '/agents', 'customer-service.supervise'],
    ['POST', '/conversations/:conversationId/transfer', 'customer-service.supervise'],
    ['POST', '/conversations/:conversationId/close', 'customer-service.reply'],
    ['POST', '/conversations/:conversationId/messages', 'customer-service.reply'],
    ['POST', '/conversations/:conversationId/read', 'customer-service.reply'],
    ['PUT', '/presence', 'customer-service.reply'],
    ['POST', '/events-ticket', 'customer-service.read'],
    ['GET', '/events', 'customer-service.read'],
    ['GET', '/settings', 'customer-service.read'],
    ['PUT', '/settings', 'customer-service.settings'],
  ])
    assert.deepEqual(adminRoutePermissions(method!, `/api/v1/admin/customer-service${route}`), [expected], `${method} ${route}`);
});

test('action-only grants cannot mutate other operations, PATCH fields or other asset types', async t => {
  const actorId = '00000000-0000-4000-8000-000000000001';
  const assetId = '00000000-0000-4000-8000-000000000002';
  let permissions: string[] = ['prompts.read', 'prompts.enable', 'schemes.read'];
  let assetType = 'rendering';
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('session_version')) return { rows: [{ enabled: true, roles: ['ROLE_TEST'], sessionVersion: 1 }] };
      if (sql.includes('unnest(permission_codes)')) return { rows: permissions.map(code => ({ code })) };
      if (sql.includes('sa.id = $2'))
        return {
          rows: [
            {
              id: assetId,
              type: assetType,
              schemeCode: 'TEST',
              revision: 1,
              createdAt: new Date(),
              updatedAt: new Date(),
              versionId: assetId,
              versionAssetId: assetId,
              versionObjectKey: 'asset',
              versionOriginalFilename: 'asset.png',
              versionMimeType: 'image/png',
              versionByteSize: 10,
              versionChecksum: 'hash',
              versionCreatedAt: new Date(),
            },
          ],
        };
      if (sql.includes('FROM scheme_baseline_assets')) return { rows: sql.includes('count(*)') ? [{ total: '0' }] : [] };
      throw new Error('Unauthorized request reached a business query');
    },
  } as unknown as pg.Pool;
  const values = new Map<string, string>();
  const redis = {
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => {
      values.set(key, value);
      return 'OK';
    },
    del: async (key: string) => Number(values.delete(key)),
  } as unknown as Redis;
  const token = await createSession(
    redis,
    {
      site: 'admin',
      localId: actorId,
      externalUserId: 1,
      username: 'test',
      sessionVersion: 1,
      loginSource: 'password',
    },
    3600,
    Math.floor(Date.now() / 1000) + 3600,
  );
  const app = await buildApp(config, healthy, { pool, redis, storage: { signDownload: async () => '/preview' } } as never);
  t.after(() => app.close());
  const headers = { authorization: `Bearer ${token}` };
  for (const payload of [
    { body: 'changed', expectedRevision: 1 },
    { enabled: false, expectedRevision: 1 },
    { enabled: true, body: 'changed', expectedRevision: 1 },
  ]) {
    assert.equal(
      (await app.inject({ method: 'PATCH', url: `/api/v1/admin/prompt-templates/${assetId}`, headers, payload })).statusCode,
      403,
    );
  }
  permissions = ['design-records.read', 'design-records.detail'];
  assert.equal(
    (await app.inject({ method: 'POST', url: '/api/v1/admin/design/records/' + assetId + '/promote', headers })).statusCode,
    403,
  );
  permissions = ['schemes.read', 'assets-renderings.read', 'assets-renderings.upload'];
  assert.equal((await app.inject({ url: '/api/v1/admin/assets?type=rendering', headers })).statusCode, 200);
  assert.equal((await app.inject({ url: '/api/v1/admin/assets?type=mask', headers })).statusCode, 403);
  assert.equal((await app.inject({ url: '/api/v1/admin/schemes/TEST/assets?type=mask', headers })).statusCode, 403);
  for (const method of ['PATCH', 'DELETE'] as const) {
    assert.equal(
      (await app.inject({ method, url: `/api/v1/admin/schemes/TEST/assets/${assetId}`, headers, payload: { expectedRevision: 1 } }))
        .statusCode,
      403,
    );
  }
  permissions.push('assets-renderings.preview');
  assert.equal(
    (await app.inject({ url: `/api/v1/admin/schemes/TEST/assets/${assetId}/download?disposition=preview`, headers })).statusCode,
    200,
  );
  assert.equal((await app.inject({ url: `/api/v1/admin/schemes/TEST/assets/${assetId}/download`, headers })).statusCode, 403);
  assetType = 'mask';
  assert.equal(
    (await app.inject({ url: `/api/v1/admin/schemes/TEST/assets/${assetId}/download?disposition=preview`, headers })).statusCode,
    403,
  );
  permissions = ['projects.read', 'projects.follow-up'];
  for (const route of ['/assignee', '/scheme', '/quotation']) {
    assert.equal(
      (await app.inject({ method: 'PUT', url: `/api/v1/admin/projects/${assetId}${route}`, headers, payload: {} })).statusCode,
      403,
    );
  }
  permissions = ['notifications.read', 'notifications.mark-read'];
  assert.equal((await app.inject({ method: 'POST', url: '/api/v1/admin/project-notifications/read-all', headers })).statusCode, 403);
});

test('permission catalog exposes group key and page route names for the authorization tree', () => {
  const schemesRead = permissionCatalog.find(item => item.code === 'schemes.read');
  assert.equal(schemesRead?.groupKey, 'schemes');
  assert.deepEqual(schemesRead?.routes, ['SchemeList', 'SchemeDetail']);
  assert.deepEqual(permissionCatalog.find(item => item.code === 'audit.read')?.routes, []);
  for (const group of permissionGroups) {
    const items = permissionCatalog.filter(item => item.groupKey === group.key);
    assert.equal(items.length, group.actions.length, group.key);
    assert.ok(
      items.every(item => item.group === group.label && item.routes.join() === group.routes.join()),
      group.key,
    );
  }
});

test('every admin route declares its permissions next to the route, using catalog codes', async t => {
  const policies = await adminRoutePolicies();
  const undeclared = [...policies].filter(([, policy]) => !policy.public && !policy.permissions).map(([route]) => route);
  assert.deepEqual(undeclared, [], 'non-public admin routes must declare config.permissions (unknown routes are denied)');
  const unknown = [...policies].flatMap(([route, policy]) =>
    policy.public ? [] : (policy.permissions ?? []).filter(code => !allPermissionCodes.includes(code)).map(code => `${route}: ${code}`),
  );
  assert.deepEqual(unknown, []);
  assert.deepEqual(
    [...policies]
      .filter(([, policy]) => policy.public)
      .map(([route]) => route)
      .sort(),
    ['POST /api/v1/admin/auth/login', 'POST /api/v1/admin/auth/logout'],
  );
  // The OpenAPI document lists the same admin routes, so nothing escapes the declaration check.
  const app = await buildApp(config, healthy, { pool: {}, redis: {}, storage: {} } as never);
  t.after(() => app.close());
  const spec = (await app.inject('/openapi.json')).json<{ paths: Record<string, Record<string, unknown>> }>();
  for (const [url, methods] of Object.entries(spec.paths)) {
    if (!url.startsWith('/api/v1/admin/')) continue;
    for (const method of Object.keys(methods))
      assert.ok(policies.has(`${method.toUpperCase()} ${url.replace(/\{([^}]+)\}/g, ':$1')}`), `${method} ${url}`);
  }
});

for (const roleName of ['ROLE_ADMIN_PRODUCT', 'ROLE_ADMIN']) {
  test(`${roleName} API grants, route codes, mutation denials and revocation use current local permissions`, async t => {
    let permissions = ['roles.read'];
    let mutationQueries = 0;
    const pool = {
      query: async (sql: string) => {
        if (sql.includes('session_version')) return { rows: [{ enabled: true, roles: [roleName], sessionVersion: 1 }] };
        if (sql.includes('unnest(permission_codes)')) {
          assert.ok(sql.includes('FROM admin_roles'));
          return { rows: permissions.map(code => ({ code })) };
        }
        mutationQueries++;
        throw new Error('Denied requests must not reach business queries');
      },
    } as unknown as pg.Pool;
    const values = new Map<string, string>();
    const redis = {
      get: async (key: string) => values.get(key) ?? null,
      set: async (key: string, value: string) => {
        values.set(key, value);
        return 'OK';
      },
      del: async (key: string) => Number(values.delete(key)),
    } as unknown as Redis;
    const token = await createSession(
      redis,
      {
        site: 'admin',
        localId: '00000000-0000-4000-8000-000000000001',
        externalUserId: 1,
        username: 'test',
        sessionVersion: 1,
        loginSource: 'password',
      },
      3600,
      Math.floor(Date.now() / 1000) + 3600,
    );
    const app = await buildApp(config, healthy, { pool, redis, storage: {} } as never);
    t.after(() => app.close());
    const headers = { authorization: `Bearer ${token}` };
    const access = await app.inject({ url: '/api/v1/admin/access', headers });
    assert.equal(access.statusCode, 200, access.body);
    assert.deepEqual(access.json().data.permissions, ['roles.read']);
    assert.ok(access.json().data.routeNames.includes('UserRoles'));
    assert.equal((await app.inject({ url: '/api/v1/admin/permissions', headers })).statusCode, 200);
    for (const url of ['/api/v1/admin/users', '/api/v1/admin/schemes', '/api/v1/admin/projects']) {
      assert.equal((await app.inject({ url, headers })).statusCode, 403);
    }
    assert.equal(
      (
        await app.inject({
          method: 'PUT',
          url: '/api/v1/admin/roles/4/permissions',
          headers,
          payload: { permissionCodes: ['roles.read', 'roles.write'], expectedRevision: 0 },
        })
      ).statusCode,
      403,
    );
    assert.equal(mutationQueries, 0);
    permissions = ['users.read'];
    assert.equal((await app.inject({ url: '/api/v1/admin/permissions', headers })).statusCode, 403);
    const changed = (await app.inject({ url: '/api/v1/admin/access', headers })).json().data;
    assert.deepEqual(changed.permissions, ['users.read']);
    assert.ok(!changed.routeNames.includes('UserRoles'));
    permissions = [];
    assert.equal((await app.inject({ url: '/api/v1/admin/access', headers })).statusCode, 403);
    assert.equal(values.size, 0);
  });
}

test('all role saves, including ROLE_ADMIN, enforce revisions and audit persisted permission reductions', async () => {
  let name = 'ROLE_ADMIN_PRODUCT';
  let revision = 2;
  let permissions: string[] = [];
  const audits: { before: string[]; after: string[] }[] = [];
  const statements: string[] = [];
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      statements.push(sql);
      if (sql.includes('FOR UPDATE')) return { rows: [{ name, revision, permissionCodes: [...permissions] }] };
      if (sql.startsWith('UPDATE admin_roles')) {
        permissions = params?.[1] as string[];
        revision++;
      }
      if (sql.includes('INSERT INTO admin_audit_logs')) audits.push(JSON.parse(String(params?.[2])));
      if (sql.includes('unnest(permission_codes)')) {
        assert.deepEqual(params, [['ROLE_ADMIN']]);
        return { rows: permissions.map(code => ({ code })) };
      }
      return { rows: [] };
    },
    release() {},
  };
  const pool = { connect: async () => client, query: client.query } as unknown as pg.Pool;
  const saved = await updateRolePermissions(pool, 4, ['users.read'], 2, 'actor');
  assert.equal(saved.revision, 3);
  assert.ok(statements.some(sql => sql.includes('INSERT INTO admin_audit_logs')));
  assert.equal(statements.at(-1), 'COMMIT');
  await assert.rejects(updateRolePermissions(pool, 4, ['users.read'], 2, 'actor'), { statusCode: 409 });
  assert.equal(statements.at(-1), 'ROLLBACK');
  assert.equal(audits.length, 1);
  name = 'ROLE_ADMIN';
  permissions = [...allPermissionCodes];
  const reduced = await updateRolePermissions(pool, 5, ['roles.read'], 3, 'actor');
  assert.deepEqual(reduced, { id: 5, name, permissionCodes: ['roles.read'], revision: 4 });
  assert.equal(statements.at(-1), 'COMMIT');
  assert.deepEqual(await resolveAdminPermissions(pool, ['ROLE_ADMIN']), ['roles.read']);
  assert.deepEqual(audits.at(-1), { before: allPermissionCodes, after: ['roles.read'] });
  await updateRolePermissions(pool, 5, [], 4, 'actor');
  assert.deepEqual(await resolveAdminPermissions(pool, ['ROLE_ADMIN']), []);
});

test('role permission API saves current sign-in grants and rejects obsolete codes without mutation', async t => {
  let permissions = ['credits.read', 'credits.sign_in_config', 'roles.read', 'roles.write', 'users.read'];
  let revision = 8;
  let auditCount = 0;
  let transactions = 0;
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      if (sql.includes('FOR UPDATE')) return { rows: [{ name: 'ROLE_ADMIN', revision, permissionCodes: permissions }] };
      if (sql.startsWith('UPDATE admin_roles')) {
        permissions = params?.[1] as string[];
        revision++;
      }
      if (sql.includes('INSERT INTO admin_audit_logs')) auditCount++;
      return { rows: [] };
    },
    release() {},
  };
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('session_version')) return { rows: [{ enabled: true, roles: ['ROLE_ADMIN'], sessionVersion: 1 }] };
      if (sql.includes('unnest(permission_codes)')) return { rows: permissions.map(code => ({ code })) };
      throw new Error('Unexpected query');
    },
    connect: async () => {
      transactions++;
      return client;
    },
  } as unknown as pg.Pool;
  const values = new Map<string, string>();
  const redis = {
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => {
      values.set(key, value);
      return 'OK';
    },
    del: async (key: string) => Number(values.delete(key)),
  } as unknown as Redis;
  const token = await createSession(
    redis,
    {
      site: 'admin',
      localId: '00000000-0000-4000-8000-000000000001',
      externalUserId: 1,
      username: 'test',
      sessionVersion: 1,
      loginSource: 'password',
    },
    3600,
    Math.floor(Date.now() / 1000) + 3600,
  );
  const app = await buildApp(config, healthy, { pool, redis, storage: {} } as never);
  t.after(() => app.close());
  const headers = { authorization: `Bearer ${token}` };
  const url = '/api/v1/admin/roles/5/permissions';
  const obsolete = await app.inject({
    method: 'PUT',
    url,
    headers,
    payload: { permissionCodes: [...permissions, 'credits.sign-in-config'], expectedRevision: revision },
  });
  assert.equal(obsolete.statusCode, 400, obsolete.body);
  assert.equal(obsolete.json().error.code, 'VALIDATION_ERROR');
  assert.equal(transactions, 0);
  const saved = await app.inject({
    method: 'PUT',
    url,
    headers,
    payload: { permissionCodes: [...permissions], expectedRevision: revision },
  });
  assert.equal(saved.statusCode, 200, saved.body);
  assert.deepEqual(saved.json().data, { id: 5, name: 'ROLE_ADMIN', permissionCodes: permissions, revision: 9 });
  assert.equal(auditCount, 1);
  const stale = await app.inject({ method: 'PUT', url, headers, payload: { permissionCodes: [...permissions], expectedRevision: 8 } });
  assert.equal(stale.statusCode, 409, stale.body);
  assert.equal(auditCount, 1);
});

test('unconfigured roles, including ROLE_ADMIN, have no permissions and cannot inherit external grants', async () => {
  const queriedRoles: string[][] = [];
  const pool = {
    query: async (sql: string, params: string[][]) => {
      assert.ok(sql.includes('FROM admin_roles'));
      queriedRoles.push(params[0]!);
      return { rows: [] };
    },
  } as unknown as pg.Pool;
  for (const roles of [[], ['ROLE_ADMIN'], ['ROLE_ADMIN_PRODUCT'], ['ROLE_UNKNOWN']]) {
    assert.deepEqual(await resolveAdminPermissions(pool, roles), []);
  }
  assert.deepEqual(queriedRoles, [['ROLE_ADMIN'], ['ROLE_ADMIN_PRODUCT'], ['ROLE_UNKNOWN']]);
});
