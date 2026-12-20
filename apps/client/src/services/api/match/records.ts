import { apiFetch } from '@/lib/api-client'
import type { Requirement, Specifications } from '@/features/selection/types'
import type { ThemeJob } from '../scheme-theme-jobs'
import type { Direction } from '../scheme-artwork-jobs'

export interface MatchTheme {
  jobId: string
  status: ThemeJob['status']
  createdAt: string
  thumbnailUrl: string | null
  previewUrl: string | null
}

export interface MatchArtwork {
  jobId: string
  status: ThemeJob['status']
  createdAt: string
  deliveryStatus: 'pending' | 'incomplete' | 'ready'
  views: Array<{ direction: Direction; thumbnailUrl: string; previewUrl: string }>
}

export interface MatchHistoryItem {
  code: string
  matchType: 'direct' | 'reference' | 'random'
  specifications: Specifications
  thumbnail: string
  preview: string
  theme: MatchTheme | null
  artwork: MatchArtwork | null
}

export interface MatchRecord {
  id: string
  status: string
  mode: string
  inputText: string
  finalRequirement: Requirement
  counts: { direct: number; reference: number; random: number; total: number }
  items: MatchHistoryItem[]
  createdAt: string
}

export interface MatchRecordPage {
  items: MatchRecord[]
  total: number
  page: number
  pageSize: number
}

export async function getMyMatchRecords(query: { page: number; pageSize: number }): Promise<MatchRecordPage> {
  const params = new URLSearchParams({ page: String(query.page), pageSize: String(query.pageSize) })
  return (await apiFetch<{ code: number; data: MatchRecordPage }>(`/api/v1/client/match/records?${params}`)).data
}
