import { computed, ref, watch } from 'vue'
import { createSharedComposable, useEventListener } from '@vueuse/core'
import { getCreditBalance, signInForCredits, type CreditBalance } from '@/services/api/credits'
import { useAuthStore } from '@/stores/auth'

// 模块级共享状态：导航栏、个人中心、主题页读写同一份余额与签到状态
const snapshot = ref<(CreditBalance & { userId: string }) | null>(null)
const fetching = ref(false)
const signingIn = ref(false)
let request = 0

export function useCredits() {
  const authStore = useAuthStore()
  const credits = computed(() => snapshot.value?.userId === authStore.currentUser?.id ? snapshot.value : null)
  const balance = computed(() => credits.value?.balance ?? null)
  const reserved = computed(() => credits.value?.reserved ?? null)
  const available = computed(() => credits.value?.available ?? null)
  const loading = computed(() => fetching.value || signingIn.value)

  const signInStatus = computed(() => credits.value?.signIn)

  async function fetchBalance() {
    const seq = ++request
    const userId = authStore.currentUser?.id
    fetching.value = !!userId
    if (!userId) {
      snapshot.value = null
      return
    }
    try {
      const data = await getCreditBalance()
      if (seq === request && userId === authStore.currentUser?.id) snapshot.value = { ...data, userId }
    } catch {
      if (seq === request) snapshot.value = null
    } finally {
      if (seq === request) fetching.value = false
    }
  }

  return { balance, reserved, available, loading, signInStatus, fetchBalance }
}

// 头像菜单和个人中心共用一个定时器及一组前台事件监听，最后一个入口卸载时自动清理。
export const useCreditSignIn = createSharedComposable(() => {
  const authStore = useAuthStore()
  const { balance, loading, signInStatus, fetchBalance } = useCredits()
  const failed = ref(false)
  const signedInToday = computed(() => !!signInStatus.value?.signedInToday)
  const canSignIn = computed(() => !!signInStatus.value?.enabled && !signedInToday.value)
  const disabled = computed(() => loading.value || (!!signInStatus.value && !canSignIn.value))
  const label = computed(() => {
    if (!signInStatus.value) return loading.value ? 'auth.checkIn' : 'auth.checkInQueryFailed'
    if (!signInStatus.value.enabled) return 'auth.checkInDisabled'
    if (signedInToday.value) return 'auth.checkedIn'
    return failed.value ? 'auth.checkInFailed' : 'auth.checkIn'
  })

  watch(() => authStore.currentUser?.id, fetchBalance, { immediate: true })
  watch(signInStatus, (status, _, onCleanup) => {
    failed.value = false
    if (!status) return
    // 以服务端时间差计算剩余时长，不依赖设备日期、时区或时钟偏差。
    const delay = Date.parse(status.nextRefreshAt) - Date.parse(status.serverTime)
    const timer = window.setTimeout(fetchBalance, Math.max(1000, delay))
    onCleanup(() => window.clearTimeout(timer))
  }, { immediate: true })

  function refreshWhenVisible() {
    if (!document.hidden && !loading.value && authStore.currentUser) void fetchBalance()
  }
  useEventListener(document, 'visibilitychange', refreshWhenVisible)
  useEventListener(window, 'focus', refreshWhenVisible)
  useEventListener(window, 'pageshow', event => {
    if (event.persisted) refreshWhenVisible()
  })

  async function signIn() {
    const userId = authStore.currentUser?.id
    if (!userId || disabled.value) return
    if (!signInStatus.value) {
      await fetchBalance()
      return
    }
    failed.value = false
    signingIn.value = true
    try {
      const data = await signInForCredits()
      if (userId !== authStore.currentUser?.id) return
      snapshot.value = { ...data, userId }
      if (fetching.value) void fetchBalance()
      return data.amount
    } catch (error) {
      if (userId !== authStore.currentUser?.id) return
      const reason = (error as { data?: { error?: { reason?: string } } }).data?.error?.reason
      if (reason === 'ALREADY_SIGNED_IN' || reason === 'SIGN_IN_DISABLED') {
        await fetchBalance()
      } else {
        failed.value = true
      }
    } finally {
      signingIn.value = false
    }
  }

  return { balance, loading, signedInToday, canSignIn, disabled, label, signIn }
})
