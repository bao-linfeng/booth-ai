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

export default router
