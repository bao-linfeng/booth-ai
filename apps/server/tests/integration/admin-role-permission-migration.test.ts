import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import pg from 'pg';

test(
  'sign-in permission migration preserves grants, deduplicates codes and increments only affected revisions',
  { skip: !process.env.ADMIN_ROLE_TEST_DATABASE_URL },
  async () => {
    const client = new pg.Client({ connectionString: process.env.ADMIN_ROLE_TEST_DATABASE_URL });
    await client.connect();
    try {
      await client.query('BEGIN');
      await client.query(`CREATE TEMP TABLE admin_roles (
        id bigint PRIMARY KEY, name text NOT NULL, active boolean NOT NULL DEFAULT true,
        permission_codes text[] NOT NULL, revision integer NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT '2026-01-01'
      ) ON COMMIT DROP`);
      const grants = ['roles.read', 'roles.write', 'credits.read', 'users.read'];
      for (const [id, extra, active] of [
        [1, ['credits.sign-in-config'], true],
        [2, ['credits.sign-in-config', 'credits.sign_in_config'], false],
        [3, ['credits.sign_in_config'], true],
        [4, [], true],
      ] as const) {
        await client.query('INSERT INTO admin_roles (id,name,active,permission_codes,revision) VALUES ($1,$2,$3,$4,7)', [
          id,
          `ROLE_TEST_${id}`,
          active,
          [...grants, ...extra],
        ]);
      }
      const before = (await client.query('SELECT * FROM admin_roles ORDER BY id')).rows;
      const sql = await readFile(new URL('../../migrations/070_sign_in_permission_code.sql', import.meta.url), 'utf8');
      await client.query(sql);
      const after = (await client.query('SELECT * FROM admin_roles ORDER BY id')).rows;
      for (const index of [0, 1]) {
        assert.deepEqual(after[index].permission_codes, [...grants, 'credits.sign_in_config'].sort());
        assert.equal(after[index].revision, 8);
        assert.equal(after[index].active, before[index].active);
        assert.equal(after[index].name, before[index].name);
        assert.ok(after[index].updated_at > before[index].updated_at);
      }
      assert.deepEqual(after.slice(2), before.slice(2));
      await client.query(sql);
      assert.deepEqual((await client.query('SELECT * FROM admin_roles ORDER BY id')).rows, after);
    } finally {
      await client.query('ROLLBACK');
      await client.end();
    }
  },
);

test(
  'renderer asset migration grants all asset permissions to ROLE_ADMIN once',
  { skip: !process.env.ADMIN_ROLE_TEST_DATABASE_URL },
  async () => {
    const client = new pg.Client({ connectionString: process.env.ADMIN_ROLE_TEST_DATABASE_URL });
    await client.connect();
    try {
      await client.query('BEGIN');
      await client.query(`CREATE TEMP TABLE admin_roles (
        id bigint PRIMARY KEY, name text NOT NULL, active boolean NOT NULL DEFAULT true,
        permission_codes text[] NOT NULL, revision integer NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT '2026-01-01'
      ) ON COMMIT DROP`);
      await client.query(
        "INSERT INTO admin_roles(id,name,permission_codes,revision) VALUES (1,'ROLE_ADMIN',ARRAY['users.read'],7),(2,'ROLE_VIEWER',ARRAY['users.read'],3)",
      );
      const migration = await readFile(new URL('../../migrations/120_grant_fs62_renderer_assets_to_admin.sql', import.meta.url), 'utf8');
      await client.query(migration);
      const admin = await client.query<{ permission_codes: string[]; revision: number }>(
        "SELECT permission_codes, revision FROM admin_roles WHERE name='ROLE_ADMIN'",
      );
      assert.deepEqual(admin.rows[0]!.permission_codes, [
        'fs62-renderer-assets.delete',
        'fs62-renderer-assets.read',
        'fs62-renderer-assets.upload',
        'users.read',
      ]);
      assert.equal(admin.rows[0]!.revision, 8);
      assert.deepEqual((await client.query("SELECT permission_codes, revision FROM admin_roles WHERE name='ROLE_VIEWER'")).rows[0], {
        permission_codes: ['users.read'],
        revision: 3,
      });
      await client.query(migration);
      assert.equal((await client.query("SELECT revision FROM admin_roles WHERE name='ROLE_ADMIN'")).rows[0]!.revision, 8);
    } finally {
      await client.query('ROLLBACK');
      await client.end();
    }
  },
);

test(
  'renderer asset permission completion repairs partial grants without touching other roles',
  { skip: !process.env.ADMIN_ROLE_TEST_DATABASE_URL },
  async () => {
    const client = new pg.Client({ connectionString: process.env.ADMIN_ROLE_TEST_DATABASE_URL });
    await client.connect();
    try {
      await client.query('BEGIN');
      await client.query(`CREATE TEMP TABLE admin_roles (
        id bigint PRIMARY KEY, name text NOT NULL, active boolean NOT NULL DEFAULT true,
        permission_codes text[] NOT NULL, revision integer NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT '2026-01-01'
      ) ON COMMIT DROP`);
      await client.query(
        "INSERT INTO admin_roles(id,name,permission_codes,revision) VALUES (1,'ROLE_ADMIN',ARRAY['fs62-renderer-assets.read','users.read'],9),(2,'ROLE_VIEWER',ARRAY['users.read'],3)",
      );
      const migration = await readFile(
        new URL('../../migrations/121_complete_fs62_renderer_asset_permissions.sql', import.meta.url),
        'utf8',
      );
      await client.query(migration);
      const admin = await client.query<{ permission_codes: string[]; revision: number }>(
        "SELECT permission_codes, revision FROM admin_roles WHERE name='ROLE_ADMIN'",
      );
      assert.deepEqual(admin.rows[0]!.permission_codes, [
        'fs62-renderer-assets.delete',
        'fs62-renderer-assets.read',
        'fs62-renderer-assets.upload',
        'users.read',
      ]);
      assert.equal(admin.rows[0]!.revision, 10);
      await client.query(migration);
      assert.equal((await client.query("SELECT revision FROM admin_roles WHERE name='ROLE_ADMIN'")).rows[0]!.revision, 10);
      assert.deepEqual((await client.query("SELECT permission_codes, revision FROM admin_roles WHERE name='ROLE_VIEWER'")).rows[0], {
        permission_codes: ['users.read'],
        revision: 3,
      });
    } finally {
      await client.query('ROLLBACK');
      await client.end();
    }
  },
);

test(
  'business permissions migrate only granted operations and preserve reduced, inactive and empty roles',
  { skip: !process.env.ADMIN_ROLE_TEST_DATABASE_URL },
  async () => {
    const client = new pg.Client({ connectionString: process.env.ADMIN_ROLE_TEST_DATABASE_URL });
    await client.connect();
    try {
      await client.query('BEGIN');
      await client.query(`CREATE TEMP TABLE admin_roles (
        id bigint PRIMARY KEY, name text NOT NULL, active boolean NOT NULL,
        permission_codes text[] NOT NULL, revision integer NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT '2026-01-01'
      ) ON COMMIT DROP`);
      await client.query(`INSERT INTO admin_roles(id,name,active,permission_codes,revision) VALUES
        (1,'ROLE_ADMIN',true,ARRAY['generation.read','generation.detail','bom.read'],2),
        (2,'READER',false,ARRAY['generation.read','design-backgrounds.read','users.read'],4),
        (3,'REDUCED',true,ARRAY['fixture-models.read','fs62-bom.read','searches.read','unknown.read'],5),
        (4,'EMPTY',true,'{}',6),
        (5,'UNCHANGED',true,ARRAY['users.read','schemes.read'],7)`);
      const before = (await client.query('SELECT * FROM admin_roles ORDER BY id')).rows;
      const sql = await readFile(new URL('../../migrations/132_migrate_business_permissions.sql', import.meta.url), 'utf8');
      await client.query(sql);
      const after = (await client.query('SELECT * FROM admin_roles ORDER BY id')).rows;
      const resources = ['scheme-generation-jobs', 'design-records', 'design-concepts', 'design-backgrounds', 'design-model-jobs'];
      assert.deepEqual(
        [...after[0].permission_codes].sort(),
        [...resources.flatMap(r => [r + '.read', r + '.detail']), 'scheme-boms.read'].sort(),
      );
      assert.deepEqual([...after[1].permission_codes].sort(), [...resources.map(r => r + '.read'), 'users.read'].sort());
      assert.deepEqual([...after[2].permission_codes].sort(), [
        'design-bom.read',
        'design-fixtures.read',
        'match-records.read',
        'unknown.read',
      ]);
      for (const index of [0, 1, 2]) {
        assert.equal(after[index].revision, before[index].revision + 1);
        assert.equal(after[index].active, before[index].active);
      }
      assert.deepEqual(after.slice(3), before.slice(3));
      await client.query(sql);
      assert.deepEqual((await client.query('SELECT * FROM admin_roles ORDER BY id')).rows, after);
    } finally {
      await client.query('ROLLBACK');
      await client.end();
    }
  },
);
