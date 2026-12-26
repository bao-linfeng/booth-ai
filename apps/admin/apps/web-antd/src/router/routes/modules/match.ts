import type { RouteRecordRaw } from 'vue-router';

const routes: RouteRecordRaw[] = [
  {
    name: 'Match',
    path: '/match',
    meta: { icon: 'lucide:sparkles', order: 5, title: '方案匹配' },
    children: [
      {
        name: 'SchemeList',
        path: '/schemes',
        component: () => import('#/views/schemes/list/index.vue'),
        meta: {
          icon: 'lucide:layout-grid',
          title: '方案库',
        },
      },
      {
        name: 'SchemeCreate',
        path: '/schemes/actions/create',
        component: () => import('#/views/schemes/detail/Create.vue'),
        meta: {
          title: '新建方案',
          hideInMenu: true,
          activePath: '/schemes',
        },
      },
      {
        name: 'SchemeDetail',
        path: '/schemes/:code',
        component: () => import('#/views/schemes/detail/index.vue'),
        meta: {
          title: '方案详情',
          hideInMenu: true,
          activePath: '/schemes',
        },
      },
      {
        name: 'MatchRecords',
        path: 'records',
        component: () => import('#/views/match/records/index.vue'),
        meta: { icon: 'lucide:search', title: '匹配记录' },
      },
      {
        name: 'MatchAnalytics',
        path: 'analytics',
        component: () => import('#/views/match/analytics/index.vue'),
        meta: { icon: 'lucide:chart-no-axes-combined', title: '匹配统计' },
      },
    ],
  },
];

export default routes;
