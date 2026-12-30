import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { logger } from '../../src/infra/logger.js';
import { MailDeliveryError, type MailMessage } from '../../src/infra/mailer.js';
import { claimConversation, closeConversation, openConversation } from '../../src/modules/customer-service/conversations.js';
import type { Subject } from '../../src/modules/customer-service/domain.js';
import {
  csEmailBackoffSeconds,
  enqueueOfflineNotice,
  renderCsEmail,
  type CsEmail,
  type EmailContent,
} from '../../src/modules/customer-service/emails.js';
import { markCustomerRead, postAgentMessage, postCustomerMessage } from '../../src/modules/customer-service/messages.js';
import { touchCustomer } from '../../src/modules/customer-service/presence.js';
import { getSettings, offlineNotifyDelivery, settingsView, updateSettings } from '../../src/modules/customer-service/settings.js';
import { issueVisitor } from '../../src/modules/customer-service/visitors.js';
import { deliverCsEmails } from '../../src/workers/cs-emails.js';
import { csTestPool, csTestRedis, seedAdmin, seedUser } from '../helpers/cs-fixtures.js';

const email = (overrides: Partial<CsEmail> = {}): CsEmail => ({
  id: 'e1',
  conversationId: 'c1',
  kind: 'reply_notice',
  recipient: 'buyer@example.com',
  locale: 'en',
  afterSeq: '0',
  attempts: 1,
  conversationNo: 'CS-00000001',
  deleted: false,
  deferrable: true,
  ...overrides,
});
const content = (overrides: Partial<EmailContent> = {}): EmailContent => ({
  lines: [],
  total: 0,
  customer: null,
  visitor: true,
  contexts: [],
  contactEmail: 'buyer@example.com',
  ...overrides,
});

test(
  'reading replies and cancelling notices is atomic with a concurrent agent reply',
  { skip: !process.env.CS_TEST_DATABASE_URL || !process.env.CS_TEST_REDIS_URL, timeout: 20_000 },
  async t => {
    const pool = await csTestPool(t);
    const redis = csTestRedis(t);
    const viewer = { adminId: await seedAdmin(pool), supervise: false };
    const customer: Subject = { kind: 'user', userId: await seedUser(pool, 'reader@example.com') };
    const { conversation } = await openConversation(pool, redis, customer, { entryPoint: 'floating' }, 'zh');
    await postCustomerMessage(pool, redis, customer, conversation.id, { clientMessageId: randomUUID(), body: '你好', kind: 'text' }, 'zh');
    await claimConversation(pool, redis, viewer, conversation.id);
    const reply = (body: string) =>
      postAgentMessage(pool, redis, viewer, conversation.id, { clientMessageId: randomUUID(), body, kind: 'text' });
    const first = await reply('已经读到的回复');
    const lockKey = Number.parseInt(randomUUID().replaceAll('-', '').slice(0, 7), 16);
    const blocker = await pool.connect();
    const waitFor = async (check: () => Promise<boolean>) => {
      const deadline = Date.now() + 5000;
      while (!(await check())) {
        assert.ok(Date.now() < deadline, 'the controlled database interleaving reached its deadline');
        await new Promise(resolve => setTimeout(resolve, 10));
      }
    };
    await pool.query(`CREATE FUNCTION pause_notice_cancellation() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN PERFORM pg_advisory_xact_lock(${lockKey}::bigint); RETURN NEW; END $$`);
    await pool.query(`CREATE TRIGGER pause_notice_cancellation BEFORE UPDATE ON cs_email_outbox
      FOR EACH ROW WHEN (OLD.cancelled_at IS NULL AND NEW.cancelled_at IS NOT NULL)
      EXECUTE FUNCTION pause_notice_cancellation()`);
    await blocker.query('SELECT pg_advisory_lock($1::bigint)', [lockKey]);
    let reading: ReturnType<typeof markCustomerRead> | undefined;
    let replying: ReturnType<typeof reply> | undefined;
    try {
      reading = markCustomerRead(pool, redis, customer, conversation.id, first.message.seq);
      await waitFor(
        async () =>
          (await pool.query("SELECT 1 FROM pg_locks WHERE locktype='advisory' AND classid=0 AND objid=$1::oid AND NOT granted", [lockKey]))
            .rowCount === 1,
      );
      const readPid = (
        await pool.query<{ pid: number }>(
          "SELECT pid FROM pg_locks WHERE locktype='advisory' AND classid=0 AND objid=$1::oid AND NOT granted",
          [lockKey],
        )
      ).rows[0]!.pid;
      let replyFinished = false;
      replying = reply('并发到达的未读回复');
      void replying.then(
        () => {
          replyFinished = true;
        },
        () => {
          replyFinished = true;
        },
      );
      await waitFor(
        async () =>
          replyFinished ||
          (await pool.query('SELECT 1 FROM pg_stat_activity WHERE $1::int = ANY(pg_blocking_pids(pid))', [readPid])).rowCount !== 0,
      );
    } finally {
      await blocker.query('SELECT pg_advisory_unlock($1::bigint)', [lockKey]);
      blocker.release();
      await Promise.allSettled([reading, replying]);
    }
    assert.ok(reading !== undefined);
    assert.ok(replying !== undefined);
    const [read, next] = await Promise.all([reading, replying]);
    assert.equal(read.customerReadSeq, first.message.seq);
    assert.ok(next.message.seq > read.customerReadSeq);
    const notices = (
      await pool.query<{ cancelled: boolean }>(
        `SELECT cancelled_at IS NOT NULL AS cancelled FROM cs_email_outbox
       WHERE conversation_id=$1 AND kind='reply_notice' ORDER BY created_at`,
        [conversation.id],
      )
    ).rows;
    assert.deepEqual(notices, [{ cancelled: true }, { cancelled: false }], 'only the already-read reply loses its reminder');
    await pool.query('UPDATE cs_email_outbox SET due_at=now() WHERE conversation_id=$1', [conversation.id]);
    const sent: MailMessage[] = [];
    const result = await deliverCsEmails(
      pool,
      redis,
      async message => {
        sent.push(message);
      },
      'https://booth.example.com',
      logger,
    );
    assert.equal(result.delivered, 1);
    assert.equal(sent.length, 1);
    assert.match(sent[0]!.text, /并发到达的未读回复/);
    assert.doesNotMatch(sent[0]!.text, /已经读到的回复/);
  },
);

test(
  'disabling reply notices cancels pending, retrying and claimed reminders without recalling SMTP or replaying them on re-enable',
  { skip: !process.env.CS_TEST_DATABASE_URL || !process.env.CS_TEST_REDIS_URL },
  async t => {
    const pool = await csTestPool(t);
    const redis = csTestRedis(t);
    const adminId = await seedAdmin(pool, ['customer-service.read', 'customer-service.reply', 'customer-service.settings']);
    const viewer = { adminId, supervise: false };
    const toggle = async (replyEmailEnabled: boolean) => {
      const settings = await getSettings(pool);
      return updateSettings(pool, { ...settings, expectedRevision: settings.revision, replyEmailEnabled }, adminId);
    };
    const reply = (id: string, body: string) =>
      postAgentMessage(pool, redis, viewer, id, { clientMessageId: randomUUID(), body, kind: 'text' });
    const chat = async (name: string) => {
      const customer: Subject = { kind: 'user', userId: await seedUser(pool, `${name}@example.com`) };
      const {
        conversation: { id },
      } = await openConversation(pool, redis, customer, { entryPoint: 'floating' }, 'zh');
      await postCustomerMessage(pool, redis, customer, id, { clientMessageId: randomUUID(), body: '你好', kind: 'text' }, 'zh');
      await claimConversation(pool, redis, viewer, id);
      await reply(id, name);
      return id;
    };
    const sending = await chat('sending');
    const claimed = await chat('claimed');
    const retrying = await chat('retrying');
    await chat('waiting');
    await pool.query("UPDATE cs_email_outbox SET attempts=1,last_error_code='SMTP_ETIMEDOUT' WHERE conversation_id=$1", [retrying]);
    await pool.query("UPDATE cs_email_outbox SET due_at=now() - interval '1 minute' WHERE conversation_id=$1", [sending]);
    await pool.query('UPDATE cs_email_outbox SET due_at=now() WHERE conversation_id=$1', [claimed]);
    const sent: MailMessage[] = [];
    const result = await deliverCsEmails(
      pool,
      redis,
      async message => {
        sent.push(message);
        await enqueueOfflineNotice(pool, sending, ['ops@example.com'], 'zh');
        await reply(sending, '投递期间的回复');
        await toggle(false);
        await reply(claimed, '关闭期间的回复');
        await toggle(true);
      },
      'https://booth.example.com',
      logger,
    );
    assert.deepEqual(result, { delivered: 1, failed: 0, released: 0 });
    assert.deepEqual(
      sent.map(message => message.to),
      ['sending@example.com'],
    );
    const rows = (
      await pool.query(`SELECT recipient, sent_at IS NOT NULL AS sent, cancelled_at IS NOT NULL AS cancelled
      FROM cs_email_outbox ORDER BY recipient`)
    ).rows;
    assert.deepEqual(rows, [
      { recipient: 'claimed@example.com', sent: false, cancelled: true },
      { recipient: 'ops@example.com', sent: false, cancelled: false },
      { recipient: 'retrying@example.com', sent: false, cancelled: true },
      { recipient: 'sending@example.com', sent: true, cancelled: false },
      { recipient: 'waiting@example.com', sent: false, cancelled: true },
    ]);
    await reply(claimed, '重新开启后的回复');
    await pool.query("UPDATE cs_email_outbox SET due_at=now() WHERE kind='reply_notice'");
    const resumed = await deliverCsEmails(
      pool,
      redis,
      async message => {
        sent.push(message);
      },
      'https://booth.example.com',
      logger,
    );
    assert.equal(resumed.delivered, 1);
    assert.match(sent[1]!.text, /重新开启后的回复/);
    assert.doesNotMatch(sent[1]!.text, /关闭期间的回复|claimed/);
  },
);

test('reply notices use translations, cap three replies at 200 characters, escape HTML and link without credentials', () => {
  const lines = ['one', 'two', 'three', 'four'].map((body, index) => ({
    seq: String(index + 1),
    body: `原文${body}`,
    translation: index === 3 ? null : `<b>${body}</b>${'x'.repeat(300)}`,
  }));
  const rendered = renderCsEmail(email(), content({ lines: lines.slice(-3), total: 4 }), 'https://booth.example.com');
  assert.equal(rendered.subject, 'Customer service replied · CS-00000001');
  assert.match(rendered.text, /https:\/\/booth\.example\.com\/\?cs=open/);
  assert.match(rendered.text, /1 more replies/);
  assert.match(rendered.text, /原文four/, 'untranslated replies fall back to the original');
  assert.ok(!rendered.html.includes('<b>two</b>'));
  assert.ok(rendered.html.includes('&lt;b&gt;two&lt;/b&gt;'));
  assert.ok(rendered.text.split('\n').every(line => line.length <= 201));
  assert.doesNotMatch(rendered.text + rendered.html, /token|ticket|Bearer/i);
  const arabic = renderCsEmail(email({ locale: 'ar' }), content({ lines: lines.slice(0, 1), total: 1 }), 'https://booth.example.com');
  assert.match(arabic.html, /dir="rtl"/);
  assert.match(renderCsEmail(email(), content({ lines: lines.slice(0, 1), total: 1 }), 'https://x.test').html, /dir="ltr"/);
});

test('offline notices list every message with its translation, the customer and the contexts', () => {
  const rendered = renderCsEmail(
    email({ kind: 'offline_notice', locale: 'zh' }),
    content({
      lines: [
        { seq: '5', body: 'Need a quote', translation: '需要报价' },
        { seq: '6', body: 'Thanks', translation: null },
      ],
      total: 2,
      contexts: ['S-001 方案 S-001', 'PJ-00000001'],
    }),
    'https://x.test',
  );
  assert.equal(rendered.subject, '客户留言 · CS-00000001');
  assert.match(rendered.text, /访客 · buyer@example\.com/);
  assert.match(rendered.text, /Need a quote\n译文: 需要报价\n\nThanks/);
  assert.match(rendered.text, /S-001 方案 S-001；PJ-00000001/);
  assert.deepEqual([1, 2, 3, 6, 7, 8].map(csEmailBackoffSeconds), [60, 120, 240, 1920, 3600, 3600]);
});

test(
  'outbox merges offline messages, honours the 10-minute window, cancels read replies and retries failures',
  { skip: !process.env.CS_TEST_DATABASE_URL || !process.env.CS_TEST_REDIS_URL },
  async t => {
    const pool = await csTestPool(t);
    const redis = csTestRedis(t);
    const agent = await seedAdmin(pool, ['customer-service.read', 'customer-service.reply', 'customer-service.settings']);
    const settings = await getSettings(pool);
    await updateSettings(
      pool,
      { ...settings, offlineNotifyEmails: ['ops@example.com', 'lead@example.com'], expectedRevision: settings.revision },
      agent,
    );
    const visitor: Subject = { kind: 'visitor', visitorId: (await issueVisitor(pool, 'en')).visitorId };
    const { conversation } = await openConversation(pool, redis, visitor, { entryPoint: 'floating' }, 'en');
    const offline = (body: string) => ({
      clientMessageId: randomUUID(),
      body,
      kind: 'offline' as const,
      contactEmail: 'Buyer@Example.com',
    });
    await postCustomerMessage(pool, redis, visitor, conversation.id, offline('first'), 'en');
    await postCustomerMessage(pool, redis, visitor, conversation.id, offline('second'), 'en');
    const outbox = async () =>
      (
        await pool.query(`SELECT kind, recipient, after_seq::int AS "afterSeq", covered_seq::int AS "coveredSeq",
      sent_at IS NOT NULL AS sent, cancelled_at IS NOT NULL AS cancelled, failed_at IS NOT NULL AS failed, due_at > now() + interval '1 minute' AS deferred, attempts
      FROM cs_email_outbox ORDER BY created_at, recipient`)
      ).rows;
    assert.deepEqual(
      (await outbox()).map(row => [row.kind, row.recipient, row.sent]),
      [
        ['offline_notice', 'lead@example.com', false],
        ['offline_notice', 'ops@example.com', false],
      ],
    );
    assert.equal(
      (await pool.query('SELECT contact_email FROM cs_conversations WHERE id=$1', [conversation.id])).rows[0].contact_email,
      'buyer@example.com',
    );

    const sent: MailMessage[] = [];
    let failNext: Error | null = null;
    const send = async (message: MailMessage) => {
      if (failNext) {
        const error = failNext;
        failNext = null;
        throw error;
      }
      sent.push(message);
    };
    assert.deepEqual(await deliverCsEmails(pool, redis, send, 'https://booth.example.com', logger), {
      delivered: 2,
      failed: 0,
      released: 0,
    });
    assert.ok(sent.every(message => message.text.includes('first') && message.text.includes('second')));
    const lastSeq = (await pool.query("SELECT max(seq)::int AS seq FROM cs_messages WHERE kind='offline'")).rows[0].seq;
    assert.ok((await outbox()).every(row => row.sent && row.coveredSeq === lastSeq));

    await postCustomerMessage(pool, redis, visitor, conversation.id, offline('third'), 'en');
    const window = (await outbox()).filter(row => !row.sent);
    assert.deepEqual(
      window.map(row => [row.afterSeq, row.deferred]),
      [
        [lastSeq, true],
        [lastSeq, true],
      ],
      'next notice waits 10 minutes after the last one',
    );
    await pool.query('UPDATE cs_email_outbox SET due_at=now() WHERE sent_at IS NULL');
    failNext = new MailDeliveryError('SMTP_EENVELOPE', true);
    assert.deepEqual(await deliverCsEmails(pool, redis, send, 'https://booth.example.com', logger), {
      delivered: 1,
      failed: 1,
      released: 0,
    });
    assert.equal(sent.at(-1)!.text.includes('first'), false, 'later notices only carry new messages');
    assert.equal((await outbox()).filter(row => row.failed).length, 1, 'permanent failures stop retrying');
    const failedRecipient = (await pool.query('SELECT recipient FROM cs_email_outbox WHERE failed_at IS NOT NULL')).rows[0]
      .recipient as string;
    const delivery = (await settingsView(pool)).offlineNotifyDelivery;
    assert.deepEqual(
      delivery.map(item => item.recipient),
      ['ops@example.com', 'lead@example.com'],
      'delivery follows the configured order',
    );
    for (const item of delivery) {
      if (item.recipient === failedRecipient)
        assert.deepEqual([item.status, item.lastErrorCode, item.pendingCount], ['failed', 'SMTP_EENVELOPE', 0]);
      else assert.deepEqual([item.status, item.lastErrorCode, item.lastFailedAt], ['sent', null, null]);
    }
    assert.deepEqual(await offlineNotifyDelivery(pool, ['nobody@example.com']), [
      { recipient: 'nobody@example.com', status: 'idle', lastSentAt: null, lastFailedAt: null, lastErrorCode: null, pendingCount: 0 },
    ]);
    await postCustomerMessage(pool, redis, visitor, conversation.id, offline('fourth'), 'en');
    const pendingFor = (await offlineNotifyDelivery(pool, [failedRecipient]))[0]!;
    assert.deepEqual(
      [pendingFor.status, pendingFor.pendingCount],
      ['failed', 1],
      'a newer pending notice does not hide the permanent failure',
    );
    await pool.query(
      "UPDATE cs_email_outbox SET attempts=1, last_error_code='SMTP_ETIMEDOUT' WHERE recipient<>$1 AND sent_at IS NULL AND failed_at IS NULL",
      [failedRecipient],
    );
    const retrying = (
      await offlineNotifyDelivery(
        pool,
        delivery.map(item => item.recipient).filter(recipient => recipient !== failedRecipient),
      )
    )[0]!;
    assert.deepEqual([retrying.status, retrying.lastErrorCode, retrying.pendingCount], ['retrying', 'SMTP_ETIMEDOUT', 1]);
    await pool.query("UPDATE cs_email_outbox SET cancelled_at=now() WHERE kind='offline_notice' AND sent_at IS NULL AND failed_at IS NULL");

    const customer: Subject = { kind: 'user', userId: await seedUser(pool, 'Account@Example.com') };
    const chat = await openConversation(pool, redis, customer, { entryPoint: 'floating' }, 'de');
    await postCustomerMessage(
      pool,
      redis,
      customer,
      chat.conversation.id,
      { clientMessageId: randomUUID(), body: 'Hallo', kind: 'text' },
      'de',
    );
    const viewer = { adminId: agent, supervise: false };
    await claimConversation(pool, redis, viewer, chat.conversation.id);
    const reply = async (body: string) =>
      postAgentMessage(pool, redis, viewer, chat.conversation.id, { clientMessageId: randomUUID(), body, kind: 'text' });
    await reply('您好');
    await reply('还在吗');
    const timing = await pool.query(`SELECT due_at - created_at = interval '5 minutes' AS delayed,
      due_at > now() AS pending FROM cs_email_outbox WHERE kind='reply_notice'`);
    assert.deepEqual(timing.rows, [{ delayed: true, pending: true }]);
    const replies = async () =>
      (
        await pool.query(`SELECT recipient, locale, sent_at IS NOT NULL AS sent, cancelled_at IS NOT NULL AS cancelled
      FROM cs_email_outbox WHERE kind='reply_notice' ORDER BY created_at`)
      ).rows;
    assert.deepEqual(
      await replies(),
      [{ recipient: 'account@example.com', locale: 'de', sent: false, cancelled: false }],
      'replies merge into one pending notice',
    );
    const last = await reply('最后一条');
    await markCustomerRead(pool, redis, customer, chat.conversation.id, last.message.seq);
    assert.deepEqual(
      (await replies()).map(row => row.cancelled),
      [true],
      'reading everything cancels the reminder',
    );

    // 客户刚关闭面板、在线标记尚未过期时坐席回复：照常入队，到期时仍在线只顺延，不取消
    await touchCustomer(redis, chat.conversation.id);
    const seen = await reply('客户在线时也排队');
    await reply('未读的回复');
    assert.deepEqual(
      (await replies()).map(row => [row.sent, row.cancelled]),
      [
        [false, true],
        [false, false],
      ],
      'replies queue while the customer looks online',
    );
    const due = "UPDATE cs_email_outbox SET due_at=now() WHERE kind='reply_notice' AND sent_at IS NULL AND cancelled_at IS NULL";
    await pool.query(due);
    assert.deepEqual(await deliverCsEmails(pool, redis, send, 'https://booth.example.com', logger), {
      delivered: 0,
      failed: 0,
      released: 0,
    });
    const deferred = (
      await pool.query(`SELECT attempts, cancelled_at IS NOT NULL AS cancelled, due_at > now() AS later FROM cs_email_outbox
      WHERE kind='reply_notice' AND sent_at IS NULL AND cancelled_at IS NULL`)
    ).rows;
    assert.deepEqual(deferred, [{ attempts: 0, cancelled: false, later: true }], 'online customers only postpone the reminder');

    // 只读到一部分：邮件只带未读回复
    await postCustomerMessage(
      pool,
      redis,
      customer,
      chat.conversation.id,
      { clientMessageId: randomUUID(), body: 'Moment', kind: 'text' },
      'de',
    );
    await markCustomerRead(pool, redis, customer, chat.conversation.id, seen.message.seq);
    await redis.del(`cs:customer-presence:${chat.conversation.id}`);
    await pool.query(due);
    assert.deepEqual(await deliverCsEmails(pool, redis, send, 'https://booth.example.com', logger), {
      delivered: 1,
      failed: 0,
      released: 0,
    });
    assert.ok(sent.at(-1)!.text.includes('未读的回复') && !sent.at(-1)!.text.includes('客户在线时也排队'), 'read replies are left out');

    // 入队后客户已读到全部回复（但还有更晚的客户消息未读，没有在已读接口取消）：到期按已读游标取消
    const read = await reply('入队后已读');
    await postCustomerMessage(
      pool,
      redis,
      customer,
      chat.conversation.id,
      { clientMessageId: randomUUID(), body: 'Danke', kind: 'text' },
      'de',
    );
    await markCustomerRead(pool, redis, customer, chat.conversation.id, read.message.seq);
    await pool.query(due);
    assert.deepEqual(await deliverCsEmails(pool, redis, send, 'https://booth.example.com', logger), {
      delivered: 0,
      failed: 0,
      released: 0,
    });
    assert.equal((await replies()).at(-1)!.cancelled, true, 'reminders with every reply read are cancelled at delivery');

    // 一直在线但不读（页面在后台不算已读）：超过最长顺延时间后照发
    await reply('后台页面');
    await touchCustomer(redis, chat.conversation.id);
    await pool.query(`UPDATE cs_email_outbox SET due_at=now(), created_at=now() - interval '31 minutes'
      WHERE kind='reply_notice' AND sent_at IS NULL AND cancelled_at IS NULL`);
    assert.deepEqual(await deliverCsEmails(pool, redis, send, 'https://booth.example.com', logger), {
      delivered: 1,
      failed: 0,
      released: 0,
    });
    assert.match(sent.at(-1)!.text, /后台页面/);
  },
);

test(
  'claimed reminder survives a reply between empty content and cancellation, and replies during SMTP are requeued',
  { skip: !process.env.CS_TEST_DATABASE_URL || !process.env.CS_TEST_REDIS_URL, timeout: 20_000 },
  async t => {
    const pool = await csTestPool(t);
    const redis = csTestRedis(t);
    const viewer = { adminId: await seedAdmin(pool), supervise: false };
    const customer: Subject = { kind: 'user', userId: await seedUser(pool, 'reader@example.com') };
    const {
      conversation: { id },
    } = await openConversation(pool, redis, customer, { entryPoint: 'floating' }, 'zh');
    await postCustomerMessage(pool, redis, customer, id, { clientMessageId: randomUUID(), body: '你好', kind: 'text' }, 'zh');
    await claimConversation(pool, redis, viewer, id);
    const reply = (body: string) => postAgentMessage(pool, redis, viewer, id, { clientMessageId: randomUUID(), body, kind: 'text' });
    const first = await reply('已读内容');
    const sent: MailMessage[] = [];
    let failOnce = true;
    const deliver = async (database = pool) => {
      await pool.query("UPDATE cs_email_outbox SET due_at=now() WHERE kind='reply_notice'");
      return deliverCsEmails(
        database,
        redis,
        async message => {
          if (failOnce) {
            failOnce = false;
            throw new MailDeliveryError('SMTP_ETIMEDOUT', false);
          }
          sent.push(message);
          if (sent.length === 1) await reply('投递中新回复');
        },
        'https://booth.example.com',
        logger,
      );
    };
    // 让两个独立的业务事务分别在领取后、未读查询后提交，精确控制 Worker 看到的快照。
    const worker = Object.create(pool) as typeof pool;
    worker.connect = pool.connect.bind(pool);
    worker.query = (async (sql: string, values: unknown[]) => {
      const result = await pool.query(sql, values);
      if (sql.includes('FOR UPDATE SKIP LOCKED')) await markCustomerRead(pool, redis, customer, id, first.message.seq);
      if (sql.includes('SELECT m.seq, m.body')) {
        assert.equal(result.rowCount, 0);
        await reply('复核前的新回复');
      }
      return result;
    }) as typeof pool.query;
    assert.equal((await deliver(worker)).delivered, 0);
    assert.equal((await deliver()).failed, 1);
    assert.equal(sent.length, 0);
    assert.equal((await deliver()).delivered, 1);
    assert.match(sent[0]!.text, /复核前的新回复/);
    assert.doesNotMatch(sent[0]!.text, /已读内容/);
    await closeConversation(pool, redis, viewer, id);
    assert.equal((await deliver()).delivered, 1);
    assert.match(sent[1]!.text, /投递中新回复/);
    assert.doesNotMatch(sent[1]!.text, /复核前的新回复|已读内容/);
    assert.equal((await deliver()).delivered, 0);
  },
);
