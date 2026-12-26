import { describe, expect, it, vi } from 'vitest';

import { prepareSchemeUpdate, snapshot } from '../../scheme-update';
import { describeDeletionImpact } from '../deletion-impact';

const confirm = vi.hoisted(() => vi.fn());

vi.mock('ant-design-vue', () => ({
  Modal: { confirm },
  message: { info: vi.fn() },
}));

describe('方案编辑和删除保护', () => {
  const saved = snapshot({
    name: '已发布方案',
    notes: null,
    keywords: ['展会'],
  });

  it('业务修改取消后不提交，确认后只提交变更和修订号', async () => {
    const values = { name: '修改', keywords: ['展会'] };
    confirm.mockImplementationOnce(({ onCancel }) => onCancel());
    expect(await prepareSchemeUpdate(values, saved, 4, true)).toBeNull();
    confirm.mockImplementationOnce(({ onOk }) => onOk());
    expect(await prepareSchemeUpdate(values, saved, 4, true)).toEqual({
      name: '修改',
      editRevision: 4,
    });
    expect(confirm).toHaveBeenCalledTimes(2);
    confirm.mockClear();
  });

  it('备注、空值回填和计算面积不触发下线', async () => {
    const values = {
      name: '已发布方案',
      keywords: ['展会'],
      zoneIds: [],
      notes: '',
      areaM2: 12,
    };
    expect(await prepareSchemeUpdate(values, saved, 4, true)).toBeNull();
    expect(
      await prepareSchemeUpdate({ ...values, notes: '备注' }, saved, 4, true),
    ).toEqual({
      notes: '备注',
      editRevision: 4,
    });
    expect(confirm).not.toHaveBeenCalled();
  });

  it('清空多选值传空数组，草稿无需下线确认', async () => {
    expect(
      await prepareSchemeUpdate(
        { name: '已发布方案', keywords: [] },
        saved,
        4,
        false,
      ),
    ).toEqual({
      keywords: [],
      editRevision: 4,
    });
  });

  it('列出发布历史和非零关联数', () => {
    const description = describeDeletionImpact({
      canDelete: false,
      published: false,
      previouslyPublished: true,
      assets: 1,
      uploads: 0,
      boms: 0,
      bomImports: 0,
      reviews: 0,
      children: 0,
      projects: 3,
      generationJobs: 0,
      matches: 0,
      conversations: 0,
    });
    expect(description).toContain('有发布历史');
    expect(description).toContain('项目 3 条');
    expect(description).not.toContain('上传记录');
  });
});
