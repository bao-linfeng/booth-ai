import type { RouteRecordRaw } from 'vue-router';

import { createMemoryHistory, createRouter } from 'vue-router';

import { describe, expect, it } from 'vitest';

import { filterAuthorizedRoutes } from './authorized-routes';
import design from './routes/modules/design';
import match from './routes/modules/match';
import projects from './routes/modules/projects';
import system from './routes/modules/system';
import users from './routes/modules/users';

const routes: RouteRecordRaw[] = [
  ...match,
  ...design,
  ...projects,
  ...users,
  ...system,
];

describe('管理后台业务路由', () => {
  const router = createRouter({ history: createMemoryHistory(), routes });

  it('区分新建方案与编码为 create 的方案，保留特殊字符', () => {
    expect(router.resolve('/schemes/actions/create').name).toBe('SchemeCreate');
    for (const code of ['create', 'A/B #1']) {
      const { fullPath } = router.resolve({
        name: 'SchemeDetail',
        params: { code },
      });
      const detail = router.resolve(fullPath);
      expect(detail.name).toBe('SchemeDetail');
      expect(detail.params.code).toBe(code);
      expect(detail.meta.activePath).toBe('/schemes');
    }
  });

  it.each([
    ['/design/records/123', 'DesignDetail', '/design/records'],
    ['/design/layouts', 'DesignLayouts', undefined],
    ['/design/structures', 'DesignStructures', undefined],
    ['/projects/123', 'ProjectDetail', '/projects/list'],
    ['/projects/bom', 'BillOfMaterialsManagement', undefined],
    ['/projects/generation-jobs', 'GenerationJobs', undefined],
    ['/users/credits', 'CreditList', undefined],
    ['/system/prompt-templates', 'PromptTemplates', undefined],
  ] as const)('解析 %s 并选中所属菜单', (path, name, activePath) => {
    const route = router.resolve(path);
    expect(route.name).toBe(name);
    expect(route.meta.activePath).toBe(activePath);
  });

  it('仅保留授权页面，父菜单跳转至有权限的子页', () => {
    const filtered = filterAuthorizedRoutes(
      routes,
      new Set(['DesignBom', 'MatchRecords']),
    );
    expect(filtered.map((group) => group.redirect)).toEqual([
      { name: 'MatchRecords' },
      { name: 'DesignBom' },
    ]);
    const restricted = createRouter({
      history: createMemoryHistory(),
      routes: filtered,
    });
    expect(restricted.resolve('/match/records').name).toBe('MatchRecords');
    expect(restricted.resolve('/design/bom').name).toBe('DesignBom');
    expect(restricted.hasRoute('DesignDetail')).toBe(false);
    expect(restricted.hasRoute('SchemeList')).toBe(false);
  });
});
