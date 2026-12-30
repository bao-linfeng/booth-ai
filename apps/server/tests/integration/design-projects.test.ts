import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import sharp from 'sharp';
import { transaction } from '../../src/infra/database.js';
import { prepareAssets } from '../../src/modules/design/records/assets.js';
import type { Redis } from 'ioredis';
import { registerDesignQuotes } from '../../src/http/client/design-quotes/index.js';
import { registerClientProjectRoutes } from '../../src/http/client/projects/index.js';
import { registerAdminProjectRoutes } from '../../src/http/admin/projects/index.js';
import { registerAdminAuthorization } from '../../src/http/admin/authorization.js';
import type { Principal } from '../../src/modules/identity/principal.js';
import { confirmDesignBom } from '../../src/modules/design/bom/bom-versions.js';
import { saveQuotation } from '../../src/modules/projects/admin-service.js';
import type { QuotationInput } from '../../src/modules/projects/quotation.js';
import { getProject } from '../../src/modules/projects/repository.js';
import { contractApp } from '../helpers/http-app.js';
import { projectTestPool } from '../helpers/project-fixtures.js';

test(
  'design inquiry freezes files, survives retries and requires engineering and commercial review',
  { skip: !process.env.PROJECT_TEST_DATABASE_URL },
  async t => {
    const pool = await projectTestPool(t);
    const owner = randomUUID(),
      other = randomUUID(),
      designId = randomUUID(),
      admin = randomUUID();
    await pool.query("INSERT INTO users(id,external_user_id,username) VALUES ($1,1,'owner'),($2,2,'other')", [owner, other]);
    await pool.query("INSERT INTO admins(id,external_user_id,username,roles) VALUES($1,1,'admin',ARRAY['ROLE_ADMIN'])", [admin]);
    await pool.query('UPDATE project_assignment_config SET default_assignee_admin_id=$1', [admin]);
    const layout = {
      width: 3000,
      depth: 3000,
      height: 2495,
      walls: [{ id: 'rear', name: 'Rear', x: 0, y: 0, length: 992, thickness: 62, angle: 0 }],
      columns: [],
      fixtures: [],
      doors: [],
      checks: ['verify'],
    };
    const logo = await sharp({ create: { width: 2, height: 2, channels: 3, background: 'red' } })
      .png()
      .toBuffer();
    const designDraft = { artwork: { logo: 'data:image/png;base64,' + logo.toString('base64') } };
    await pool.query("INSERT INTO design_records(id,user_id,name,layout,draft) VALUES($1,$2,'Saved',$3,$4)", [
      designId,
      owner,
      layout,
      designDraft,
    ]);
    const objects = new Map<string, Buffer>();
    const source = new Map<string, Buffer>();
    let mode = 'fail';
    const storage = {
      signDownload: async (key: string) => 'https://storage.test/' + key,
      getBuffer: async (key: string) => (source.get(key) ?? objects.get(key))!,
      putBuffer: async (key: string, body: Buffer) => {
        if (key.startsWith('design-assets/')) {
          source.set(key, body);
          return;
        }
        objects.set(key, body);
        if (mode === 'fail') throw new Error('upload failed');
        if (mode === 'edit') await pool.query('UPDATE design_records SET revision=2 WHERE id=$1', [designId]);
      },
      deleteObject: async (key: string) => {
        objects.delete(key);
      },
    };
    const app = contractApp();
    t.after(() => app.close());
    app.decorateRequest('principal', null);
    app.addHook('onRequest', async req => {
      req.principal = { site: 'client', localId: req.headers.actor ?? owner } as Principal;
    });
    await registerDesignQuotes(app, pool, { eval: async () => 1 } as unknown as Redis, storage);
    await registerClientProjectRoutes(app, pool, storage as never);
    const path = '/design/records/' + designId + '/quote-context';
    assert.equal((await app.inject(path)).json().data.confirmationToken, null);
    const result = await app.inject({ url: path + '/recalculate', method: 'POST', payload: { expectedRevision: 1 } });
    assert.equal(result.statusCode, 200, result.body);
    const { bomVersionId, designSnapshot, designBomItems } = result.json().data;
    const row = designBomItems.find((item: { measurementKind: string | null }) => item.measurementKind);
    assert.ok(row);
    await pool.query(
      `INSERT INTO design_material_mappings(product_system_id,sku,erp_code,product_model,source_unit,measurement_kind,factor,
       default_unit,reference_price,reference_currency,reference_price_basis)
       VALUES($1,$2,'ERP-01','model',$3,$4,1,$5,85,'CNY','excluded')`,
      [designSnapshot.productSystemId, row.sku, row.sourceUnit, row.measurementKind, row.pricingUnit],
    );
    const context = await app.inject(path);
    assert.doesNotMatch(context.body, /referencePrice|referenceCurrency/);
    const { confirmationToken } = context.json().data;
    assert.notEqual(confirmationToken, result.json().data.confirmationToken);
    assert.ok(confirmationToken, result.body);
    // Changing the storage representation must not invalidate a confirmed quote.
    const prepared = await prepareAssets(pool, storage, designId, designDraft);
    await transaction(pool, async db => {
      await prepared.commit(db, 1);
      await db.query('UPDATE design_records SET draft=$2 WHERE id=$1', [designId, prepared.data]);
    });
    assert.equal(source.size, 1);
    assert.equal((await app.inject(path)).json().data.confirmationToken, confirmationToken);
    const body = {
      requestKey: randomUUID(),
      designId,
      expectedRevision: 1,
      bomVersionId,
      confirmationToken,
      confirmed: true,
      scopeCodes: ['materials'],
      customerType: 'individual',
      contact: { name: 'User', email: 'test@example.org' },
      materialBudget: { currency: 'CNY', amount: '100' },
      exhibition: { name: 'Fair', countryCode: 'CN', city: 'Shanghai', startDate: '2030-01-01', endDate: '2030-01-02' },
    };
    const submit = (actor: string = owner) =>
      app.inject({ url: '/design-quote-requests', method: 'POST', headers: { actor }, payload: body });
    assert.equal((await submit(other)).statusCode, 404);
    assert.equal((await submit()).statusCode, 503);
    assert.equal(objects.size, 0);
    mode = 'edit';
    assert.equal((await submit()).statusCode, 409);
    assert.equal(objects.size, 0);
    mode = 'ok';
    await pool.query('UPDATE design_records SET revision=1 WHERE id=$1', [designId]);
    await pool.query("ALTER TABLE project_operations ADD CONSTRAINT fail_receipt CHECK(operation<>'design.create')");
    assert.equal((await submit()).statusCode, 500);
    assert.equal(objects.size, 0);
    await pool.query('ALTER TABLE project_operations DROP CONSTRAINT fail_receipt');
    for (const table of [
      'projects',
      'project_events',
      'project_operations',
      'project_notification_outbox',
      'project_receipt_emails',
      'project_design_files',
    ])
      assert.equal((await pool.query('SELECT * FROM ' + table)).rowCount, 0);
    const responses = await Promise.all([submit(), submit()]);
    assert.deepEqual(responses.map(r => r.statusCode).sort(), [200, 201], responses[0]!.body);
    const id = responses[0]!.json().data.projectId;
    assert.equal(objects.size, 1);
    assert.deepEqual([...objects.values()][0], logo);
    source.clear();
    await pool.query("UPDATE design_records SET name='Changed',revision=2,draft=null,archived=true WHERE id=$1", [designId]);
    assert.equal((await app.inject(path)).statusCode, 404);
    const fresh = await app.inject({ url: '/design-quote-requests', method: 'POST', payload: { ...body, requestKey: randomUUID() } });
    assert.equal(fresh.statusCode, 404, fresh.body);
    assert.equal((await submit()).json().data.projectId, id);
    for (const table of [
      'projects',
      'project_events',
      'project_operations',
      'project_notification_outbox',
      'project_receipt_emails',
      'project_design_files',
    ])
      assert.equal((await pool.query('SELECT * FROM ' + table)).rowCount, 1);
    const url = '/projects/' + id;
    await pool.query('UPDATE design_material_mappings SET enabled=false,reference_price=90 WHERE sku=$1', [row.sku]);
    const detail = await app.inject(url);
    assert.equal(detail.statusCode, 200, detail.body);
    assert.doesNotMatch(detail.body, /referencePrice|referenceCurrency/);
    assert.equal(detail.json().data.designSnapshot.title, 'Saved');
    assert.equal((await app.inject({ url, headers: { actor: other } })).statusCode, 404);
    assert.equal((await app.inject('/projects?designId=' + designId)).json().data.total, 1);
    const back = contractApp();
    t.after(() => back.close());
    back.decorateRequest('principal', null);
    back.addHook('onRequest', async req => {
      req.principal = {
        site: 'admin',
        localId: admin,
        permissions: req.headers.files
          ? ['projects.read', 'projects.asset-download', 'projects.quotation', 'projects.follow-up']
          : ['projects.read'],
      } as Principal;
    });
    registerAdminAuthorization(back);
    await registerAdminProjectRoutes(back, pool, storage as never);
    const limited = await back.inject(url);
    assert.equal(limited.statusCode, 200, limited.body);
    assert.deepEqual(limited.json().data.designSnapshot.files, []);
    assert.equal((await back.inject({ url, headers: { files: 'yes' } })).json().data.designSnapshot.files.length, 1);
    const project = await getProject(pool, id);
    const frozen = project.materials.bom!.items.find(item => item.sku === row.sku);
    assert.equal(frozen?.referencePrice, '85.000000');
    assert.equal(frozen?.unitPrice, null);
    assert.equal(frozen?.sourceQuantity, row.sourceQuantity);
    assert.deepEqual(frozen?.sources, row.sources);
    const quote: QuotationInput = {
      requestKey: randomUUID(),
      expectedRevision: 1,
      expectedQuotationRevision: 0,
      currency: 'CNY',
      priceBasis: 'excluded',
      validUntil: '2099-01-01',
      validityTimeZone: 'Asia/Shanghai',
      terms: '',
      inclusions: '',
      exclusions: '',
      changeReason: 'Pricing',
      items: project.materials.bom!.items.map(item => ({
        kind: 'material',
        clientLineId: item.id,
        bomItemId: item.id,
        quantity: item.quantity,
        name: item.productName,
        model: item.productModel ?? '',
        specificationMm: item.specificationMm ?? '',
        pricingUnit: item.pricingUnit || '件',
        differenceReason: 'Reviewed',
        unitPrice: '10',
        erpCode: 'ERP',
        measurementConfirmed: true,
      })),
    };
    const send = () => saveQuotation(pool, id, admin, { ...quote, sendEmail: true });
    await assert.rejects(send(), { reason: 'QUOTATION_INCOMPLETE' });
    await confirmDesignBom(pool, bomVersionId, admin, 'Engineering approval');
    const draft = await saveQuotation(pool, id, admin, {
      ...quote,
      items: quote.items.map(i => ({ ...i, unitPrice: null, erpCode: '', measurementConfirmed: false })),
    });
    assert.equal(draft.quotation.completeness, 'incomplete');
    for (const code of ['MEASUREMENT_UNCONFIRMED', 'ERP_MISSING', 'PRICE_MISSING'])
      assert.ok(draft.quotation.validationIssues.some(i => i.startsWith(code + ':')));
    quote.expectedRevision = draft.projectRevision;
    quote.expectedQuotationRevision = 1;
    quote.requestKey = randomUUID();
    const sent = await back.inject({
      method: 'PUT',
      url: url + '/quotation',
      headers: { files: 'yes' },
      payload: { ...quote, sendEmail: true },
    });
    assert.equal(sent.statusCode, 200, sent.body);
    assert.equal(sent.json().data.status, 'pending');
    await pool.query('UPDATE design_material_mappings SET enabled=true,reference_price=99 WHERE sku=$1', [row.sku]);
    assert.deepEqual((await getProject(pool, id)).materials, project.materials);
    assert.deepEqual(
      (await pool.query('SELECT snapshot FROM project_quotation_revisions WHERE project_id=$1 AND revision=2', [id])).rows[0].snapshot,
      sent.json().data.quotation,
    );
    assert.equal((await pool.query('SELECT * FROM project_quotation_emails')).rowCount, 1);
  },
);
