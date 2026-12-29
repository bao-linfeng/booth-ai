import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import pg from 'pg';
import type { Redis } from 'ioredis';
import { registerAuthentication } from '../../src/http/authentication.js';
import { registerClientCreditRoutes } from '../../src/http/client/credits/index.js';
import {
  getClientCreditBalance,
  getSignInConfig,
  signInForCredits,
  updateSignInConfig,
} from '../../src/modules/credits/account-service.js';
import { contractApp } from '../helpers/http-app.js';

test(
  'sign-in configuration against PostgreSQL: only IANA timezone names are stored, every change is audited',
  {
    skip: !process.env.CREDIT_TEST_DATABASE_URL,
    timeout: 60_000,
  },
  async t => {
    const schema = `sign_in_${randomUUID().replaceAll('-', '')}`;
    const adminPool = new pg.Pool({ connectionString: process.env.CREDIT_TEST_DATABASE_URL });
    await adminPool.query(`CREATE SCHEMA ${schema}`);
    const pool = new pg.Pool({
      connectionString: process.env.CREDIT_TEST_DATABASE_URL,
      options: `-c search_path=${schema}`,
      statement_timeout: 10_000,
    });
    t.after(async () => {
      await pool.end();
      await adminPool.query(`DROP SCHEMA ${schema} CASCADE`);
      await adminPool.end();
    });
    for (const name of (await readdir(new URL('../../migrations/', import.meta.url))).filter(n => /^\d+_.+\.sql$/.test(n)).sort()) {
      await pool.query(await readFile(new URL(`../../migrations/${name}`, import.meta.url), 'utf8'));
    }
    const adminId = randomUUID();
    await pool.query("INSERT INTO admins(id,external_user_id,username,roles) VALUES($1,1,'sign-in-test',ARRAY['ROLE_ADMIN'])", [adminId]);
    const audits = async () =>
      (
        await pool.query<{ action: string; detail: unknown }>(
          "SELECT action, detail FROM admin_audit_logs WHERE target_type = 'sign_in_config' ORDER BY created_at, id",
        )
      ).rows;
    const initial = await getSignInConfig(pool);

    // 拼写错误、大小写不同的名称，以及 AT TIME ZONE 能接受但符号含义相反的 POSIX 写法，都不能写入
    for (const timezone of ['Asia/Shanghia', 'asia/shanghai', 'UTC+8']) {
      await assert.rejects(
        updateSignInConfig(pool, { enabled: true, dailyAmount: 30, timezone }, adminId),
        { statusCode: 400, reason: 'INVALID_TIMEZONE' },
        timezone,
      );
    }
    assert.deepEqual(await getSignInConfig(pool), initial);
    assert.deepEqual(await audits(), []);

    const updated = { enabled: true, dailyAmount: 30, timezone: 'America/New_York' };
    assert.deepEqual(await updateSignInConfig(pool, updated, adminId), updated);
    assert.deepEqual(await getSignInConfig(pool), updated);
    assert.deepEqual(await audits(), [{ action: 'sign_in_config.update', detail: { before: initial, after: updated } }]);

    const userId = randomUUID();
    await pool.query('INSERT INTO users(id,external_user_id,username) VALUES($1,1,$2)', [userId, 'sign-in-user']);
    const { signIn, ...receipt } = await signInForCredits(pool, userId);
    assert.deepEqual(receipt, { amount: 30, balance: 30, reserved: 0, available: 30 });
    assert.equal(signIn.signedInToday, true);
    const signDate = (
      await pool.query<{ matches: boolean }>(
        "SELECT sign_date = (CURRENT_TIMESTAMP AT TIME ZONE 'America/New_York')::date AS matches FROM sign_in_records WHERE user_id = $1",
        [userId],
      )
    ).rows[0];
    assert.equal(signDate?.matches, true);

    // 仅替换测试连接的时钟，运营日换算、并发唯一约束和写入全部由 PostgreSQL 执行。
    let now = '2026-03-08T05:00:00.000Z';
    const timedPool = {
      query: (sql: string, args: unknown[]) => pool.query(sql.replaceAll('CURRENT_TIMESTAMP', '$2::timestamptz'), [...args, now]),
    } as unknown as pg.Pool;
    const spring = await getClientCreditBalance(timedPool, userId);
    assert.equal(spring.signIn.nextRefreshAt.toISOString(), '2026-03-09T04:00:00.000Z');

    const customer = randomUUID();
    await pool.query('INSERT INTO users(id,external_user_id,username) VALUES($1,2,$2)', [customer, 'two-devices']);
    const shanghai = { ...updated, timezone: 'Asia/Shanghai' };
    await updateSignInConfig(pool, shanghai, adminId);
    const app = contractApp();
    t.after(() => app.close());
    const redis = {
      get: async () =>
        JSON.stringify({ site: 'client', localId: customer, sessionVersion: 1, expiresAt: Math.floor(Date.now() / 1000) + 3600 }),
    } as unknown as Redis;
    registerAuthentication(app, pool, redis, 'client');
    await registerClientCreditRoutes(app, timedPool);
    const read = async () => {
      const response = await app.inject({ url: '/credits/balance', headers: { authorization: 'Bearer first' } });
      assert.equal(response.statusCode, 200, response.body);
      assert.equal(response.headers['cache-control'], 'private, no-store');
      return response.json().data;
    };
    const submit = (device: string) =>
      app.inject({ method: 'POST', url: '/credits/sign-in', headers: { authorization: `Bearer ${device}` } });
    now = '2026-12-29T15:50:00.000Z';
    assert.deepEqual((await read()).signIn, {
      enabled: true,
      signedInToday: false,
      businessDate: '2026-12-29',
      serverTime: now,
      nextRefreshAt: '2026-12-29T16:00:00.000Z',
    });
    const attempts = await Promise.all([submit('first'), submit('second')]);
    assert.deepEqual(attempts.map(r => r.statusCode).sort(), [200, 409]);
    assert.equal(attempts.find(r => r.statusCode === 409)!.json().error.reason, 'ALREADY_SIGNED_IN');
    const signed = await read();
    assert.equal(signed.signIn.signedInToday, true);
    assert.equal(signed.balance, 30);
    assert.deepEqual(attempts.find(r => r.statusCode === 200)!.json().data, { ...signed, amount: 30 });
    now = '2026-12-29T16:10:00.000Z';
    assert.deepEqual((await read()).signIn, {
      enabled: true,
      signedInToday: false,
      businessDate: '2026-12-30',
      serverTime: now,
      nextRefreshAt: '2026-12-30T16:00:00.000Z',
    });
    await updateSignInConfig(pool, { ...shanghai, enabled: false }, adminId);
    assert.equal((await read()).signIn.enabled, false);
    const disabled = await submit('second');
    assert.equal(disabled.statusCode, 403);
    assert.equal(disabled.json().error.reason, 'SIGN_IN_DISABLED');
    assert.equal((await read()).balance, 30);
    await updateSignInConfig(pool, shanghai, adminId);
    assert.equal((await submit('second')).json().data.balance, 60);
    assert.equal((await pool.query('SELECT 1 FROM sign_in_records WHERE user_id=$1', [customer])).rowCount, 2);
  },
);
