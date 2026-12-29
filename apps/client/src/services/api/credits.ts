import { apiFetch } from '@/lib/api-client'

export interface CreditBalance {
  balance: number
  reserved: number
  available: number
  signIn: {
    businessDate: string
    enabled: boolean
    signedInToday: boolean
    nextRefreshAt: string
    serverTime: string
  }
}

export async function getCreditBalance(): Promise<CreditBalance> {
  const res = await apiFetch<{ code: number; data: CreditBalance }>(
    '/api/v1/client/credits/balance',
    { method: 'GET' }
  )
  return res.data
}

export async function signInForCredits(): Promise<CreditBalance & { amount: number }> {
  const res = await apiFetch<{ code: number; data: CreditBalance & { amount: number } }>(
    '/api/v1/client/credits/sign-in',
    { method: 'POST' }
  )
  return res.data
}
