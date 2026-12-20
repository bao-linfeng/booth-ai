import { createRouter, createWebHistory } from 'vue-router'
import { externalLoginGuard } from './external-login'
import { routes } from './routes'

export { routes }

const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior(to, from, savedPosition) {
    return savedPosition || { top: 0, behavior: 'smooth' }
  },
})

router.beforeEach(externalLoginGuard)

// 旧书签中的背景图引用仅适用于编辑器，询价页的 artworkJobId 仍表示方案平面素材。
router.beforeEach(to => {
  const query = { ...to.query }
  if (to.name === 'Editor' && 'artworkJobId' in query) {
    if (!('backgroundJobId' in query)) query.backgroundJobId = query.artworkJobId
    delete query.artworkJobId
  } else if (['SchemeDetail', 'SchemeTheme', 'SchemeQuote'].includes(String(to.name)) && 'searchId' in query) {
    if (!('matchId' in query)) query.matchId = query.searchId
    delete query.searchId
  } else return
  return { path: to.path, hash: to.hash, query, replace: true }
})

export default router
