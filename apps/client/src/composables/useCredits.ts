import { computed, ref } from 'vue'
import { getCreditBalance, signInForCredits, type CreditBalance } from '@/services/api/credits'
import { useAuthStore } from '@/stores/auth'

// 模块级共享状态：导航栏、个人中心、主题页读写同一份余额与签到状态
const snapshot = ref<(CreditBalance & { userId: string }) | null>(null)
const fetching = ref(false)
const signingIn = ref(false)
let request = 0
// 签到标记存在 localStorage 中，读取不具备响应性，写入后递增此计数触发重新计算
const signInVersion = ref(0)

const lastSignInKey = (userId: string) => `booth-ai:last-sign-in:${userId}`
const todayStr = () => new Date().toLocaleDateString()

export function useCredits() {
  const authStore = useAuthStore()
  const credits = computed(() => snapshot.value?.userId === authStore.currentUser?.id ? snapshot.value : null)
  const balance = computed(() => credits.value?.balance ?? null)
  const reserved = computed(() => credits.value?.reserved ?? null)
  const available = computed(() => credits.value?.available ?? null)
  const loading = computed(() => fetching.value || signingIn.value)

  const signedInToday = computed(() => {
    void signInVersion.value
    const userId = authStore.currentUser?.id
    return !!userId && localStorage.getItem(lastSignInKey(userId)) === todayStr()
  })

  function markSignedIn() {
    const userId = authStore.currentUser?.id
    if (!userId) return
    localStorage.setItem(lastSignInKey(userId), todayStr())
    signInVersion.value++
  }

  async function fetchBalance() {
    const seq = ++request
    const userId = authStore.currentUser?.id
    fetching.value = !!userId
    if (!userId) {
      snapshot.value = null
      return
    }
    // 跨天后重新判断签到状态
    signInVersion.value++
    try {
      const data = await getCreditBalance()
      if (seq === request && userId === authStore.currentUser?.id) snapshot.value = { ...data, userId }
    } catch {
      if (seq === request) snapshot.value = null
    } finally {
      if (seq === request) fetching.value = false
    }
  }

  async function signIn(): Promise<{ success: boolean; alreadySigned?: boolean; amount?: number }> {
    const userId = authStore.currentUser?.id
    if (!userId || signingIn.value) return { success: false }
    signingIn.value = true
    try {
      const data = await signInForCredits()
      if (userId !== authStore.currentUser?.id) return { success: false }
      snapshot.value = { ...data, userId }
      if (fetching.value) void fetchBalance()
      markSignedIn()
      return { success: true, amount: data.amount }
    } catch (error: any) {
      if (userId === authStore.currentUser?.id && error.response?.status === 409) {
        markSignedIn()
        void fetchBalance()
        return { success: false, alreadySigned: true }
      }
      return { success: false }
    } finally {
      signingIn.value = false
    }
  }

  return {
    balance,
    reserved,
    available,
    loading,
    signedInToday,
    fetchBalance,
    signIn
  }
}
