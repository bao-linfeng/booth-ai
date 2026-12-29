import { describe, expect, it, vi } from 'vitest';

import { createFormOptions, listQuery } from './options';

vi.mock('#/api/core/projects', () => ({
  listProjectsApi: vi.fn(),
  statusLabels: {},
}));

describe('project list query', () => {
  it('工作台改派链接仅为有分配权限者预填分配筛选', () => {
    const assignment = (allowed: boolean) =>
      createFormOptions('needs_reassignment', allowed).schema.find(
        (item) => item.fieldName === 'assignment',
      )?.defaultValue;
    expect(assignment(true)).toBe('needs_reassignment');
    expect(assignment(false)).toBeUndefined();
    expect(listQuery({ mine: true, assignment: 'needs_reassignment' })).toEqual(
      { assignment: 'needs_reassignment' },
    );
  });
  it('applies "only mine" unless an assignment filter is chosen', () => {
    expect(listQuery({ mine: true, status: 'pending' })).toEqual({
      mine: true,
      status: 'pending',
    });
    expect(listQuery({ mine: false, followUp: 'overdue' })).toEqual({
      followUp: 'overdue',
    });
    // 选了分配情况时忽略「只看我负责的」，否则待分配项目永远查不到
    expect(listQuery({ mine: true, assignment: 'unassigned' })).toEqual({
      assignment: 'unassigned',
    });
  });
});
