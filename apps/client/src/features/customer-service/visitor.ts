import { issueVisitor, mergeVisitor } from '@/services/api/customer-service'

// 客服访客令牌由服务端写入 HttpOnly Cookie，脚本读不到（计划 R4）；本地只记一个不含机密的标记，表示已签发过访客。
// 访客只用于在线客服与匿名项目绑定，和检索用的 x-visitor-id 互相独立（计划 G7）
export const CS_VISITOR_MARKER_KEY = 'booth-ai:cs-visitor'

export function hasVisitor(): boolean {
  try { return localStorage.getItem(CS_VISITOR_MARKER_KEY) === '1' } catch { return false }
}

export function clearVisitor() {
  try { localStorage.removeItem(CS_VISITOR_MARKER_KEY) } catch {}
}

let issuing: Promise<void> | null = null

/** 懒签发：已有标记直接返回；并发调用共享同一个签发请求（服务端在 Cookie 仍有效时复用原访客） */
export function ensureVisitor(): Promise<void> {
  if (hasVisitor()) return Promise.resolve()
  issuing ??= issueVisitor()
    .then(() => { localStorage.setItem(CS_VISITOR_MARKER_KEY, '1') })
    .finally(() => { issuing = null })
  return issuing
}

let merging: Promise<void> | null = null
let retryAt = 0

export function resetVisitorMerge() {
  merging = null
  retryAt = 0
}

/** 合并失败不阻塞客服，保留标记并在 30 秒后允许重试。切换身份后旧响应不能清除新标记。 */
export function mergePendingVisitor(): Promise<void> {
  if (merging) return merging
  if (!hasVisitor() || Date.now() < retryAt) return Promise.resolve()
  const task = mergeVisitor()
    .then(() => {
      if (merging === task) clearVisitor()
    }, () => {
      if (merging === task) retryAt = Date.now() + 30_000
    })
    .finally(() => { if (merging === task) merging = null })
  merging = task
  return task
}
