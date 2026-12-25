import { expect, it, vi } from 'vitest';

import { listRuleSystems, ruleApi } from './bom-rules';

const request = vi.hoisted(() => vi.fn());
vi.mock('#/api/request', () => ({
  requestClient: { get: request, post: request, delete: request, put: request },
}));

it('每次规则操作都携带所属体系编码，发布提交对应的校验凭证', async () => {
  const base = '/v1/admin/design/bom/rules';
  const lock = { expectedVersion: 2, expectedRevision: 3 };
  const a = ruleApi('alpha');
  const b = ruleApi('beta');
  await listRuleSystems();
  expect(request).toHaveBeenCalledWith(`${base}/systems`);
  request.mockClear();
  await Promise.all([
    a.current(),
    a.draft(),
    a.version(1),
    a.versions(),
    a.restore(1, lock),
    a.discard(lock),
    a.initialize(),
    a.save({ ...lock, settings: { size: 1 }, description: '测试' }),
    a.validate(lock),
    a.simulate(lock, 'case', 'demo'),
  ]);
  for (const call of request.mock.calls) {
    expect(call.at(-1)).toMatchObject({ params: { productSystem: 'alpha' } });
  }
  await b.publish(lock, 'beta-review');
  expect(request).toHaveBeenLastCalledWith(
    `${base}/publish`,
    { ...lock, confirmed: true, reviewToken: 'beta-review' },
    { params: { productSystem: 'beta' } },
  );
});
