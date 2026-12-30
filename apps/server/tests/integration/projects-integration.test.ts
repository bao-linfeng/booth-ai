import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { projectTestPool } from '../helpers/project-fixtures.js';
import { contractApp } from '../helpers/http-app.js';
import type { Redis } from 'ioredis';
import { registerQuoteRequestRoutes } from '../../src/http/client/quote-requests/index.js';
import { registerAuthentication } from '../../src/http/authentication.js';
import { createCustomProject, createQuoteRequest, loadQuoteContext } from '../../src/modules/projects/service.js';
import { linkProjectScheme, saveQuotation, type SchemeLinkInput } from '../../src/modules/projects/admin-service.js';
import { getProject } from '../../src/modules/projects/repository.js';
import { claimQuotationEmails, releaseQuotationEmails, renderQuotationEmail } from '../../src/modules/projects/quotation-emails.js';
import type { CustomRequestInput, QuoteInput } from '../../src/modules/projects/domain.js';
import { getMatchRanking, publishInquiryEvents } from '../../src/modules/match/analytics/events.js';
import { getDashboardAnalytics } from '../../src/modules/dashboard/analytics.js';
import { emptyRequirement } from '../../src/modules/match/domain.js';
import { addAssetVersion } from '../../src/modules/assets/service.js';
import { createReview, publishScheme, unpublishScheme } from '../../src/modules/schemes/reviews.js';
import { listDeliverables, signDeliverable } from '../../src/modules/assets/deliverables.js';

test(
  'quote transaction: concurrent retries, immutable snapshots, revision conflict and rollback',
  { skip: !process.env.PROJECT_TEST_DATABASE_URL },
  async t => {
    const pool = await projectTestPool(t);
    const id = randomUUID();
    const admin = randomUUID();
    const user = randomUUID();
    const other = randomUUID();
    const code = `project-test-${id}`;
    const projects: string[] = [];
    await pool.query("INSERT INTO admins(id,external_user_id,username,roles) VALUES($1,$2,$3,ARRAY['ROLE_ADMIN'])", [
      admin,
      Math.floor(Math.random() * 1e12),
      code,
    ]);
    await pool.query('UPDATE project_assignment_config SET default_assignee_admin_id=$1', [admin]);
    for (const uid of [user, other])
      await pool.query('INSERT INTO users(id,external_user_id,username) VALUES($1,$2,$3)', [uid, Math.floor(Math.random() * 1e12), uid]);
    const productSystem = (
      await pool.query<{ id: string }>(
        "SELECT i.id FROM dictionary_items i JOIN dictionaries d ON d.id=i.dictionary_id WHERE d.code='product_system' AND d.enabled AND i.enabled LIMIT 1",
      )
    ).rows[0]!.id;
    await pool.query(
      `INSERT INTO schemes(id,code,name,publish_status,length_mm,width_mm,height_mm,area_sqm,opening_count,product_system_id,industry_ids,zone_ids,feature_ids)
    VALUES($1,$2,$2,'published',6000,6000,3000,36,2,$3,'{}','{}','{}')`,
      [id, code, productSystem],
    );
    const sourceChecklist = randomUUID();
    for (const type of ['model', 'checklist', 'drawing', 'artwork']) {
      const asset = type === 'checklist' ? sourceChecklist : randomUUID();
      await pool.query('INSERT INTO scheme_assets(id,scheme_id,type,name) VALUES($1,$2,$3,$3)', [asset, id, type]);
      await pool.query(
        "INSERT INTO asset_versions(asset_id,object_key,original_filename,mime_type,byte_size,checksum) VALUES($1,$2,'test.png','image/png',10,'fixed-hash')",
        [asset, `project-tests/${randomUUID()}`],
      );
    }
    for (let order = 0; order < 3; order++) {
      const image = randomUUID();
      const mask = randomUUID();
      await pool.query("INSERT INTO scheme_assets(id,scheme_id,type,name,sort_order) VALUES($1,$2,'rendering','效果图',$3)", [
        image,
        id,
        order,
      ]);
      await pool.query("INSERT INTO scheme_assets(id,scheme_id,type,name,sort_order,related_asset_id) VALUES($1,$2,'mask','蒙版',$3,$4)", [
        mask,
        id,
        order,
        image,
      ]);
      for (const asset of [image, mask])
        await pool.query(
          "INSERT INTO asset_versions(asset_id,object_key,original_filename,mime_type,byte_size,checksum,width_px,height_px) VALUES($1,$2,'test.png','image/png',10,'fixed-hash',1600,900)",
          [asset, `project-tests/${randomUUID()}`],
        );
    }
    const bom = (
      await pool.query<{ id: string }>(
        "INSERT INTO scheme_boms(scheme_id,status,revision,source_asset_id,content_hash,verified_at) VALUES($1,'verified',3,$2,'bom-hash',now()) RETURNING id",
        [id, sourceChecklist],
      )
    ).rows[0]!.id;
    await pool.query(
      `INSERT INTO scheme_bom_items(bom_id,ordinal,product_name,source_quantity,source_unit,quantity,measurement_kind,
        unit_price,product_system_id,material_sku) VALUES($1,1,'杆件',2500,'mm',2.5,'length',82,$2,'FRAME')`,
      [bom, productSystem],
    );
    await pool.query(
      `INSERT INTO design_material_mappings(product_system_id,sku,erp_code,product_model,source_unit,measurement_kind,factor,
        default_unit,reference_price,reference_currency,reference_price_basis)
        VALUES($1,'FRAME','FRAME-ERP','model','mm','length',0.001,'m',85,'CNY','included')`,
      [productSystem],
    );
    await pool.query("INSERT INTO scheme_reviews(scheme_id,request_key,scheme_revision,phase,decision) VALUES($1,$2,1,'overall','pass')", [
      id,
      randomUUID(),
    ]);
    const input: QuoteInput = {
      requestKey: randomUUID(),
      schemeCode: code,
      schemeRevision: 1,
      bomRevision: 3,
      entryPoint: 'scheme_detail',
      exhibition: { name: '测试展会', countryCode: 'CN', city: '上海', startDate: '2026-11-10', endDate: '2026-11-12' },
      scopeCodes: ['materials'],
      materialBudget: { currency: 'CNY', amount: '30000' },
      customerType: 'company',
      company: '测试公司',
      contact: { name: '联系人', email: 'test@example.com' },
    };
    const preview = await loadQuoteContext(pool, code);
    assert.deepEqual(preview, {
      schemeCode: code,
      schemeRevision: 1,
      bomRevision: 3,
      drawingRevision: 1,
      artworkRevision: 1,
      materialsStatus: { bom: 'available', drawings: 'available', artworks: 'available' },
    });
    const assertUnavailable = async () => {
      await assert.rejects(loadQuoteContext(pool, code), { reason: 'SCHEME_UNAVAILABLE' });
      await assert.rejects(createQuoteRequest(pool, user, { ...input, requestKey: randomUUID() }), { reason: 'SCHEME_UNAVAILABLE' });
    };
    for (const type of ['model', 'checklist', 'rendering', 'mask', 'drawing', 'artwork']) {
      await pool.query('UPDATE scheme_assets SET is_active=false WHERE scheme_id=$1 AND type=$2', [id, type]);
      await assertUnavailable();
      await pool.query('UPDATE scheme_assets SET is_active=true WHERE scheme_id=$1 AND type=$2', [id, type]);
    }
    await pool.query("UPDATE scheme_boms SET status='pending_verification' WHERE id=$1", [bom]);
    await assertUnavailable();
    await pool.query("UPDATE scheme_boms SET status='verified' WHERE id=$1", [bom]);
    await pool.query("UPDATE scheme_reviews SET decision='reject' WHERE scheme_id=$1", [id]);
    await assertUnavailable();
    await pool.query("UPDATE scheme_reviews SET decision='pass' WHERE scheme_id=$1", [id]);
    const results = await Promise.all(Array.from({ length: 4 }, () => createQuoteRequest(pool, user, input)));
    const receipt = results[0]!.receipt;
    projects.push(receipt.projectId);
    assert.ok(results.every(result => result.receipt.projectId === receipt.projectId));
    assert.equal(results.filter(result => !result.replayed).length, 1);
    assert.equal((await pool.query('SELECT id FROM project_notification_outbox WHERE project_id=$1', [receipt.projectId])).rowCount, 1);
    await pool.query('UPDATE project_assignment_config SET default_assignee_admin_id=null');
    // 未配置默认承接人时照常受理，项目进入待分配池，受理通知只对有分配权限的人可见
    const pooled = (await createQuoteRequest(pool, other, { ...input, requestKey: randomUUID() })).receipt;
    projects.push(pooled.projectId);
    assert.equal(pooled.status, 'pending');
    assert.deepEqual(
      (
        await pool.query(
          `SELECT p.assignee_admin_id AS assignee,e.payload,o.audience FROM projects p
        JOIN project_events e ON e.project_id=p.id AND e.kind='accepted' JOIN project_notification_outbox o ON o.event_id=e.id WHERE p.id=$1`,
          [pooled.projectId],
        )
      ).rows,
      [{ assignee: null, payload: { assigneeAdminId: null, poolReason: 'unconfigured', revision: 1 }, audience: 'assigners' }],
    );
    assert.equal(
      (await pool.query('SELECT audience FROM project_notification_outbox WHERE project_id=$1', [receipt.projectId])).rows[0].audience,
      'all',
    );
    assert.deepEqual((await createQuoteRequest(pool, user, input)).receipt, receipt);
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM projects')).rows[0].count, 2);
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM project_notification_outbox')).rows[0].count, 2);
    await pool.query('UPDATE project_assignment_config SET default_assignee_admin_id=$1', [admin]);
    const redis = {
      get: async () =>
        JSON.stringify({ site: 'client', localId: user, sessionVersion: 1, expiresAt: Math.floor(Date.now() / 1000) + 3600 }),
      eval: async () => 1,
    } as unknown as Redis;
    const app = contractApp();
    registerAuthentication(app, pool, redis, 'client');
    t.after(() => app.close());
    await registerQuoteRequestRoutes(app, pool, redis);
    const headers = { authorization: 'Bearer test-token' };
    const replay = await app.inject({ method: 'POST', url: '/quote-requests', headers, payload: input });
    assert.equal(replay.statusCode, 200);
    assert.equal(replay.json().data.projectId, receipt.projectId);
    const matchId = randomUUID();
    const payload = { ...input, matchId, requestKey: randomUUID() };
    await pool.query("INSERT INTO match_attempts(id,visitor_id) VALUES($1,'test')", [matchId]);
    await pool.query(
      `INSERT INTO match_records(id,attempt_id,visitor_id,user_id,mode,status,final_requirement,result_snapshot,rules_version,dictionary_version,duration_ms)
      VALUES($1,$1,'test',$2,'filtered','matched','{}',$3,'r','d',1)`,
      [matchId, user, JSON.stringify([{ code }])],
    );
    const created = await app.inject({ method: 'POST', url: '/quote-requests', headers, payload });
    assert.equal(created.statusCode, 201);
    const createdId = created.json<{ data: { projectId: string } }>().data.projectId;
    assert.deepEqual(
      (await pool.query('SELECT match_id,scheme_code,recorded_at FROM project_match_attribution WHERE project_id=$1', [createdId])).rows,
      [{ match_id: matchId, scheme_code: code, recorded_at: null }],
    );
    assert.equal((await pool.query('SELECT 1 FROM match_events')).rowCount, 0);
    assert.equal((await getMatchRanking(pool, {})).ranking[0]?.inquiries, 1);
    const replayedInquiry = await app.inject({
      method: 'POST',
      url: '/quote-requests',
      headers,
      payload: { ...payload, matchId: randomUUID() },
    });
    assert.equal(replayedInquiry.statusCode, 200);
    assert.equal(replayedInquiry.json().data.projectId, createdId);
    assert.equal((await pool.query('SELECT 1 FROM match_events')).rowCount, 0);
    await publishInquiryEvents(pool);
    assert.equal(
      (
        await pool.query(
          `SELECT 1 FROM match_events e JOIN project_match_attribution a
      ON a.match_id=e.match_id AND a.scheme_code=e.scheme_code AND a.created_at=e.created_at
      WHERE a.project_id=$1 AND a.recorded_at IS NOT NULL`,
          [createdId],
        )
      ).rowCount,
      1,
    );
    assert.equal(
      (await pool.query("SELECT 1 FROM match_events WHERE match_id=$1 AND scheme_code=$2 AND kind='inquiry'", [matchId, code])).rowCount,
      1,
    );
    await publishInquiryEvents(pool);
    assert.equal((await getMatchRanking(pool, {})).ranking[0]?.inquiries, 1);
    assert.deepEqual((await getDashboardAnalytics(pool, ['projects.read', 'match-analytics.read'], 7)).projectOrigins, [
      { source: 'direct', created: 2, won: 0, unclaimed: 0 },
      { source: 'matched', created: 1, won: 0, unclaimed: 0 },
    ]);
    projects.push(createdId);
    assert.notEqual(createdId, receipt.projectId);
    await assert.rejects(createQuoteRequest(pool, user, { ...input, notes: '异体' }), { reason: 'IDEMPOTENCY_CONFLICT' });
    const second = await createQuoteRequest(pool, other, input);
    projects.push(second.receipt.projectId);
    assert.notEqual(second.receipt.projectId, receipt.projectId);
    const line = (await getProject(pool, second.receipt.projectId)).materials.bom!.items[0]!;
    const freight = {
      requestKey: randomUUID(),
      expectedRevision: 1,
      expectedQuotationRevision: 0,
      currency: 'CNY',
      priceBasis: 'included' as const,
      validUntil: '2099-12-31',
      validityTimeZone: 'Asia/Shanghai',
      terms: '',
      inclusions: '运费',
      exclusions: '',
      changeReason: '先核运费',
      items: [{ kind: 'transport' as const, clientLineId: 'freight', name: '运输', quantity: '1', pricingUnit: '次', unitPrice: '30' }],
    };
    await assert.rejects(saveQuotation(pool, createdId, admin, { ...freight, sendEmail: true }), { reason: 'QUOTATION_INCOMPLETE' });
    const incomplete = await saveQuotation(pool, createdId, admin, { ...freight, requestKey: randomUUID() });
    assert.equal(incomplete.quotation.completeness, 'incomplete');
    const partialQuote = await saveQuotation(pool, createdId, admin, {
      ...freight,
      requestKey: randomUUID(),
      scopeMode: 'partial',
      exclusions: '不含材料',
      expectedRevision: incomplete.projectRevision,
      expectedQuotationRevision: 1,
    });
    assert.equal(partialQuote.quotation.completeness, 'ready');
    assert.equal(partialQuote.quotation.totalAmount, '30.00');
    const priced = await saveQuotation(pool, second.receipt.projectId, admin, {
      requestKey: randomUUID(),
      expectedRevision: 1,
      expectedQuotationRevision: 0,
      currency: 'CNY',
      priceBasis: 'included',
      validUntil: '2099-12-31',
      validityTimeZone: 'Asia/Shanghai',
      terms: '',
      inclusions: '',
      exclusions: '',
      changeReason: '按方案核价',
      items: [
        {
          kind: 'material',
          clientLineId: randomUUID(),
          bomItemId: line.id,
          name: line.productName,
          quantity: line.quantity,
          pricingUnit: line.pricingUnit,
          unitPrice: line.unitPrice!,
          differenceReason: '保留原价',
        },
      ],
      sendEmail: true,
    });
    assert.equal(priced.quotation.totalAmount, '205.00');
    const [mail] = await claimQuotationEmails(pool);
    assert.ok(mail);
    const body = renderQuotationEmail(mail);
    assert.match(body.text, /CNY 205\.00/);
    assert.doesNotMatch(body.text, /保留原价|85\.000000/);
    await releaseQuotationEmails(pool, [mail.id]);
    const manualInput: CustomRequestInput = {
      requestKey: randomUUID(),
      entryPoint: 'matching_results',
      originalDescription: '需要人工确认展台方案',
      confirmedRequirements: emptyRequirement(),
      exhibition: input.exhibition,
      scopeCodes: input.scopeCodes,
      materialBudget: input.materialBudget,
      customerType: input.customerType,
      company: input.company,
      contact: input.contact,
    };
    const manual = await createCustomProject(pool, other, manualInput);
    const manualId = String(manual.receipt.projectId);
    projects.push(manualId);
    const unlinked = await getProject(pool, manualId);
    assert.equal(unlinked.sourceType, 'custom_request');
    assert.equal(unlinked.schemeCode, null);
    assert.equal(unlinked.schemeSnapshot, null);
    assert.deepEqual(unlinked.materials, {});
    const linkInput: SchemeLinkInput = {
      requestKey: randomUUID(),
      expectedRevision: 1,
      schemeCode: code,
      bomRevision: 3,
      drawingRevision: 1,
      confirmationNote: '客户已确认该方案和资料修订',
    };
    const linked = await linkProjectScheme(pool, manualId, admin, linkInput);
    assert.deepEqual(linked, {
      projectId: manualId,
      revision: 2,
      schemeCode: code,
      bomRevision: 3,
      drawingRevision: 1,
      materialsStatus: { bom: 'available', drawings: 'available', artworks: 'available' },
    });
    const linkedProject = await getProject(pool, manualId);
    assert.equal(linkedProject.sourceType, 'custom_request');
    assert.equal(linkedProject.schemeCode, code);
    assert.equal(linkedProject.revision, 2);
    assert.equal(linkedProject.status, 'pending');
    assert.deepEqual(linkedProject.request, unlinked.request);
    assert.deepEqual(linkedProject.schemeSnapshot, (await getProject(pool, receipt.projectId)).schemeSnapshot);
    assert.deepEqual(linkedProject.materials, (await getProject(pool, receipt.projectId)).materials);
    assert.equal(linkedProject.materials.bom?.items[0]?.productName, '杆件');
    const pinnedVersions = async (projectId: string) =>
      (
        await pool.query<{ asset_version_id: string }>(
          'SELECT asset_version_id FROM project_asset_versions WHERE project_id=$1 ORDER BY asset_version_id',
          [projectId],
        )
      ).rows;
    const linkedVersions = await pinnedVersions(manualId);
    assert.equal(linkedVersions.length, 10);
    assert.deepEqual(linkedVersions, await pinnedVersions(receipt.projectId));
    assert.deepEqual(await linkProjectScheme(pool, manualId, admin, linkInput), linked);
    await assert.rejects(linkProjectScheme(pool, manualId, admin, { ...linkInput, confirmationNote: '客户确认内容已变更' }), {
      reason: 'IDEMPOTENCY_CONFLICT',
    });
    // 报价申请不能重新关联方案
    await assert.rejects(linkProjectScheme(pool, receipt.projectId, admin, { ...linkInput, requestKey: randomUUID() }), {
      reason: 'SCHEME_RELINK_BLOCKED',
      statusCode: 409,
    });
    assert.equal((await pool.query("SELECT id FROM project_events WHERE project_id=$1 AND kind='scheme'", [manualId])).rowCount, 1);
    assert.equal(
      (await pool.query("SELECT payload->>'fromSchemeCode' AS from FROM project_events WHERE project_id=$1 AND kind='scheme'", [manualId]))
        .rows[0].from,
      null,
    );
    assert.equal(
      (
        await pool.query("SELECT request_key FROM project_operations WHERE actor_id=$1 AND operation='scheme' AND target=$2", [
          admin,
          manualId,
        ])
      ).rowCount,
      1,
    );
    assert.equal((await getProject(pool, manualId)).revision, 2);
    assert.deepEqual(await pinnedVersions(manualId), linkedVersions);
    // 未报价、未结束的人工需求可以重新关联方案：替换冻结的资料版本，事件记录原方案
    const relinkId = String((await createCustomProject(pool, other, { ...manualInput, requestKey: randomUUID() })).receipt.projectId);
    projects.push(relinkId);
    await linkProjectScheme(pool, relinkId, admin, { ...linkInput, requestKey: randomUUID() });
    const relinked = await linkProjectScheme(pool, relinkId, admin, {
      ...linkInput,
      requestKey: randomUUID(),
      expectedRevision: 2,
      confirmationNote: '客户改选方案',
    });
    assert.equal(relinked.revision, 3);
    assert.deepEqual(await pinnedVersions(relinkId), linkedVersions);
    assert.deepEqual(
      (
        await pool.query(
          "SELECT payload->>'fromSchemeCode' AS from,payload->>'schemeCode' AS to FROM project_events WHERE project_id=$1 AND kind='scheme' ORDER BY created_at",
          [relinkId],
        )
      ).rows,
      [
        { from: null, to: code },
        { from: code, to: code },
      ],
    );
    // 有报价修订后不能再重新关联
    await saveQuotation(pool, relinkId, admin, {
      requestKey: randomUUID(),
      expectedRevision: 3,
      expectedQuotationRevision: 0,
      currency: 'CNY',
      priceBasis: 'included',
      validUntil: '2099-12-31',
      validityTimeZone: 'Asia/Shanghai',
      items: [],
      terms: '',
      inclusions: '',
      exclusions: '',
      changeReason: '草稿',
    });
    await assert.rejects(linkProjectScheme(pool, relinkId, admin, { ...linkInput, requestKey: randomUUID(), expectedRevision: 4 }), {
      reason: 'SCHEME_RELINK_BLOCKED',
    });
    const job = randomUUID();
    const result = randomUUID();
    const themedAsset = randomUUID();
    await pool.query(
      "INSERT INTO scheme_theme_jobs(id,user_id,scheme_code,source_asset_id,offer_id,request_key,input,requested_count,status,selected_result_id,selection_revision) VALUES($1,$2,$3,$4,'test',$5,'{}',1,'succeeded',$6,1)",
      [job, user, code, randomUUID(), randomUUID(), result],
    );
    await pool.query(
      `INSERT INTO scheme_assets(id,scheme_id,type,name,metadata,source,owner_user_id,visibility) VALUES($1,$2,'artwork','私有主题',$3,'theme_generation',$4,'private')`,
      [themedAsset, id, JSON.stringify({ themeJobId: job }), user],
    );
    const themeVersion = (
      await pool.query<{ id: string }>(
        "INSERT INTO asset_versions(asset_id,object_key,original_filename,mime_type,byte_size,checksum) VALUES($1,$2,'theme.png','image/png',10,'theme-hash') RETURNING id",
        [themedAsset, `project-tests/${randomUUID()}`],
      )
    ).rows[0]!.id;
    await pool.query('INSERT INTO scheme_theme_job_results(id,job_id,ordinal,asset_id,asset_version_id) VALUES($1,$2,1,$3,$4)', [
      result,
      job,
      themedAsset,
      themeVersion,
    ]);
    assert.ok((await listDeliverables(pool, code, 'artwork')).every(asset => asset.assetId !== themedAsset));
    await assert.rejects(
      signDeliverable(pool, { signDownload: async () => '', signDownloadWithName: async () => '' }, code, 'artwork', themedAsset),
      { statusCode: 404 },
    );
    const themeInput = { ...input, requestKey: randomUUID(), themeSelection: { themeJobId: job, resultId: result, selectionRevision: 1 } };
    const themed = await createQuoteRequest(pool, user, themeInput);
    projects.push(themed.receipt.projectId);
    assert.equal(themed.receipt.materialsStatus.artworks, 'pending');
    await assert.rejects(
      createQuoteRequest(pool, other, {
        ...input,
        requestKey: randomUUID(),
        themeSelection: { themeJobId: job, resultId: result, selectionRevision: 1 },
      }),
      { reason: 'THEME_SELECTION_CHANGED' },
    );
    await pool.query('UPDATE scheme_theme_jobs SET selection_revision=2 WHERE id=$1', [job]);
    assert.equal((await createQuoteRequest(pool, user, themeInput)).receipt.projectId, themed.receipt.projectId);
    await assert.rejects(
      createQuoteRequest(pool, user, {
        ...input,
        requestKey: randomUUID(),
        themeSelection: { themeJobId: job, resultId: result, selectionRevision: 1 },
      }),
      { reason: 'THEME_SELECTION_CHANGED' },
    );
    await pool.query('DELETE FROM scheme_theme_job_results WHERE job_id=$1', [job]);
    await pool.query('DELETE FROM scheme_theme_jobs WHERE id=$1', [job]);
    // 智选需求带展位尺寸时，匹配摘要需按目录中的展位尺寸重新匹配
    const boothSpaceId = (
      await pool.query<{ id: string }>(
        `INSERT INTO dictionary_items(dictionary_id,item_value,item_label,length_mm,width_mm,height_mm)
      SELECT id,'6000-6000-3000','6 × 6 × 3 m',6000,6000,3000 FROM dictionaries WHERE code='booth_size'
      ON CONFLICT (dictionary_id,item_value) DO UPDATE SET enabled=true RETURNING id`,
      )
    ).rows[0]!.id;
    await pool.query(
      `INSERT INTO dictionary_items(dictionary_id,item_value,item_label)
       SELECT id,'2','两面开口' FROM dictionaries WHERE code='opening_count'
       ON CONFLICT (dictionary_id,item_value) DO UPDATE SET enabled=true`,
    );
    const budgetTierId = (
      await pool.query<{ id: string }>(
        "SELECT i.id FROM dictionary_items i JOIN dictionaries d ON d.id=i.dictionary_id WHERE d.code='budget_tier' AND d.enabled AND i.enabled LIMIT 1",
      )
    ).rows[0]!.id;
    const matched = await createQuoteRequest(pool, user, {
      ...input,
      requestKey: randomUUID(),
      requirementContext: {
        originalDescription: '6x6 展台',
        confirmedRequirements: {
          ...emptyRequirement(),
          boothSpaceId,
          budgetTierId,
          openingCount: 2,
          maxHeightMm: 4000,
          lengthMm: 6000,
          widthMm: 6000,
          areaM2: 36,
        },
      },
    });
    projects.push(matched.receipt.projectId);
    const matchedRequest = (await getProject(pool, matched.receipt.projectId)).request;
    assert.equal(matchedRequest.matchingSummary?.matchType, 'direct');
    assert.deepEqual(matchedRequest.matchingSummary.preferenceMisses, ['材料购买预算档位与偏好不同']);
    await assert.rejects(createQuoteRequest(pool, user, { ...input, requestKey: randomUUID(), bomRevision: 2 }), {
      reason: 'BOM_REVISION_CHANGED',
    });
    await pool.query("UPDATE scheme_bom_items SET product_name='已修改' WHERE bom_id=$1", [bom]);
    await pool.query("UPDATE design_material_mappings SET enabled=false,reference_price=90 WHERE sku='FRAME'");
    const [retry] = await claimQuotationEmails(pool);
    assert.ok(retry);
    assert.deepEqual(renderQuotationEmail(retry), body);
    assert.deepEqual(retry.quotation, mail.quotation);
    const frozen = (await getProject(pool, receipt.projectId)).materials.bom!.items[0]!;
    assert.equal(frozen.unitPrice, '82.000000');
    assert.equal(frozen.referencePrice, '85.000000');
    assert.equal(frozen.referenceCurrency, 'CNY');
    assert.equal(frozen.referencePriceBasis, 'included');
    assert.equal(frozen.sourceQuantity, '2500.000000');
    // 下架本身不改修订号。分别替换图纸与画稿并重新审核发布，不能让旧预览静默引用新版本。
    for (const type of ['drawing', 'artwork']) {
      const before = await loadQuoteContext(pool, code);
      await unpublishScheme(pool, code, admin, undefined, before.schemeRevision);
      await assert.rejects(loadQuoteContext(pool, code), { reason: 'SCHEME_UNAVAILABLE' });
      const asset = (
        await pool.query<{ id: string; revision: number }>(
          'SELECT id,revision FROM scheme_baseline_assets WHERE scheme_id=$1 AND type=$2',
          [id, type],
        )
      ).rows[0]!;
      await addAssetVersion(
        pool,
        admin,
        code,
        asset.id,
        {
          objectKey: 'project-tests/' + randomUUID(),
          originalFilename: type + '.png',
          mimeType: 'image/png',
          byteSize: 12,
          checksum: 'new-hash',
        },
        asset.revision,
      );
      const schemeRevision = before.schemeRevision + 1;
      await createReview(pool, code, admin, {
        requestKey: randomUUID(),
        schemeRevision,
        phase: 'overall',
        decision: 'pass',
        checks: { assetsComplete: true, bomVerified: true, renderingsAndMasks: true, drawingsComplete: true },
      });
      await publishScheme(pool, code, admin, schemeRevision);
      assert.equal((await loadQuoteContext(pool, code)).schemeRevision, schemeRevision);
      await assert.rejects(createQuoteRequest(pool, user, { ...input, requestKey: randomUUID(), schemeRevision: before.schemeRevision }), {
        reason: 'SCHEME_REVISION_CHANGED',
      });
    }
    const latest = await loadQuoteContext(pool, code);
    await unpublishScheme(pool, code, admin);
    assert.deepEqual((await createQuoteRequest(pool, user, input)).receipt, receipt);
    assert.deepEqual(await linkProjectScheme(pool, manualId, admin, linkInput), linked);
    const fixedManual = await getProject(pool, manualId);
    assert.equal(fixedManual.revision, 2);
    assert.deepEqual(fixedManual.schemeSnapshot, linkedProject.schemeSnapshot);
    assert.deepEqual(fixedManual.materials, linkedProject.materials);
    assert.deepEqual(await pinnedVersions(manualId), linkedVersions);
    const saved = (
      await pool.query<{
        materials_snapshot: {
          bom: {
            status: string;
            revision: number;
            verifiedAt: string;
            items: { productName: string; quantity: string; pricingUnit: string }[];
          };
        };
        assignee_admin_id: string;
      }>('SELECT materials_snapshot,assignee_admin_id FROM projects WHERE id=$1', [receipt.projectId])
    ).rows[0]!;
    assert.equal(saved.materials_snapshot.bom.status, 'available');
    assert.equal(saved.materials_snapshot.bom.revision, 3);
    assert.ok(Number.isFinite(Date.parse(saved.materials_snapshot.bom.verifiedAt)));
    assert.equal(saved.materials_snapshot.bom.items[0]?.productName, '杆件');
    assert.equal(saved.materials_snapshot.bom.items[0]?.quantity, '2.500000');
    assert.equal(saved.materials_snapshot.bom.items[0]?.pricingUnit, 'm');
    assert.ok(saved.assignee_admin_id);
    await assert.rejects(createQuoteRequest(pool, user, { ...input, requestKey: randomUUID() }), { reason: 'SCHEME_REVISION_CHANGED' });
    await assert.rejects(createQuoteRequest(pool, user, { ...input, schemeRevision: latest.schemeRevision, requestKey: randomUUID() }), {
      reason: 'SCHEME_UNAVAILABLE',
    });
    assert.equal((await pool.query('SELECT id FROM projects WHERE customer_user_id=$1', [user])).rowCount, 4);
  },
);
