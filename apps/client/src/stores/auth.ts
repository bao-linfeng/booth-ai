import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import type { CurrentUser } from '@/services/types/user.type'
import { rotateVisitorId } from '@/lib/visitor-id'
import { activateDesignBrowser } from '@/services/api/design/drafts'
// 与客服模块互相引用，双方只在函数内使用对方，求值顺序不影响
import { handleCustomerServiceLogin, resetCustomerService } from '@/features/customer-service/useCustomerService'

export const useAuthStore = defineStore('auth', () => {
  const token = ref<string | null>(null)
  const currentUser = ref<CurrentUser | null>(null)

  const isLoggedIn = computed(() => !!token.value)
  const displayName = computed(() => currentUser.value?.nickname || currentUser.value?.username || '')
  const avatarPath = computed(() => currentUser.value?.avatarPath ?? null)
  const roles = computed(() => currentUser.value?.roles ?? [])

  // 账号密码、微信与外部登录都经过这里：登录后把本机的客服访客会话合并到账号（失败不影响登录）
  function setLoginResult(accessToken: string, user: CurrentUser) {
    token.value = accessToken
    currentUser.value = user
    void activateDesignBrowser().catch(() => undefined)
    void handleCustomerServiceLogin().catch(() => undefined)
  }

  function clearAuth(options?: { explicitLogout: boolean }) {
    const wasLoggedIn = Boolean(token.value)
    token.value = null
    currentUser.value = null
    // 只在登录身份失效时轮换访客 ID 并清空客服会话；未登录时调用（如外部登录前）保留访客 ID、访客标记与 Cookie，
    // 以便登录时把匿名检索归属到账号、合并客服会话
    if (!wasLoggedIn) return
    // 旧标签页收到 401 时只清理本页登录态，避免暂停新账号正在编辑的草稿。
    if (options?.explicitLogout) void activateDesignBrowser().catch(() => undefined)
    rotateVisitorId()
    resetCustomerService()
  }

  return {
    token,
    currentUser,
    isLoggedIn,
    displayName,
    avatarPath,
    roles,
    setLoginResult,
    clearAuth,
  }
}, {
  persist: {
    storage: localStorage,
    pick: ['token', 'currentUser'],
  },
})
