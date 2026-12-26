import { API_BASE_URL, apiFetch } from '@/lib/api-client'
import { getDesignBackgroundJob, type DesignBackgroundJob } from './backgrounds'
import { getDesignModelJob, type DesignModelJob } from './model-jobs'

function designJobEvents(resource: 'background-jobs' | 'model-jobs') {
  const path = (id: string) => `/api/v1/client/design/${resource}/${encodeURIComponent(id)}`
  return {
    async createEventsTicket(id: string) {
      const response = await apiFetch<{ code: number; data: { ticket: string } }>(
        `${path(id)}/events-ticket`, { method: 'POST', headers: resource === 'model-jobs' ? { 'X-Design-Browser': '1' } : undefined },
      )
      return response.data.ticket
    },
    openEvents(id: string, ticket: string, onUpdate: (event?: MessageEvent) => void, onError: () => void) {
      const events = new EventSource(
        `${API_BASE_URL.replace(/\/+$/, '')}${path(id)}/events?ticket=${encodeURIComponent(ticket)}`,
      )
      events.addEventListener('update', onUpdate)
      events.onerror = onError
      return events
    },
  }
}

export const backgroundJobEvents = {
  ...designJobEvents('background-jobs'),
  fetch: getDesignBackgroundJob,
  isPending: (job: DesignBackgroundJob) => !['succeeded', 'partially_succeeded', 'failed'].includes(job.status),
}

export const modelJobEvents = {
  ...designJobEvents('model-jobs'),
  fetch: getDesignModelJob,
  isPending: (job: DesignModelJob) => job.status !== 'succeeded' && job.status !== 'failed',
  // 效果预览和结构预览只需要最终结果或错误信息，未知消息仍回查详情。
  shouldRefresh(event?: MessageEvent) {
    try {
      const status = JSON.parse(event?.data)?.status
      return !['pending', 'queued', 'running'].includes(status)
    } catch {
      return true
    }
  },
}
