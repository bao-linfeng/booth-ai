import type { RouteRecordRaw } from 'vue-router';

const routes: RouteRecordRaw[] = [
  {
    name: 'AiWorkbench',
    path: '/ai-workbench',
    meta: { icon: 'lucide:sparkles', order: 25, title: 'AI 工作台' },
    children: [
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
    ],
  },
];

export default routes;
