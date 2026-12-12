import type { RouteRecordRaw } from 'vue-router';

const routes: RouteRecordRaw[] = [
  {
    name: 'AiWorkbench',
    path: '/ai-workbench',
    meta: { icon: 'lucide:sparkles', order: 25, title: 'AI 工作台' },
    children: [
      {
        name: 'Fs62BomVersions',
        path: 'fs62-bom',
        component: () => import('#/views/fs62-bom/index.vue'),
        meta: { icon: 'lucide:clipboard-list', title: 'FS62 方案清单' },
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
        name: 'ArtworkJobs',
        path: 'artwork-jobs',
        component: () => import('#/views/artwork-jobs/index.vue'),
        meta: { icon: 'lucide:image-plus', title: '画稿生成记录' },
      },
    ],
  },
];

export default routes;
