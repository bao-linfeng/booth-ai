import type { RouteRecordRaw } from 'vue-router';

const routes: RouteRecordRaw[] = [
  {
    name: 'Design',
    path: '/design',
    meta: { icon: 'lucide:sparkles', order: 10, title: '展台设计' },
    children: [
      {
        name: 'DesignRecords',
        path: 'records',
        component: () => import('#/views/design/records/index.vue'),
        meta: { icon: 'lucide:panels-top-left', title: '设计记录' },
      },
      {
        name: 'DesignDetail',
        path: 'records/:designId',
        component: () => import('#/views/design/records/detail.vue'),
        meta: {
          activePath: '/design/records',
          hideInMenu: true,
          title: '设计详情',
        },
      },
      {
        name: 'DesignConcepts',
        path: 'concepts',
        component: () => import('#/views/design/concepts/index.vue'),
        meta: { icon: 'lucide:image', title: '概念图' },
      },
      {
        name: 'DesignLayouts',
        path: 'layouts',
        component: () => import('#/views/design/records/layouts.vue'),
        meta: { icon: 'lucide:layout-dashboard', title: '平面布局' },
      },
      {
        name: 'DesignBackgrounds',
        path: 'backgrounds',
        component: () => import('#/views/design/backgrounds/index.vue'),
        meta: { icon: 'lucide:image-plus', title: '背景图' },
      },
      {
        name: 'DesignStructures',
        path: 'structures',
        component: () => import('#/views/design/model-jobs/structures.vue'),
        meta: { icon: 'lucide:boxes', title: '结构预览' },
      },
      {
        name: 'DesignModelJobs',
        path: 'model-jobs',
        component: () => import('#/views/design/model-jobs/index.vue'),
        meta: { icon: 'lucide:box', title: '三维模型' },
      },
      {
        name: 'DesignBom',
        path: 'bom',
        component: () => import('#/views/design/bom/index.vue'),
        meta: { icon: 'lucide:clipboard-list', title: '设计清单' },
      },
      {
        name: 'DesignBomRules',
        path: 'bom-rules',
        component: () => import('#/views/design/bom-rules/index.vue'),
        meta: { icon: 'lucide:sliders-horizontal', title: '物料计算规则' },
      },
      {
        name: 'DesignMaterialMappings',
        path: 'material-mappings',
        component: () => import('#/views/design/material-mappings/index.vue'),
        meta: { icon: 'lucide:combine', title: '物料映射' },
      },
      {
        name: 'DesignCanvasTemplates',
        path: 'canvas-templates',
        component: () => import('#/views/design/canvas-templates/index.vue'),
        meta: { icon: 'lucide:layout-template', title: '官方画面模板' },
      },
      {
        name: 'DesignFixtures',
        path: 'fixtures',
        component: () => import('#/views/design/fixtures/index.vue'),
        meta: { icon: 'lucide:package', title: '展具资源' },
      },
      {
        name: 'DesignRendererAssets',
        path: 'renderer-assets',
        component: () => import('#/views/design/renderer-assets/index.vue'),
        meta: { icon: 'lucide:package-open', title: '渲染资源' },
      },
    ],
  },
];

export default routes;
