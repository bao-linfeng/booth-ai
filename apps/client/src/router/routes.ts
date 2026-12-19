import type { RouteRecordRaw } from 'vue-router'
import { editorPath } from './editor'

const historyPage = () => import('@/pages/WorkbenchHistory.vue')
const studio = () => import('@/pages/FS62Studio.vue')

export const routes: RouteRecordRaw[] = [
  { path: '/', name: 'Home', component: () => import('@/pages/AIWorkbench.vue'), meta: { section: 'design', titleKey: 'titles.aiWorkbench' } },
  { path: '/match', name: 'AISelection', component: () => import('@/pages/AISelection.vue'), meta: { section: 'design', titleKey: 'titles.aiSelection' } },
  { path: '/design', name: 'FS62Studio', component: studio, meta: { section: 'design', titleKey: 'titles.fs62Studio' } },
  { path: '/background', name: 'Background', component: studio, meta: { section: 'design', titleKey: 'titles.background' } },
  { path: '/editor/:designId', name: 'FS62Workbench', component: () => import('@/pages/FS62Design.vue'), meta: { section: 'design', titleKey: 'titles.fs62Workbench' } },
  { path: '/custom-request', name: 'ManualRequest', component: () => import('@/pages/ManualRequest.vue'), meta: { section: 'design', titleKey: 'titles.manualRequest' } },
  { path: '/schemes/:code', name: 'SchemeDetail', component: () => import('@/pages/SchemeDetail.vue'), meta: { section: 'design', titleKey: 'titles.schemeDetail' } },
  { path: '/schemes/:code/theme', name: 'SchemeTheme', component: () => import('@/pages/SchemeTheme.vue'), meta: { section: 'design', titleKey: 'titles.schemeTheme' } },
  { path: '/schemes/:code/artwork', name: 'ArtworkGeneration', component: () => import('@/pages/ArtworkJob.vue'), meta: { section: 'design', titleKey: 'titles.artworkGeneration' } },
  { path: '/schemes/:code/quote', name: 'QuoteRequest', component: () => import('@/pages/QuoteRequest.vue'), meta: { section: 'design', titleKey: 'titles.quoteRequest' } },
  { path: '/themes/:jobId', name: 'ThemeJob', component: () => import('@/pages/ThemeJob.vue'), meta: { section: 'design', titleKey: 'titles.themeJob' } },
  { path: '/artworks/:jobId', name: 'ArtworkJob', component: () => import('@/pages/ArtworkJob.vue'), meta: { section: 'design', titleKey: 'titles.artworkJob' } },

  { path: '/history', redirect: '/history/designs' },
  { path: '/history/designs', name: 'WorkbenchHistory', component: historyPage, meta: { section: 'history', titleKey: 'aiWorkbench.myDesigns' } },
  { path: '/history/matches', name: 'MySearches', component: () => import('@/pages/MySearches.vue'), meta: { section: 'history', titleKey: 'titles.mySearches' } },
  { path: '/history/concepts', name: 'ConceptHistory', component: historyPage, meta: { section: 'history', historyTab: 'concept', titleKey: 'aiWorkbench.concepts' } },
  { path: '/history/backgrounds', name: 'BackgroundHistory', component: historyPage, meta: { section: 'history', historyTab: 'art', titleKey: 'aiWorkbench.backgrounds' } },

  { path: '/projects', name: 'MyProjects', component: () => import('@/pages/MyProjects.vue'), meta: { section: 'projects', titleKey: 'titles.myProjects' } },
  { path: '/projects/:projectId', name: 'MyProjectDetail', component: () => import('@/pages/MyProjects.vue'), meta: { section: 'projects', titleKey: 'titles.projectDetail' } },
  { path: '/profile', name: 'Profile', component: () => import('@/pages/Profile.vue'), meta: { titleKey: 'titles.profile' } },
  { path: '/login', name: 'SignIn', component: () => import('@/pages/auth/SignIn.vue'), meta: { titleKey: 'titles.signIn' } },

  // 保留旧书签、登录回跳和已分享的链接。Vue Router 自动继承 query 和 hash。
  { path: '/ai-workbench', redirect: '/' },
  { path: '/ai-selection', redirect: '/match' },
  { path: '/manual-request', redirect: '/custom-request' },
  { path: '/my-searches', redirect: '/history/matches' },
  { path: '/my-projects', redirect: '/projects' },
  { path: '/my-projects/:projectId', redirect: { name: 'MyProjectDetail' } },
  { path: '/theme-jobs/:jobId', redirect: { name: 'ThemeJob' } },
  { path: '/artwork-jobs/:jobId', redirect: { name: 'ArtworkJob' } },
  { path: '/auth/sign-in', redirect: '/login' },
  {
    path: '/ai-workbench/history',
    redirect: to => {
      const { tab, ...query } = to.query
      return { path: tab === 'art' ? '/history/backgrounds' : tab === 'concept' ? '/history/concepts' : '/history/designs', query }
    },
  },
  {
    path: '/ai-workbench/fs62',
    redirect: to => {
      const { mode, ...query } = to.query
      return { path: mode === 'art' ? '/background' : '/design', query }
    },
  },
  {
    path: '/ai-workbench/fs62/workbench',
    redirect: to => {
      const { designId, ...query } = to.query
      if (typeof designId === 'string' && designId) return { path: editorPath(designId), query }
      if (!query.fresh && !query.legacy) query.resume = '1'
      return { path: '/editor/new', query }
    },
  },
  { path: '/:pathMatch(.*)*', name: 'NotFound', redirect: '/' },
]
