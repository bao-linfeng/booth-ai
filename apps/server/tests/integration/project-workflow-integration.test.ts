import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import type { Redis } from 'ioredis';
import { projectTestPool } from '../helpers/project-fixtures.js';
import { getDashboardWorkspace } from '../../src/modules/dashboard/workspace.js';
import { contractApp } from '../helpers/http-app.js';
import { createCustomProject } from '../../src/modules/projects/service.js';
import { followUpProject, listQuotationRevisions, saveQuotation } from '../../src/modules/projects/admin-service.js';
import { getProject, listProjects } from '../../src/modules/projects/repository.js';
import { loadCustomerProgress } from '../../src/modules/projects/progress.js';
import { loadQuotationDeliveries } from '../../src/modules/projects/quotation-delivery.js';
import { claimQuotationEmails, completeQuotationEmail, failQuotationEmail } from '../../src/modules/projects/quotation-emails.js';
import { emptyRequirement } from '../../src/modules/match/domain.js';
import { registerAuthentication } from '../../src/http/authentication.js';
import { registerAdminProjectRoutes } from '../../src/http/admin/projects/index.js';
import type { createStorage } from '../../src/infra/storage.js';
import type { CustomRequestInput } from '../../src/modules/projects/domain.js';
import type { QuotationInput } from '../../src/modules/projects/quotation.js';

test(
  'project workflow: save-and-send quotation, pending → quoted, revisions, public result and follow-up filters',
  { skip: !process.env.PROJECT_TEST_DATABASE_URL },
  async t => {
    const pool = await projectTestPool(t);
    const admin = randomUUID();
    const quoter = randomUUID();
    const colleague = randomUUID();
    const user = randomUUID();
    await pool.query(`INSERT INTO admin_roles(id,name,permission_codes) VALUES (100,'QUOTER',ARRAY['projects.read','projects.quotation'])`);
    for (const [index, [id, role]] of [
      [admin, 'ROLE_ADMIN'],
      [quoter, 'QUOTER'],
      [colleague, 'ROLE_ADMIN'],
    ].entries())
      await pool.query('INSERT INTO admins(id,external_user_id,username,roles) VALUES($1,$2,$1::uuid::text,$3)', [id, index + 1, [role]]);
    await pool.query('INSERT INTO users(id,external_user_id,username) VALUES($1,1,$1::uuid::text)', [user]);
    await pool.query('UPDATE project_assignment_config SET default_assignee_admin_id=$1', [admin]);
    const input: CustomRequestInput = {
      requestKey: randomUUID(),
      entryPoint: 'matching_results',
      originalDescription: '需要报价',
      confirmedRequirements: emptyRequirement(),
      exhibition: { name: '流程展会', countryCode: 'CN', city: '上海', startDate: '2026-11-20', endDate: '2026-11-22' },
      scopeCodes: ['materials'],
      materialBudget: { currency: 'CNY', amount: '30000' },
      customerType: 'individual',
      contact: { name: '客户', email: 'workflow@example.com' },
    };
    const create = async () => String((await createCustomProject(pool, user, { ...input, requestKey: randomUUID() })).receipt.projectId);
    const id = await create();
    const quoteSteps = async (projectId: string) =>
      (await loadCustomerProgress(pool, [await getProject(pool, projectId)]))
        .get(projectId)!
        .timeline.map(row => row.step)
        .filter(step => step.startsWith('quote_'));
    const projectNo = (await getProject(pool, id)).projectNo;
    const quote: QuotationInput = {
      requestKey: randomUUID(),
      expectedRevision: 1,
      expectedQuotationRevision: 0,
      currency: 'CNY',
      priceBasis: 'excluded',
      validUntil: '2099-12-31',
      validityTimeZone: 'Asia/Shanghai',
      items: [
        {
          clientLineId: 'manual',
          kind: 'material',
          name: '定制物料',
          differenceReason: '无清单，人工核价',
          quantity: '3',
          pricingUnit: '项',
          unitPrice: '0.335',
        },
      ],
      terms: '税费另行确认',
      inclusions: '定制物料',
      exclusions: '运输与搭建',
      changeReason: '首次报价',
    };
    const revisions = async () => (await pool.query('SELECT count(*)::int AS count FROM project_quotation_revisions')).rows[0].count;

    const emails = async () =>
      (
        await pool.query(
          'SELECT project_id AS "projectId",quotation_revision AS revision,recipient,locale,requested_by AS "requestedBy" FROM project_quotation_emails ORDER BY created_at',
        )
      ).rows;
    // 修订不完整、已过有效期、客户没有邮箱或缺少跟进权限时整体失败，修订和邮件都不落库
    await assert.rejects(saveQuotation(pool, id, admin, { ...quote, items: [{ ...quote.items[0]!, unitPrice: null }], sendEmail: true }), {
      reason: 'QUOTATION_INCOMPLETE',
      statusCode: 422,
    });
    await assert.rejects(
      saveQuotation(pool, id, admin, { ...quote, requestKey: randomUUID(), validUntil: '2020-01-01', sendEmail: true }),
      { reason: 'QUOTATION_EXPIRED', statusCode: 422 },
    );
    await assert.rejects(saveQuotation(pool, id, quoter, { ...quote, requestKey: randomUUID(), sendEmail: true }), {
      statusCode: 403,
    });
    const phoneOnly = String(
      (await createCustomProject(pool, user, { ...input, requestKey: randomUUID(), contact: { name: '客户', phone: '13800000000' } }))
        .receipt.projectId,
    );
    await assert.rejects(saveQuotation(pool, phoneOnly, admin, { ...quote, requestKey: randomUUID(), sendEmail: true }), {
      reason: 'CUSTOMER_EMAIL_MISSING',
      statusCode: 422,
    });
    // 只用于上面的校验，退回待分配以免影响后面“我的项目”断言
    await pool.query('UPDATE projects SET assignee_admin_id=NULL WHERE id=$1', [phoneOnly]);
    assert.equal(await revisions(), 0);
    assert.deepEqual(await emails(), []);
    assert.deepEqual([(await getProject(pool, id)).status, (await getProject(pool, id)).revision], ['pending', 1]);

    // 待跟进项目一步保存完整报价、放入邮件队列但保留原销售阶段，项目修订只加一次；范围与条款为选填
    const sendKey = { ...quote, requestKey: randomUUID(), inclusions: '', exclusions: '', terms: '', sendEmail: true };
    const sent = await saveQuotation(pool, id, admin, sendKey);
    assert.deepEqual([sent.status, sent.projectRevision, sent.quotation.revision], ['pending', 2, 1]);
    assert.deepEqual(await saveQuotation(pool, id, admin, sendKey), JSON.parse(JSON.stringify(sent)));
    assert.deepEqual([(await getProject(pool, id)).status, (await getProject(pool, id)).revision], ['pending', 2]);
    const events = (
      await pool.query<{ kind: string; payload: Record<string, unknown> }>(
        'SELECT kind,payload FROM project_events WHERE project_id=$1 ORDER BY created_at DESC,id DESC',
        [id],
      )
    ).rows;
    assert.deepEqual(
      events.map(event => event.kind),
      ['follow-up', 'quotation', 'accepted'],
    );
    const followUp = events[0]!.payload;
    assert.equal(followUp.content, `系统报价邮件已入队 QT-${projectNo} r1`);
    assert.deepEqual([followUp.contactMethod, followUp.fromStatus, followUp.status, followUp.revision], ['email', 'pending', 'pending', 2]);
    assert.equal(followUp.quoteEvidence, undefined);
    assert.deepEqual([followUp.source, followUp.quotationRevision], ['quotation_email', 1]);
    assert.deepEqual(await quoteSteps(id), ['quote_pending']);
    assert.equal((await listQuotationRevisions(pool, id))[0]?.deliveryStatus, 'pending');
    // 旧版系统跟进带有与报价事件同一项目版本号的“凭据”，不能被当作人工发送。
    await pool.query(
      `UPDATE project_events SET payload=(payload-'source'-'quotationRevision'-'nextFollowUpAction') ||
      jsonb_build_object('status','quoted','quoteEvidence',$2::jsonb) WHERE project_id=$1 AND kind='follow-up'`,
      [id, { type: 'platform', quotationRevision: 1, sentAt: sent.quotation.createdAt, channel: 'email' }],
    );
    assert.deepEqual(await quoteSteps(id), ['quote_pending']);
    // 首封仍在队列时再次发起
    const resent = await saveQuotation(pool, id, admin, {
      ...quote,
      requestKey: randomUUID(),
      expectedRevision: 2,
      expectedQuotationRevision: 1,
      changeReason: '调价',
      sendEmail: true,
    });
    assert.deepEqual([resent.status, resent.projectRevision], ['pending', 3]);
    // 重放不重复入队；语言沿用受理回执
    assert.deepEqual(await emails(), [
      { projectId: id, revision: 1, recipient: 'workflow@example.com', locale: 'zh', requestedBy: admin },
      { projectId: id, revision: 2, recipient: 'workflow@example.com', locale: 'zh', requestedBy: admin },
    ]);
    // Worker 领取带上修订快照；送达与终态失败写入时间线，临时失败不写
    const claimed = await claimQuotationEmails(pool);
    assert.deepEqual(
      claimed.map(email => [email.quotation.revision, email.projectNo, email.contact.email, email.attempts]),
      [
        [1, projectNo, 'workflow@example.com', 1],
        [2, projectNo, 'workflow@example.com', 1],
      ],
    );
    assert.deepEqual(await claimQuotationEmails(pool), [], 'leased emails are not claimed twice');
    await completeQuotationEmail(pool, claimed[0]!.id);
    assert.equal((await getProject(pool, id)).status, 'pending');
    assert.equal(await failQuotationEmail(pool, claimed[1]!, 'SMTP_ECONNECTION', false), false);
    assert.deepEqual(await quoteSteps(id), ['quote_pending']);
    assert.equal(await failQuotationEmail(pool, claimed[1]!, 'SMTP_EENVELOPE', true), true);
    assert.deepEqual(await quoteSteps(id), ['quote_failed']);
    assert.deepEqual(
      (
        await pool.query(
          `SELECT o.recipient_admin_id,o.audience FROM project_notification_outbox o
      JOIN project_events e ON e.id=o.event_id WHERE o.project_id=$1 AND e.kind='quotation-email'`,
          [id],
        )
      ).rows,
      [{ recipient_admin_id: admin, audience: 'recipient' }],
    );
    assert.deepEqual(
      (
        await pool.query(
          `SELECT actor_admin_id AS actor,payload FROM project_events WHERE project_id=$1 AND kind='quotation-email' ORDER BY created_at`,
          [id],
        )
      ).rows,
      [
        {
          actor: null,
          payload: { status: 'delivered', quotationRevision: 1, recipient: 'workflow@example.com', errorCode: null },
        },
        {
          actor: null,
          payload: { status: 'failed', quotationRevision: 2, recipient: 'workflow@example.com', errorCode: 'SMTP_EENVELOPE' },
        },
      ],
    );
    assert.deepEqual(
      (await listQuotationRevisions(pool, id)).map(row => [row.revision, row.completeness, row.totalAmount, row.createdByName]),
      [
        [2, 'ready', '1.01', admin],
        [1, 'ready', '1.01', admin],
      ],
    );

    // 待跟进可以直接登记外部报价转为已报价
    const external = await create();
    const now = Date.now();
    const overdue = await followUpProject(pool, external, admin, {
      requestKey: randomUUID(),
      expectedRevision: 1,
      contactMethod: 'email',
      contactedAt: new Date(now - 3 * 86400000).toISOString(),
      content: '邮件发送外部报价',
      targetStatus: 'quoted',
      nextFollowUpAt: new Date(now - 2 * 86400000).toISOString(),
      quoteEvidence: { type: 'external_manual', reference: 'EXT-1', sentAt: new Date(now - 3 * 86400000).toISOString(), channel: 'email' },
    });
    assert.equal(overdue.status, 'quoted');
    assert.deepEqual(await quoteSteps(external), ['quote_sent']);

    // 跟进提醒筛选与工作台同一口径：只看未结束项目的有效排期
    const todayLater = (
      await pool.query<{ at: Date }>(
        `SELECT ((date_trunc('day',now() AT TIME ZONE 'Asia/Shanghai') + interval '1 day' - interval '1 minute') AT TIME ZONE 'Asia/Shanghai') AS at`,
      )
    ).rows[0]!.at;
    const today = await create();
    await followUpProject(pool, today, admin, {
      requestKey: randomUUID(),
      expectedRevision: 1,
      contactMethod: 'phone',
      contactedAt: new Date(now - 60000).toISOString(),
      content: '约定今天回电',
      targetStatus: 'following',
      nextFollowUpAt: todayLater.toISOString(),
    });
    const filtered = async (followUpFilter: 'overdue' | 'today') =>
      (await listProjects(pool, { followUp: followUpFilter })).items.map(item => item.projectId);
    assert.deepEqual(await filtered('overdue'), [external]);
    assert.deepEqual(await filtered('today'), [today]);
    const listed = (await listProjects(pool, {})).items;
    assert.equal(
      listed.find(item => item.projectId === external)?.nextFollowUpAt?.toISOString(),
      new Date(now - 2 * 86400000).toISOString(),
    );
    assert.equal(listed.find(item => item.projectId === id)?.nextFollowUpAt, null);

    // HTTP：mine、修订列表、客户可见结果，跟进接口不再接受 publicResult
    await pool.query('UPDATE projects SET assignee_admin_id=$2 WHERE id=$1', [today, colleague]);
    const redis = {
      get: async () =>
        JSON.stringify({ site: 'admin', localId: admin, sessionVersion: 1, expiresAt: Math.floor(Date.now() / 1000) + 3600 }),
      eval: async () => 1,
    } as unknown as Redis;
    const app = contractApp();
    t.after(() => app.close());
    registerAuthentication(app, pool, redis, 'admin');
    await registerAdminProjectRoutes(app, pool, {} as ReturnType<typeof createStorage>);
    const headers = { authorization: 'Bearer test-token' };
    const mine = await app.inject({ url: `/projects?mine=true&assigneeAdminId=${colleague}`, headers });
    assert.equal(mine.statusCode, 200);
    assert.deepEqual(
      mine
        .json()
        .data.items.map((item: { projectId: string }) => item.projectId)
        .sort(),
      [id, external].sort(),
    );
    const overdueList = await app.inject({ url: '/projects?followUp=overdue', headers });
    assert.equal(overdueList.json().data.items[0].nextFollowUpAt, new Date(now - 2 * 86400000).toISOString());
    const revisionList = await app.inject({ url: `/projects/${id}/quotation/revisions`, headers });
    assert.equal(revisionList.statusCode, 200);
    assert.deepEqual(
      revisionList.json().data.map((r: Record<string, unknown>) => [r.deliveryStatus, r.deliveryErrorCode]),
      [
        ['failed', 'SMTP_EENVELOPE'],
        ['accepted', null],
      ],
    );
    assert.deepEqual(
      revisionList.json().data.map((row: { revision: number }) => row.revision),
      [2, 1],
    );
    assert.equal((await app.inject({ url: `/projects/${randomUUID()}/quotation/revisions`, headers })).statusCode, 404);
    const rejected = await app.inject({
      method: 'POST',
      url: `/projects/${id}/follow-ups`,
      headers,
      payload: {
        requestKey: randomUUID(),
        expectedRevision: 3,
        contactMethod: 'email',
        contactedAt: new Date().toISOString(),
        content: '旧字段',
        publicResult: '不再支持',
      },
    });
    assert.equal(rejected.statusCode, 400);
    const freeChannel = await app.inject({
      method: 'POST',
      url: `/projects/${id}/follow-ups`,
      headers,
      payload: {
        requestKey: randomUUID(),
        expectedRevision: 3,
        contactMethod: 'email',
        contactedAt: new Date().toISOString(),
        content: '自由文本渠道',
        targetStatus: 'following',
        quoteEvidence: { type: 'external_manual', reference: 'X', sentAt: new Date().toISOString(), channel: '微信' },
      },
    });
    assert.equal(freeChannel.statusCode, 400);
    const published = await app.inject({
      method: 'PUT',
      url: `/projects/${id}/public-result`,
      headers,
      payload: { requestKey: randomUUID(), expectedRevision: 3, publicResult: '报价已发送，等待确认' },
    });
    assert.equal(published.statusCode, 200);
    assert.deepEqual(published.json().data, { projectId: id, revision: 4, publicResult: '报价已发送，等待确认' });
    const project = await getProject(pool, id);
    assert.deepEqual([project.publicResult, project.status, project.revision], ['报价已发送，等待确认', 'pending', 4]);
    const cleared = await app.inject({
      method: 'PUT',
      url: `/projects/${id}/public-result`,
      headers,
      payload: { requestKey: randomUUID(), expectedRevision: 4, publicResult: '  ' },
    });
    assert.equal(cleared.json().data.publicResult, null);
    const detail = (await app.inject({ url: `/projects/${id}`, headers })).json().data;
    assert.deepEqual(detail.events[0].payload, { publicResult: null, revision: 5 });
    assert.deepEqual(detail.statusTransitions, ['following', 'quoted', 'closed']);
    assert.deepEqual(detail.quotationDelivery, { revision: 2, status: 'failed', errorCode: 'SMTP_EENVELOPE' });
    assert.equal(
      detail.events.find(
        (event: { kind: string; payload: { revision: number } }) => event.kind === 'follow-up' && event.payload.revision === 2,
      ).payload.source,
      'quotation_email',
    );

    // 邮件失败后可在原销售阶段补记人工发送，仍须校验原修订及发送时间。
    const manual = (sentAt: string) =>
      followUpProject(pool, id, admin, {
        requestKey: randomUUID(),
        expectedRevision: 5,
        contactMethod: 'email',
        contactedAt: new Date().toISOString(),
        content: '已人工发送修订 2',
        targetStatus: 'quoted',
        quoteEvidence: { type: 'platform', quotationRevision: 2, sentAt, channel: 'email' },
      });
    await assert.rejects(manual('2000-01-01T00:00:00Z'), { reason: 'QUOTE_EVIDENCE_INVALID' });
    assert.deepEqual(await quoteSteps(id), ['quote_failed']);
    await manual(new Date().toISOString());
    assert.equal((await getProject(pool, id)).status, 'quoted');
    assert.equal((await quoteSteps(id)).at(-1), 'quote_sent');
    assert.equal((await listQuotationRevisions(pool, id))[0]?.deliveryStatus, 'manual');

    const delayed = await create();
    await saveQuotation(pool, delayed, admin, { ...sendKey, requestKey: randomUUID() });
    await saveQuotation(pool, delayed, admin, { ...sendKey, requestKey: randomUUID(), expectedRevision: 2, expectedQuotationRevision: 1 });
    const batch = await claimQuotationEmails(pool);
    const newest = batch.find(e => e.projectId === delayed && e.quotation.revision === 2)!;
    await failQuotationEmail(pool, newest, 'SMTP_ECONNECTION', false);
    assert.equal((await getProject(pool, delayed)).status, 'pending');
    await pool.query('UPDATE project_quotation_emails SET next_attempt_at=now() WHERE id=$1', [newest.id]);
    const [retry] = await claimQuotationEmails(pool);
    assert.equal(retry?.id, newest.id);
    await completeQuotationEmail(pool, newest.id);
    await completeQuotationEmail(pool, newest.id);
    const accepted = await getProject(pool, delayed);
    assert.deepEqual([accepted.status, accepted.revision], ['quoted', 4]);
    assert.deepEqual(await quoteSteps(delayed), ['quote_sent']);
    await failQuotationEmail(
      pool,
      batch.find(e => e.projectId === delayed && e.quotation.revision === 1)!,
      'QUOTATION_EXPIRED',
      true,
    );
    assert.deepEqual(await quoteSteps(delayed), ['quote_sent']);
    assert.deepEqual(
      (await listQuotationRevisions(pool, delayed)).map(r => [r.deliveryStatus, r.deliveryErrorCode]),
      [
        ['accepted', null],
        ['failed', 'QUOTATION_EXPIRED'],
      ],
    );
    assert.deepEqual((await app.inject({ url: `/projects/${delayed}`, headers })).json().data.quotationDelivery, {
      revision: 2,
      status: 'accepted',
      errorCode: null,
    });

    // 新报价失败后才到达的旧版受理结果仅归档，不补推项目阶段。
    const superseded = await create();
    await saveQuotation(pool, superseded, admin, { ...sendKey, requestKey: randomUUID() });
    await saveQuotation(pool, superseded, admin, {
      ...sendKey,
      requestKey: randomUUID(),
      expectedRevision: 2,
      expectedQuotationRevision: 1,
    });
    const attempts = await claimQuotationEmails(pool);
    await failQuotationEmail(
      pool,
      attempts.find(e => e.quotation.revision === 2)!,
      'SMTP_EENVELOPE',
      true,
    );
    await completeQuotationEmail(pool, attempts.find(e => e.quotation.revision === 1)!.id);
    assert.equal((await getProject(pool, superseded)).status, 'pending');
    assert.deepEqual(await quoteSteps(superseded), ['quote_failed']);
    const closed = await create();
    await saveQuotation(pool, closed, admin, { ...sendKey, requestKey: randomUUID() });
    const [queued] = await claimQuotationEmails(pool);
    await followUpProject(pool, closed, admin, {
      requestKey: randomUUID(),
      expectedRevision: 2,
      contactMethod: 'phone',
      contactedAt: new Date().toISOString(),
      content: '关闭',
      targetStatus: 'closed',
      outcome: '结案',
    });
    await completeQuotationEmail(pool, queued!.id);
    assert.equal((await getProject(pool, closed)).status, 'closed');
    // 只有历史销售阶段，无人工凭据或邮件结果，保持未确认。
    const legacy = await create();
    await pool.query(
      `INSERT INTO project_events(project_id,kind,payload)
      VALUES($1,'follow-up','{"status":"quoted","fromStatus":"following"}')`,
      [legacy],
    );
    assert.deepEqual(await quoteSteps(legacy), ['quote_unknown']);
    const ids = [id, delayed, legacy, await create()];
    const history = await loadQuotationDeliveries(pool, ids);
    const latest = await loadQuotationDeliveries(pool, ids, 'latest');
    assert.equal(history.get(delayed)?.length, 2);
    assert.equal(latest.size, 3);
    for (const projectId of ids) assert.deepEqual(latest.get(projectId), history.get(projectId)?.slice(-1));

    await t.test(
      'list and workspace preserve appointments across quote attempts and respect cancellation, closure and reopening',
      async () => {
        const scheduled = await create();
        const appointment = new Date(now - 86400000).toISOString();
        const follow = async (changes: Partial<Parameters<typeof followUpProject>[3]>) =>
          followUpProject(pool, scheduled, admin, {
            requestKey: randomUUID(),
            expectedRevision: (await getProject(pool, scheduled)).revision,
            contactMethod: 'phone',
            contactedAt: new Date(now - 3 * 86400000).toISOString(),
            content: '回访',
            ...changes,
          });
        const send = async (expectedQuotationRevision: number) =>
          saveQuotation(pool, scheduled, admin, {
            ...quote,
            requestKey: randomUUID(),
            expectedRevision: (await getProject(pool, scheduled)).revision,
            expectedQuotationRevision,
            sendEmail: true,
          });
        const checkSchedule = async (expected: string | null) => {
          const row = (await listProjects(pool, {})).items.find(item => item.projectId === scheduled)!;
          assert.equal(row.nextFollowUpAt?.toISOString() ?? null, expected);
          assert.equal((await filtered('overdue')).includes(scheduled), !!expected);
          const { projects } = await getDashboardWorkspace(pool, admin, ['projects.read']);
          const task = projects!.tasks.find(item => item.projectId === scheduled);
          assert.equal(task?.reason, expected ? 'overdue' : undefined);
          assert.equal(task?.nextFollowUpAt ?? null, expected);
        };
        await assert.rejects(follow({ nextFollowUpAction: 'set' }), { reason: 'INVALID_INPUT' });
        await assert.rejects(follow({ nextFollowUpAction: 'cancel', nextFollowUpAt: appointment }), { reason: 'INVALID_INPUT' });
        await follow({ targetStatus: 'following', nextFollowUpAction: 'set', nextFollowUpAt: appointment });
        await send(0);
        await checkSchedule(appointment);
        await send(1);
        await checkSchedule(appointment);
        const attempts = (await claimQuotationEmails(pool)).filter(email => email.projectId === scheduled);
        assert.equal(attempts.length, 2);
        await failQuotationEmail(pool, attempts[0]!, 'SMTP_EENVELOPE', true);
        await completeQuotationEmail(pool, attempts[1]!.id);
        await follow({ nextFollowUpAction: 'keep' });
        await checkSchedule(appointment);
        await follow({ nextFollowUpAction: 'cancel' });
        await send(2);
        await checkSchedule(null);
        await follow({ nextFollowUpAction: 'set', nextFollowUpAt: appointment });
        await follow({ targetStatus: 'closed', outcome: '结案' });
        await checkSchedule(null);
        await follow({ targetStatus: 'following', reopenReason: '继续沟通' });
        await checkSchedule(null);
        await follow({ nextFollowUpAction: 'set', nextFollowUpAt: appointment });
        await checkSchedule(appointment);
      },
    );
  },
);
