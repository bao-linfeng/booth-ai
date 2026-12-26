import { API_BASE_URL, getVisitorId, handleUnauthorized } from '@/lib/api-client'
import { appLocale } from '@/plugins/i18n'
import { useAuthStore } from '@/stores/auth'

export function watchDesignUpdates(path: string, options: {
  headers?: Record<string, string>
  signal?: AbortSignal
  onUpdate: (event: object) => void
  onError?: () => void
}) {
  const inner = new AbortController()
  const signal = options.signal ? AbortSignal.any([options.signal, inner.signal]) : inner.signal

  // 首次快照和后续 30 秒心跳都需要超时保护，避免代理静默断流。
  let timeout: ReturnType<typeof setTimeout> | undefined
  function watchSilence(delay: number) {
    clearTimeout(timeout)
    timeout = setTimeout(() => {
      inner.abort()
      options.onError?.()
    }, delay)
  }
  if (signal.aborted) return () => {}
  watchSilence(10_000)
  signal.addEventListener('abort', () => clearTimeout(timeout), { once: true })

  void (async () => {
    const headers = new Headers({
      Accept: 'text/event-stream',
      ...options.headers,
      'X-CS-Visitor': '1',
      'x-visitor-id': getVisitorId(),
      'Accept-Language': appLocale.value === 'zh' ? 'zh-CN' : appLocale.value,
    })
    const token = useAuthStore().token
    if (token) headers.set('Authorization', `Bearer ${token}`)

    try {
      const url = `${API_BASE_URL.replace(/\/+$/, '')}${path}`
      const response = await fetch(url, { headers, credentials: 'include', signal })
      if (!response.ok || !response.body) {
        if (response.status === 401) await handleUnauthorized()
        if (!signal.aborted) options.onError?.()
        return
      }
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      while (true) {
        const { done, value } = await reader.read()
        if (signal.aborted) return
        if (value) {
          watchSilence(75_000)
          buffer += decoder.decode(value, { stream: true })
        }
        if (done) buffer += decoder.decode()
        buffer = buffer.replace(/\r\n/g, '\n')
        let boundary: number
        while ((boundary = buffer.indexOf('\n\n')) >= 0) {
          const message = buffer.slice(0, boundary)
          buffer = buffer.slice(boundary + 2)
          const eventName = message.match(/^event:[ \t]*(.+)$/m)?.[1]?.trim()
          const data = [...message.matchAll(/^data:[ \t]?(.*)$/gm)].map(match => match[1]).join('\n').trim()
          // 心跳事件或空对象 `{}` 不包含有效业务事件类型，直接忽略
          if (!data || eventName === 'ping') continue
          if (eventName && eventName !== 'update') continue
          let parsed: unknown
          try {
            parsed = JSON.parse(data)
          } catch {
            continue
          }
          if (parsed && typeof parsed === 'object') options.onUpdate(parsed)
        }
        if (done) {
          if (!signal.aborted) options.onError?.()
          break
        }
      }
    } catch {
      if (!signal.aborted) options.onError?.()
    } finally {
      clearTimeout(timeout)
    }
  })()

  return () => inner.abort()
}
