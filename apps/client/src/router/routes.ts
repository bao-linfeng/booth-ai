import type { RouteRecordRaw } from 'vue-router'

const designPage = () => import('@/pages/Design.vue')
const artworkPage = () => import('@/pages/Artwork.vue')
const historyPage = () => import('@/pages/History.vue')
const projectsPage = () => import('@/pages/Projects.vue')

export const routes: RouteRecordRaw[] = [
  { path: '/', name: 'Home', component: () => import('@/pages/Home.vue'), meta: { section: 'design', titleKey: 'titles.aiWorkbench' } },
  { path: '/match', name: 'Match', component: () => import('@/pages/Match.vue'), meta: { section: 'design', titleKey: 'titles.aiSelection' } },
  { path: '/design', name: 'Design', component: designPage, meta: { section: 'design', titleKey: 'titles.designStudio' } },
  { path: '/design/:designId/quote', name: 'DesignQuote', component: () => import('@/pages/DesignQuote.vue'), meta: { section: 'design', titleKey: 'projects.sourceDesignQuote' } },
  { path: '/background', name: 'Background', component: designPage, meta: { section: 'design', titleKey: 'titles.background' } },
  { path: '/editor/:designId', name: 'Editor', component: () => import('@/pages/Editor.vue'), meta: { section: 'design', titleKey: 'titles.designWorkbench' } },
  { path: '/custom-request', name: 'CustomRequest', component: () => import('@/pages/CustomRequest.vue'), meta: { section: 'design', titleKey: 'titles.manualRequest' } },
  { path: '/schemes/:code', name: 'SchemeDetail', component: () => import('@/pages/SchemeDetail.vue'), meta: { section: 'design', titleKey: 'titles.schemeDetail' } },
  { path: '/schemes/:code/theme', name: 'SchemeTheme', component: () => import('@/pages/SchemeTheme.vue'), meta: { section: 'design', titleKey: 'titles.schemeTheme' } },
  { path: '/schemes/:code/artwork', name: 'SchemeArtwork', component: artworkPage, meta: { section: 'design', titleKey: 'titles.artworkGeneration' } },
  { path: '/schemes/:code/quote', name: 'SchemeQuote', component: () => import('@/pages/SchemeQuote.vue'), meta: { section: 'design', titleKey: 'titles.quoteRequest' } },
  { path: '/themes/:jobId', name: 'Theme', component: () => import('@/pages/Theme.vue'), meta: { section: 'design', titleKey: 'titles.themeJob' } },
  { path: '/artworks/:jobId', name: 'Artwork', component: artworkPage, meta: { section: 'design', titleKey: 'titles.artworkJob' } },

  { path: '/history', redirect: '/history/designs' },
  { path: '/history/designs', name: 'HistoryDesigns', component: historyPage, meta: { section: 'history', titleKey: 'aiWorkbench.myDesigns' } },
  { path: '/history/matches', name: 'HistoryMatches', component: () => import('@/pages/HistoryMatches.vue'), meta: { section: 'history', titleKey: 'titles.mySearches' } },
  { path: '/history/concepts', name: 'HistoryConcepts', component: historyPage, meta: { section: 'history', historyTab: 'concept', titleKey: 'aiWorkbench.concepts' } },
  { path: '/history/backgrounds', name: 'HistoryBackgrounds', component: historyPage, meta: { section: 'history', historyTab: 'art', titleKey: 'aiWorkbench.backgrounds' } },

  { path: '/projects', name: 'Projects', component: projectsPage, meta: { section: 'projects', titleKey: 'titles.myProjects' } },
  { path: '/projects/:projectId', name: 'ProjectDetail', component: projectsPage, meta: { section: 'projects', titleKey: 'titles.projectDetail' } },
  { path: '/profile', name: 'Profile', component: () => import('@/pages/Profile.vue'), meta: { titleKey: 'titles.profile' } },
  { path: '/login', name: 'Login', component: () => import('@/pages/Login.vue'), meta: { titleKey: 'titles.signIn' } },

  { path: '/:pathMatch(.*)*', name: 'NotFound', redirect: '/' },
]
