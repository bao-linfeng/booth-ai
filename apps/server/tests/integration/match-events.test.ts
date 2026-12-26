import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { getMatchRanking, recordMatchEvent } from '../../src/modules/match/analytics/events.js';
import { projectTestPool } from '../helpers/project-fixtures.js';

test(
  'ranking deduplicates events per recommendation and excludes untracked history from rates',
  { skip: !process.env.PROJECT_TEST_DATABASE_URL },
  async t => {
    const pool = await projectTestPool(t);
    const attempt = randomUUID();
    const current = randomUUID();
    const expired = randomUUID();
    const user = randomUUID();
    await pool.query("INSERT INTO users(id,external_user_id,username) VALUES($1,300,'event-user')", [user]);
    await pool.query("UPDATE match_tracking SET started_at=now()-interval '10 days'");
    await pool.query("INSERT INTO match_attempts(id,visitor_id) VALUES($1,'visitor')", [attempt]);
    for (const [id, days, codes, owner] of [
      [current, 0, ['A', 'A', 'B'], user],
      [expired, 8, ['A'], null],
      [randomUUID(), 11, ['A', 'C'], null],
    ] as const) {
      await pool.query(
        `INSERT INTO match_records(id,attempt_id,visitor_id,user_id,mode,status,final_requirement,result_snapshot,rules_version,dictionary_version,duration_ms,created_at)
    VALUES($1,$2,'visitor',$3,'random','matched','{}',$4,'r','d',1,now()-$5*interval '1 day')`,
        [id, attempt, owner, JSON.stringify(codes.map(code => ({ code }))), days],
      );
    }
    await recordMatchEvent(pool, current, 'B', 'detail', null, 'visitor');
    await recordMatchEvent(pool, current, 'B', 'inquiry', randomUUID(), 'visitor');
    await recordMatchEvent(pool, current, 'Z', 'detail', user, null);
    await recordMatchEvent(pool, expired, 'A', 'detail', null, 'visitor');
    assert.equal((await pool.query('SELECT * FROM match_events')).rowCount, 0);
    for (const kind of ['detail', 'inquiry', 'detail', 'inquiry'] as const) await recordMatchEvent(pool, current, 'A', kind, user, null);
    const { ranking } = await getMatchRanking(pool, {});
    assert.deepEqual(ranking[0], {
      schemeCode: 'A',
      recommendations: 3,
      trackedRecommendations: 2,
      detailClicks: 1,
      brandAdjustments: 0,
      projectSaves: 1,
      inquiries: 1,
      clickRate: 50,
      conversionRate: 50,
    });
    assert.equal(ranking[1]?.clickRate, 0);
    assert.equal(ranking[2]?.conversionRate, null);
    assert.equal(ranking[2]?.detailClicks, null);
    const filtered = await getMatchRanking(pool, { schemeCode: 'A', from: new Date(Date.now() - 86400000).toISOString().slice(0, 10) });
    assert.equal(filtered.ranking.length, 1);
    assert.equal(filtered.ranking[0]?.conversionRate, 100);
  },
);
