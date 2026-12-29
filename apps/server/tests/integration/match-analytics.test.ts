import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { registerAdminMatchRecordsRoutes } from '../../src/http/admin/match/index.js';
import { registerAdminAuthorization } from '../../src/http/admin/authorization.js';
import { recordMatchEvent } from '../../src/modules/match/analytics/events.js';
import { summarizeCoverage } from '../../src/modules/match/analytics/coverage.js';
import { contractApp } from '../helpers/http-app.js';
import { projectTestPool } from '../helpers/project-fixtures.js';

test('coverage counts distinct ready schemes and includes empty dictionary groups', () => {
  const size = { lengthMm: 3000, widthMm: 6000, heightMm: 3000 };
  const option = { id: 'id', label: 'label' };
  const catalog = {
    boothSpaces: [],
    openingCounts: [{ id: '2', label: 'two' }],
    productSystems: [option],
    styles: [option],
    industries: [option],
    budgetTiers: [option],
    zones: [option, { id: 'empty', label: 'empty' }],
    features: [],
  };
  const rows = summarizeCoverage(
    catalog,
    [size, { ...size, heightMm: 4000 }],
    [
      {
        code: 'A',
        specifications: { ...size, areaM2: 18, openingCount: 2, productSystemId: 'id', productSystemLabel: 'label' },
        styleId: 'id',
        industryIds: ['id', 'id'],
        budgetTierId: 'id',
        zoneIds: ['id'],
        images: [],
        featureIds: [],
        keywords: [],
        description: '',
      },
    ],
  );
  assert.equal(rows.length, 10);
  assert.equal(rows.filter(row => row.count === 0).length, 2);
  assert.equal(new Set(rows.filter(row => row.count === 1 && row.codes[0] === 'A').map(row => row.dimension)).size, 8);
});

test(
  'admin statistics and drilldown share dates, distinguish clarification, and enforce detail permissions',
  { skip: !process.env.PROJECT_TEST_DATABASE_URL },
  async t => {
    const pool = await projectTestPool(t);
    const attempt = randomUUID();
    await pool.query("INSERT INTO match_attempts(id,visitor_id) VALUES($1,'test')", [attempt]);
    const day = (await pool.query('SELECT current_date::text AS day')).rows[0].day;
    for (const [status, offset] of [
      ['matched', 0],
      ['no_match', 0],
      ['needs_clarification', 0],
      ['no_match', 1],
    ] as const) {
      const id = randomUUID();
      await pool.query(
        `INSERT INTO match_records(id,attempt_id,visitor_id,input_text,mode,status,final_requirement,result_snapshot,rules_version,dictionary_version,duration_ms,created_at)
 VALUES($1,$2,'test','original','filtered',$3,'{}',$4,'r','d',1,now()-$5*interval '1 day')`,
        [id, attempt, status, status === 'matched' ? '[{"code":"A"},{"code":"A"}]' : '[]', offset],
      );
      if (status === 'matched') await recordMatchEvent(pool, id, 'A', 'inquiry', null, 'test');
    }
    await pool.query("UPDATE match_records SET direct_count=3 WHERE status='matched'");
    await pool.query(
      `INSERT INTO match_records(attempt_id,visitor_id,mode,status,final_requirement,result_snapshot,rules_version,dictionary_version,duration_ms,created_at,random_count)
       SELECT $1,'test','random','matched','{}','[{"code":"B"}]','r','d',1,now()-interval '10 days',3 FROM generate_series(1,90)`,
      [attempt],
    );
    const app = contractApp();
    t.after(() => app.close());
    const permissions = ['match-analytics.read'];
    app.addHook('onRequest', async request => {
      request.principal = {
        site: 'admin',
        localId: attempt,
        roles: [],
        permissions,
        token: randomUUID(),
        session: {
          site: 'admin',
          localId: attempt,
          externalUserId: 1,
          username: 'test',
          expiresAt: Date.now() + 10000,
          loginSource: 'password',
          sessionVersion: 1,
        },
      };
    });
    registerAdminAuthorization(app);
    await registerAdminMatchRecordsRoutes(app, pool);
    const range = '?from=' + day + '&to=' + day;
    const response = await app.inject('/match/analytics' + range);
    assert.equal(response.statusCode, 200, response.body);
    const { overview, ranking, gaps, trend } = response.json().data;
    assert.deepEqual([overview.searches, overview.matchedSearches, overview.noMatchSearches, overview.clarificationSearches], [3, 1, 1, 1]);
    assert.deepEqual([ranking[0].recommendations, ranking[0].conversionRate], [1, 100]);
    assert.deepEqual([overview.filteredSearches, overview.filteredMatches, overview.directMatches, overview.randomSearches], [3, 1, 1, 0]);
    assert.deepEqual([trend[0].filteredMatches, trend[0].direct], [1, 1]);
    assert.equal(ranking[0].wonRecommendations, null);
    const randomDay = (await pool.query('SELECT (current_date-10)::text AS day')).rows[0].day;
    const random = (await app.inject('/match/analytics?from=' + randomDay + '&to=' + randomDay)).json().data.overview;
    assert.deepEqual(
      [random.filteredSearches, random.filteredMatches, random.directMatches, random.randomSearches, random.randomMatches],
      [0, 0, 0, 90, 90],
    );
    assert.equal(gaps.find((row: { dimension: string }) => row.dimension === 'reason').value, 'unknown');
    const url = '/match/records' + range + '&gapDimension=reason&gapValue=unknown';
    assert.equal((await app.inject(url)).statusCode, 403);
    permissions.push('match-records.read');
    const list = (await app.inject(url)).json().data;
    assert.equal(list.total, 1);
    assert.equal(list.data[0].inputText, '');
    const detail = '/match/records/' + list.data[0].id;
    assert.equal((await app.inject(detail)).statusCode, 403);
    permissions.push('match-records.detail');
    assert.equal((await app.inject(detail)).json().data.inputText, 'original');
  },
);
