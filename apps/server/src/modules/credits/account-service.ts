import type pg from 'pg';
import { writeAuditLog } from '../../infra/audit.js';
import { transaction } from '../../infra/database.js';

export interface SignInConfig {
  enabled: boolean;
  dailyAmount: number;
  timezone: string;
}

type BalanceRow = { balance: string; reserved: string };
/** 同一语句读取流水与生效的预占，避免结算时跨快照重复扣减。 */
const balanceColumns = `
  COALESCE((SELECT SUM(amount) FROM credit_transactions WHERE user_id=$1), 0) AS balance,
  COALESCE((SELECT SUM(reserved_amount) FROM credit_reservations WHERE user_id=$1 AND status='reserved'), 0) AS reserved`;

function balanceView(row: BalanceRow | undefined) {
  const balance = Number(row?.balance ?? 0);
  const reserved = Number(row?.reserved ?? 0);
  return { balance, reserved, available: balance - reserved };
}

export async function getCreditBalance(db: Pick<pg.Pool, 'query'>, userId: string) {
  const { rows } = await db.query<BalanceRow>(`SELECT ${balanceColumns}`, [userId]);
  return balanceView(rows[0]);
}

// 查询与发放共用数据库时钟和运营日。缺少配置行时沿用默认配置。
const signInDay = `
  config AS (
    SELECT COALESCE(enabled, true) AS enabled, COALESCE(daily_amount, 10) AS daily_amount,
           COALESCE(timezone, 'Asia/Shanghai') AS timezone
    FROM (VALUES (true)) defaults(id) LEFT JOIN sign_in_config USING (id)
  ), operation AS (
    SELECT *, (CURRENT_TIMESTAMP AT TIME ZONE timezone)::date AS business_day FROM config
  )`;

export async function getClientCreditBalance(db: Pick<pg.Pool, 'query'>, userId: string) {
  type Status = { enabled: boolean; businessDate: string; signedInToday: boolean; serverTime: Date; nextRefreshAt: Date };
  // 下一运营日的当地零点，夏令时切换当天可能与本日零点相差 23 或 25 小时。
  const { rows } = await db.query<BalanceRow & Status>(
    `WITH ${signInDay}
     SELECT ${balanceColumns}, enabled, to_char(business_day, 'YYYY-MM-DD') AS "businessDate",
            EXISTS (SELECT 1 FROM sign_in_records WHERE user_id=$1 AND sign_date=business_day) AS "signedInToday",
            CURRENT_TIMESTAMP AS "serverTime", (business_day + 1)::timestamp AT TIME ZONE timezone AS "nextRefreshAt"
     FROM operation`,
    [userId],
  );
  const { balance, reserved, ...signIn } = rows[0]!;
  return { ...balanceView({ balance, reserved }), signIn };
}

export async function getSignInConfig(pool: pg.Pool): Promise<SignInConfig> {
  const result = await pool.query<{ enabled: boolean; daily_amount: number; timezone: string }>(
    'SELECT enabled, daily_amount, timezone FROM sign_in_config WHERE id = TRUE',
  );
  const row = result.rows[0];
  if (!row) return { enabled: true, dailyAmount: 10, timezone: 'Asia/Shanghai' };
  return { enabled: row.enabled, dailyAmount: row.daily_amount, timezone: row.timezone };
}

/** 时区须为 PostgreSQL 认识的 IANA 名称，否则签到时 AT TIME ZONE 报错，所有用户都无法签到。 */
export async function updateSignInConfig(pool: pg.Pool, input: SignInConfig, adminId: string): Promise<SignInConfig> {
  const known = await pool.query('SELECT 1 FROM pg_timezone_names WHERE name = $1', [input.timezone]);
  if (!known.rows[0]) throw Object.assign(new Error('Unknown timezone'), { statusCode: 400, reason: 'INVALID_TIMEZONE' });
  return transaction(pool, async client => {
    type Row = { enabled: boolean; dailyAmount: number; timezone: string };
    const columns = 'enabled, daily_amount AS "dailyAmount", timezone';
    const before = (await client.query<Row>(`SELECT ${columns} FROM sign_in_config WHERE id = TRUE FOR UPDATE`)).rows[0] ?? null;
    const after = (
      await client.query<Row>(
        `INSERT INTO sign_in_config (id, enabled, daily_amount, timezone) VALUES (TRUE, $1, $2, $3)
       ON CONFLICT (id) DO UPDATE SET enabled = $1, daily_amount = $2, timezone = $3
       RETURNING ${columns}`,
        [input.enabled, input.dailyAmount, input.timezone],
      )
    ).rows[0]!;
    await writeAuditLog(client, {
      adminId,
      action: 'sign_in_config.update',
      targetType: 'sign_in_config',
      targetId: 'default',
      detail: { before, after },
    });
    return after;
  });
}

export async function signInForCredits(pool: pg.Pool, userId: string) {
  const result = await pool.query<{ enabled: boolean; amount: number | null }>(
    `WITH ${signInDay}, signed AS (
      INSERT INTO sign_in_records (user_id, sign_date)
      SELECT $1, business_day FROM operation WHERE enabled
      ON CONFLICT (user_id, sign_date) DO NOTHING
      RETURNING user_id
    ), award AS (
      INSERT INTO credit_transactions (user_id, kind, amount)
      SELECT user_id, 'sign_in', daily_amount FROM signed CROSS JOIN operation
      RETURNING amount
    )
    SELECT enabled, (SELECT amount FROM award) AS amount FROM operation`,
    [userId],
  );
  const { enabled, amount } = result.rows[0]!;
  if (!enabled) throw Object.assign(new Error('Sign-in rewards are currently disabled'), { statusCode: 403, reason: 'SIGN_IN_DISABLED' });
  if (amount === null) throw Object.assign(new Error('Already signed in today'), { statusCode: 409, reason: 'ALREADY_SIGNED_IN' });
  return { amount, ...(await getClientCreditBalance(pool, userId)) };
}
