import { expect, it, vi } from 'vitest';

import { listDesigns } from '#/api/core/design/records';

import { designGridOptions } from '../options';

vi.mock('#/api/core/design/records', () => ({ listDesigns: vi.fn() }));

it('设计状态筛选与关联任务、分页条件同时生效，清空后查询全部状态', async () => {
  const grid = designGridOptions(() => ({ conceptJobId: 'job-1' }));
  const query = grid.proxyConfig?.ajax?.query;
  if (!query) {
    throw new Error('Expected design grid query handler');
  }
  const params = {
    page: { currentPage: 2, pageSize: 20 },
  } as Parameters<typeof query>[0];

  await query(params, { status: 'draft', keyword: '  展台  ' });
  expect(listDesigns).toHaveBeenCalledWith(
    expect.objectContaining({
      conceptJobId: 'job-1',
      keyword: '展台',
      status: 'draft',
      page: 2,
      pageSize: 20,
    }),
  );

  await query(params, { status: 'archived' });
  expect(listDesigns).toHaveBeenLastCalledWith(
    expect.objectContaining({ conceptJobId: 'job-1', status: 'archived' }),
  );

  await query(params, {});
  expect(listDesigns).toHaveBeenLastCalledWith(
    expect.objectContaining({ conceptJobId: 'job-1', status: undefined }),
  );
});
