import { apiFetch } from '@/lib/api-client'

export interface DesignFixture {
  id: string
  kind: 'counter' | 'display' | 'meeting' | 'other'
  name: string
  width: number
  depth: number
  height: number
  group?: string
  publisher?: string
  license?: string
  sku?: string
  thumbnail?: string
}

export async function listDesignFixtures(): Promise<DesignFixture[]> {
  try {
    const response = await apiFetch<{ code: 0; data: { models: DesignFixture[] } }>(
      `/api/v1/client/design/fixtures`,
    )
    return response.data.models ?? []
  } catch {
    return []
  }
}
