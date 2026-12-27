import { API_BASE_URL, apiFetch } from '@/lib/api-client'
import type { ProjectStatus } from './projects'

// 在线客服客户端接口（服务端 /api/v1/client/customer-service，契约见在线客服模块开发计划 §6）
export type CsLocale = 'zh' | 'en' | 'fr' | 'de' | 'ja' | 'ru' | 'it' | 'es' | 'ar' | 'hi' | 'pt' | 'ms'
export type EntryPoint = 'scheme_detail' | 'quote_receipt' | 'my_project' | 'design_editor' | 'design_history' | 'floating'
export type ConversationStatus = 'queued' | 'active' | 'closed'
export type EventCode = 'claimed' | 'released' | 'transferred' | 'closed' | 'merged' | 'agent_unavailable'
/** themeJobId：附带本人 AI 换主题任务当前选定的效果图 */
export interface DesignReference { designId: string; revision: number }
export type ContextInput = ({ kind: 'design' } & DesignReference) | { kind: 'scheme'; schemeCode: string; themeJobId?: string } | { kind: 'project'; projectId: string }

export interface ConversationDto {
  id: string
  conversationNo: string
  status: ConversationStatus
  /** displayName 为空时显示“客服” */
  agent: { displayName: string | null } | null
  contactEmail: string | null
  hasOfflineMessage: boolean
  lastPublicSeq: number | null
  customerReadSeq: number
  agentReadSeq: number
  /** 排队中且客户已发言（文字或主动发送的卡片）后才有值，此时才进入客服待接入队列 */
  awaitingSince: string | null
  createdAt: string
  closedAt: string | null
}

/** themeResultId：卡片展示发送时选定的 AI 换主题效果图，无则展示方案原图 */
export interface SchemeSnapshot {
  schemeCode: string; name: string; lengthMm: number | null; widthMm: number | null; openingCount: number | null; themeResultId?: string
}
export interface ProjectSnapshot {
  projectNo: string; schemeCode: string | null; sourceType: 'quote_request' | 'custom_request' | 'design_quote'; status: ProjectStatus
  customerType: 'individual' | 'company'; countryCode: string; city: string; exhibitionName: string; submittedAt: string
}
export type ContextDto = { id: string; entryPoint: EntryPoint; createdAt: string } &
  ({ kind: 'design'; designId: string; snapshot: { name: string; revision: number } }
    | { kind: 'scheme'; schemeCode: string; snapshot: SchemeSnapshot } | { kind: 'project'; projectId: string; snapshot: ProjectSnapshot })

export interface TranslationDto { locale: CsLocale; status: 'pending' | 'done' | 'failed'; body: string | null }

export interface MessageDto {
  id: string
  seq: number
  conversationId: string
  conversationNo: string
  senderType: 'customer' | 'agent' | 'system'
  senderName: string | null
  kind: 'text' | 'offline' | 'context' | 'event'
  body: string
  locale: CsLocale
  context: ContextDto | null
  eventCode: EventCode | null
  eventParams: Record<string, unknown> | null
  translation: TranslationDto | null
  clientMessageId: string | null
  createdAt: string
}

export type CustomerEvent =
  | { type: 'message.created'; message: MessageDto }
  | { type: 'message.translated'; messageId: string; seq: number; translation: TranslationDto }
  | { type: 'conversation.updated'; conversation: ConversationDto }
  | { type: 'read'; agentReadSeq: number }
  | { type: 'ready'; conversation: ConversationDto | null }
  /** 服务端每次心跳（15 秒）推送的坐席在线状态 */
  | { type: 'presence'; agentsOnline: boolean }

export interface OpenResult { conversation: ConversationDto; contexts: ContextDto[]; agentsOnline: boolean }
export interface CurrentResult { conversation: ConversationDto | null; contexts: ContextDto[]; unreadCount: number; agentsOnline: boolean }

const base = '/api/v1/client/customer-service'
type Envelope<T> = { code: number; data: T }

/** 签发访客：令牌由服务端写入 HttpOnly Cookie，响应体不含令牌 */
export async function issueVisitor(): Promise<{ visitorId: string }> {
  return (await apiFetch<Envelope<{ visitorId: string }>>(`${base}/visitors`, { method: 'POST' })).data
}

/** 登录后合并访客会话：登录令牌由请求拦截注入，访客令牌由浏览器随 Cookie 携带 */
export async function mergeVisitor(): Promise<{ mergedConversations: number }> {
  return (await apiFetch<Envelope<{ mergedConversations: number }>>(`${base}/visitors/merge`, { method: 'POST' })).data
}

export async function openConversation(entryPoint: EntryPoint, context?: ContextInput): Promise<OpenResult> {
  return (await apiFetch<Envelope<OpenResult>>(`${base}/conversations`, { method: 'POST', body: { entryPoint, ...(context ? { context } : {}) } })).data
}

export async function getCurrentConversation(): Promise<CurrentResult> {
  return (await apiFetch<Envelope<CurrentResult>>(`${base}/conversations/current`)).data
}

export async function listMessages(query: { before?: number; after?: number; limit?: number }): Promise<{ items: MessageDto[]; hasMore: boolean }> {
  return (await apiFetch<Envelope<{ items: MessageDto[]; hasMore: boolean }>>(`${base}/messages`, { query })).data
}

export async function postMessage(conversationId: string, input: { clientMessageId: string; body: string; kind: 'text' | 'offline'; contactEmail?: string }) {
  return (await apiFetch<Envelope<{ message: MessageDto; conversation: ConversationDto }>>(
    `${base}/conversations/${encodeURIComponent(conversationId)}/messages`, { method: 'POST', body: input })).data
}

/** 发送上下文卡片：每次都追加一条（打开会话时附带的上下文同一会话只追加一次） */
export async function postContext(conversationId: string, entryPoint: EntryPoint, context: ContextInput) {
  return (await apiFetch<Envelope<{ message: MessageDto; conversation: ConversationDto }>>(
    `${base}/conversations/${encodeURIComponent(conversationId)}/contexts`, { method: 'POST', body: { entryPoint, context } })).data
}

/** 换主题方案卡片的效果图：地址固定，服务端每次 302 到新的短时签名地址，可长期放在 <img> 中 */
export function contextThemeCoverUrl(contextId: string) {
  return `${API_BASE_URL.replace(/\/+$/, '')}${base}/contexts/${encodeURIComponent(contextId)}/theme-cover`
}

export async function markRead(conversationId: string, seq: number): Promise<{ customerReadSeq: number }> {
  return (await apiFetch<Envelope<{ customerReadSeq: number }>>(
    `${base}/conversations/${encodeURIComponent(conversationId)}/read`, { method: 'POST', body: { seq } })).data
}

export async function createEventsTicket(conversationId: string): Promise<string> {
  return (await apiFetch<Envelope<{ ticket: string }>>(
    `${base}/conversations/${encodeURIComponent(conversationId)}/events-ticket`, { method: 'POST' })).data.ticket
}

export function openCustomerServiceEvents(conversationId: string, ticket: string, after: number): EventSource {
  return new EventSource(`${API_BASE_URL.replace(/\/+$/, '')}${base}/conversations/${encodeURIComponent(conversationId)}/events`
    + `?ticket=${encodeURIComponent(ticket)}&after=${after}`)
}

/** 服务端错误原因（4xx 时返回 error.reason） */
export function errorReason(failure: unknown): { status?: number; reason?: string } {
  return {
    status: (failure as { response?: { status?: number } }).response?.status,
    reason: (failure as { data?: { error?: { reason?: string } } }).data?.error?.reason,
  }
}
