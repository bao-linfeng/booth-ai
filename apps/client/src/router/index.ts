import { createRouter, createWebHistory } from 'vue-router'
import type { RouteRecordRaw } from 'vue-router'
import { externalLoginGuard } from './external-login'

export const routes: RouteRecordRaw[] = [
  { path: '/ai-workbench', name: 'AIWorkbench', component: () => import('@/pages/AIWorkbench.vue'), meta: { titleKey: 'titles.aiWorkbench' } },
  { path: '/schemes/:code/artwork', name: 'ArtworkGeneration', component: () => import('@/pages/ArtworkJob.vue'), meta: { titleKey: 'titles.artworkGeneration' } },
  { path: '/artwork-jobs/:jobId', name: 'ArtworkJob', component: () => import('@/pages/ArtworkJob.vue'), meta: { titleKey: 'titles.artworkJob' } },
  { path: '/my-projects', name: 'MyProjects', component: () => import('@/pages/MyProjects.vue'), meta: { titleKey: 'titles.myProjects' } },
  { path: '/my-projects/:projectId', name: 'MyProjectDetail', component: () => import('@/pages/MyProjects.vue'), meta: { titleKey: 'titles.projectDetail' } },
  { path: '/my-searches', name: 'MySearches', component: () => import('@/pages/MySearches.vue'), meta: { titleKey: 'titles.mySearches' } },
  { path: '/manual-request', name: 'ManualRequest', component: () => import('@/pages/ManualRequest.vue'), meta: { titleKey: 'titles.manualRequest' } },
  {
    path: '/schemes/:code/quote',
    name: 'QuoteRequest',
    component: () => import('@/pages/QuoteRequest.vue'),
    meta: { titleKey: 'titles.quoteRequest' },
  },
  {
    path: '/ai-selection',
    name: 'AISelection',
    component: () => import('@/pages/AISelection.vue'),
    meta: { titleKey: 'titles.aiSelection' },
  },
  {
    path: '/schemes/:code',
    name: 'SchemeDetail',
    component: () => import('@/pages/SchemeDetail.vue'),
    meta: { titleKey: 'titles.schemeDetail' },
  },
  {
    path: '/schemes/:code/theme',
    name: 'SchemeTheme',
    component: () => import('@/pages/SchemeTheme.vue'),
    meta: { titleKey: 'titles.schemeTheme' },
  },
  {
    path: '/theme-jobs/:jobId',
    name: 'ThemeJob',
    component: () => import('@/pages/ThemeJob.vue'),
    meta: { titleKey: 'titles.themeJob' },
  },
  {
    path: '/',
    name: 'Home',
    component: () => import('@/pages/AIWorkbench.vue'),
  },
  {
    path: '/ai-workbench/fs62',
    name: 'FS62Studio',
    component: () => import('@/pages/FS62Studio.vue'),
    meta: { titleKey: 'titles.fs62Studio' },
  },
  {
    path: '/ai-workbench/fs62/workbench',
    name: 'FS62Workbench',
    component: () => import('@/pages/FS62Workbench.vue'),
    meta: { titleKey: 'titles.fs62Workbench' },
  },
  {
    path: '/ai-workbench/fs62/layout',
    name: 'FS62Layout',
    component: () => import('@/pages/FS62Layout.vue'),
    meta: { titleKey: 'titles.fs62Workbench' },
  },
  {
    path: '/profile',
    name: 'Profile',
    component: () => import('@/pages/Profile.vue'),
    meta: { titleKey: 'titles.profile' }
  },
  {
    path: '/auth/sign-in',
    name: 'SignIn',
    component: () => import('@/pages/auth/SignIn.vue'),
    meta: { titleKey: 'titles.signIn' }
  },
  {
    path: '/:pathMatch(.*)*',
    name: 'NotFound',
    redirect: '/',
  }
]

const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior(to, from, savedPosition) {
    return savedPosition || { top: 0, behavior: 'smooth' }
  }
})

router.beforeEach(externalLoginGuard)
router.beforeEach(to => {
  if (to.path !== '/' || 'token' in to.query || 'username' in to.query) return
  return { path: '/ai-workbench', query: to.query, hash: to.hash, replace: true }
})

export default router
