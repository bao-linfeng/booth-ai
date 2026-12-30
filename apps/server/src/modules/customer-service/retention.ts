import type pg from 'pg';
import { transaction } from '../../infra/database.js';

// 保留期（设计 §8.4、D6）：6 个月到期逻辑删除，所有接口都带 deleted_at IS NULL；数据库仍保留原文，物理清除另行确定。
// 判定只依赖时间、可重复执行（计划 G2：每小时执行一次）。
const BATCH = 1000;
const pending = 'sent_at IS NULL AND cancelled_at IS NULL AND failed_at IS NULL';

async function drain(pool: pg.Pool, sql: string, after?: (db: pg.PoolClient, ids: string[]) => Promise<void>): Promise<number> {
  let total = 0;
  for (;;) {
    const count = await transaction(pool, async db => {
      const ids = (await db.query<{ id: string }>(sql, [BATCH])).rows.map(row => row.id);
      if (ids.length) await after?.(db, ids);
      return ids.length;
    });
    total += count;
    if (count < BATCH) return total;
  }
}

export async function runRetention(db: pg.Pool): Promise<{ messages: number; conversations: number; visitors: number }> {
  // Repair tasks stranded by interrupted runs of the previous non-atomic cleanup.
  await drain(
    db,
    `UPDATE cs_message_translations t SET status='failed', last_error_code='RETENTION', updated_at=now()
    WHERE (message_id,target_locale) IN (SELECT x.message_id,x.target_locale FROM cs_message_translations x
      JOIN cs_messages m ON m.id=x.message_id JOIN cs_conversations c ON c.id=m.conversation_id
      WHERE x.status='pending' AND (m.deleted_at IS NOT NULL OR c.deleted_at IS NOT NULL)
      LIMIT $1 FOR UPDATE OF x SKIP LOCKED) RETURNING message_id AS id`,
  );
  await drain(
    db,
    `UPDATE cs_email_outbox SET cancelled_at=now() WHERE id IN (
    SELECT id FROM cs_email_outbox WHERE ${pending} AND EXISTS (
      SELECT 1 FROM cs_conversations c WHERE c.id=cs_email_outbox.conversation_id AND c.deleted_at IS NOT NULL)
    LIMIT $1 FOR UPDATE SKIP LOCKED) RETURNING id`,
  );
  const failTranslations = async (client: pg.PoolClient, ids: string[]) => {
    await client.query(
      `UPDATE cs_message_translations SET status='failed', last_error_code='RETENTION', updated_at=now()
      WHERE status='pending' AND message_id=ANY($1::uuid[])`,
      [ids],
    );
  };
  const messages = await drain(
    db,
    `UPDATE cs_messages SET deleted_at=now() WHERE id IN (SELECT id FROM cs_messages
    WHERE deleted_at IS NULL AND created_at < now() - interval '6 months' LIMIT $1 FOR UPDATE SKIP LOCKED) RETURNING id`,
    failTranslations,
  );
  const conversations = await drain(
    db,
    `UPDATE cs_conversations SET deleted_at=now(),status='closed',closed_at=COALESCE(closed_at,now())
      WHERE id IN (SELECT c.id FROM cs_conversations c
        WHERE c.deleted_at IS NULL AND COALESCE(c.last_message_at,c.created_at)<now()-interval '6 months'
          AND (c.status='closed' OR (
            c.status='queued' AND c.awaiting_since IS NULL AND c.claimed_at IS NULL AND NOT c.has_offline_message
            AND COALESCE(c.last_opened_at,c.created_at)<now()-interval '6 months'
            AND NOT EXISTS (SELECT 1 FROM cs_messages m WHERE m.conversation_id=c.id AND m.kind<>'context')
          ))
        LIMIT $1 FOR UPDATE OF c SKIP LOCKED)
      RETURNING id`,
    async (client, ids) => {
      await client.query(`UPDATE cs_email_outbox SET cancelled_at=now() WHERE conversation_id=ANY($1::uuid[]) AND ${pending}`, [ids]);
      await client.query(
        `UPDATE cs_message_translations t SET status='failed', last_error_code='RETENTION', updated_at=now() FROM cs_messages m
      WHERE t.message_id=m.id AND t.status='pending' AND m.conversation_id=ANY($1::uuid[])`,
        [ids],
      );
    },
  );
  const visitors = await drain(
    db,
    `UPDATE cs_visitors SET deleted_at=now() WHERE id IN (SELECT v.id FROM cs_visitors v
    WHERE v.deleted_at IS NULL AND v.last_seen_at < now() - interval '6 months'
      AND NOT EXISTS (SELECT 1 FROM cs_conversations c WHERE c.visitor_id=v.id AND c.deleted_at IS NULL) LIMIT $1 FOR UPDATE SKIP LOCKED) RETURNING id`,
  );
  return { messages, conversations, visitors };
}
