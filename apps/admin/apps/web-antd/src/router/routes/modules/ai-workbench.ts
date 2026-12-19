import type { RouteRecordRaw } from 'vue-router';

const routes: RouteRecordRaw[] = [
  {
    name: 'AiWorkbench',
    path: '/ai-workbench',
    meta: { icon: 'lucide:sparkles', order: 25, title: 'AI 工作台' },
    children: [
      {
        name: 'Fs62Designs',
        path: 'designs',
        component: () => import('#/views/fs62-designs/index.vue'),
        meta: { icon: 'lucide:panels-top-left', title: '方案列表' },
      },
      {
        name: 'Fs62DesignDetail',
        path: 'designs/:designId',
        component: () => import('#/views/fs62-designs/detail.vue'),
        meta: {
          activePath: '/ai-workbench/designs',
          hideInMenu: true,
          title: 'AI 方案详情',
        },
      },
      {
        name: 'Fs62BomVersions',
        path: 'fs62-bom',
        component: () => import('#/views/fs62-bom/index.vue'),
        meta: { icon: 'lucide:clipboard-list', title: 'FS62 方案清单' },
      },
      {
        name: 'Fs62BomRules',
        path: 'fs62-bom-rules',
        component: () => import('#/views/fs62-bom-rules/index.vue'),
        meta: { icon: 'lucide:sliders-horizontal', title: 'FS62 算量规则' },
      },
      {
        name: 'Fs62ModelJobs',
        path: 'fs62-model-jobs',
        component: () => import('#/views/fs62-model-jobs/index.vue'),
        meta: { icon: 'lucide:box', title: '三维模型任务' },
      },
      {
        name: 'BoothConceptJobs',
        path: 'concept-jobs',
        component: () => import('#/views/booth-concept-jobs/index.vue'),
        meta: { icon: 'lucide:image', title: '概念方案' },
      },
      {
        name: 'CanvasTemplates',
        path: 'canvas-templates',
        component: () => import('#/views/canvas-templates/index.vue'),
        meta: { icon: 'lucide:layout-template', title: '官方画面模板' },
      },
      {
        name: 'Fs62FixtureModels',
        path: 'fixture-models',
        component: () => import('#/views/fixture-models/index.vue'),
        meta: { icon: 'lucide:package', title: '展具资源' },
      },
      {
        name: 'Fs62RendererAssets',
        path: 'fs62-renderer-assets',
        component: () => import('#/views/fs62-renderer-assets/index.vue'),
        meta: { icon: 'lucide:package-open', title: 'FS62 渲染资源' },
      },
      {
        name: 'ArtworkJobs',
        path: 'artwork-jobs',
        component: () => import('#/views/artwork-jobs/index.vue'),
        meta: { icon: 'lucide:image-plus', title: '画稿生成记录' },
      },
    ],
  },
];

export default routes;
