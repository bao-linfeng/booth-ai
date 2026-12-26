import { describe, expect, it, vi } from 'vitest';

import { localGridProxy } from '../vxe-table';

vi.mock('@vben/plugins/vxe-table', () => ({ setupVbenVxeTable: vi.fn() }));
vi.mock('ant-design-vue', () => ({}));
vi.mock('../form', () => ({ useVbenForm: vi.fn() }));

describe('localGridProxy', () => {
  it('分页保留完整条数并在重新查询时读取最新筛选结果', async () => {
    const rows = [{ id: 1 }, { id: 2 }, { id: 3 }];
    let filtered = rows;
    const { ajax } = localGridProxy(() => filtered);
    const query = (currentPage: number) =>
      ajax.query({ page: { currentPage, pageSize: 2 } });
    const last = await query(2);
    expect(last.total).toBe(3);
    expect(last.items).toEqual([{ id: 3 }]);
    expect(last.items[0]).toBe(rows[2]);
    filtered = rows.slice(1);
    expect(await query(1)).toEqual({ items: [{ id: 2 }, { id: 3 }], total: 2 });
    filtered = [];
    expect(await query(1)).toEqual({ items: [], total: 0 });
  });
});
