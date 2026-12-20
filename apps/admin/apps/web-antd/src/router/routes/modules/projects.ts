import type { RouteRecordRaw } from 'vue-router';

const routes: RouteRecordRaw[] = [
  {
    meta: {
      icon: 'lucide:briefcase-business',
      order: 15,
      title: '项目管理',
    },
    name: 'Projects',
    path: '/projects',
    children: [
      {
        name: 'ProjectList',
        path: 'list',
        component: () => import('#/views/projects/list/index.vue'),
        meta: {
          icon: 'lucide:clipboard',
          title: '项目承接',
        },
      },
      {
        name: 'GenerationJobs',
        path: 'generation-jobs',
        component: () => import('#/views/projects/generation-jobs/index.vue'),
        meta: {
          icon: 'lucide:cpu',
          title: '生成任务',
        },
      },
      {
        name: 'BillOfMaterialsManagement',
        path: 'bom',
        component: () => import('#/views/projects/bom/list.vue'),
        meta: {
          icon: 'lucide:clipboard-list',
          title: '清单管理',
        },
      },
    ],
  },
  {
    path: '/projects/:projectId',
    name: 'ProjectDetail',
    component: () => import('#/views/projects/detail.vue'),
    meta: {
      title: '项目工作区',
      hideInMenu: true,
      activePath: '/projects/list',
    },
  },
];

export default routes;
