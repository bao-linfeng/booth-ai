import type { DesignDraft } from '@/services/api/design/records'
import type { CreateDesignDraft } from '@/services/api/design/drafts'
import { templateEntities, toBomLayout } from './product-system'

export interface LegacyDraft {
  key: string
  marker: string
  name: string
  guest: boolean
  dimensions: string
  view: 'art' | 'layout'
}

const layoutKey = 'fs62.layout.draft.v1'
const artworkKey = 'fs62.workbench.draft.v1'

function read(key: string): DesignDraft | undefined {
  const old = JSON.parse(localStorage.getItem(key) ?? 'null')
  if (!old || old.synced === true) return
  const layout = key === layoutKey
  const art = key === artworkKey
  const config = art ? old.layout : layout ? old.config : old.draft?.config
  if (!config || ![config.width, config.depth, config.height].every(n => Number.isFinite(n) && n > 0)) return
  const draft: DesignDraft = {
    entrance: 'bottom', checks: [], summary: '', brief: { theme: '', decor: '' },
    ...(art ? {
      config, entities: old.entities, artwork: old.artwork, faces: old.faces, activeFace: old.activeFace,
      brief: { theme: old.artwork?.title || '', decor: old.artwork?.subtitle || '' },
    } : layout ? old : old.draft),
  }
  if (layout || art) {
    if (!Number.isInteger(config.stations) || config.stations < 0 || config.stations > 100) return
    const defaults = templateEntities(config)
    draft.entities ??= defaults
    if (layout) draft.entities = draft.entities.flatMap(entity => {
      if (entity.kind !== 'column' || entity.width !== 62 || entity.depth !== 992 || !/^(left|right)-column$/.test(entity.id)) return [entity]
      const side = entity.id.split('-')[0]
      return defaults.filter(item => item.id === side + '-wall' || item.id === entity.id)
    })
  } else {
    if (!old.id || (key.startsWith('fs62.draft.v3.') && !key.endsWith('.' + old.id))) return
    draft.backgroundJobId = 'backgroundJobId' in old ? old.backgroundJobId : old.artworkJobId ?? draft.backgroundJobId
    // 新建独立草稿，不能继续写入旧设计的识图任务。
    delete draft.layoutJobId
  }
  if (!Array.isArray(draft.entities) || !Array.isArray(draft.checks) ||
      typeof draft.brief?.theme !== 'string' || typeof draft.brief.decor !== 'string') return
  return draft
}

export function legacyDrafts(owner: string) {
  const items: LegacyDraft[] = []
  const keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index) ?? '')
  for (const scope of [owner, 'guest']) {
    const prefix = 'fs62.draft.v3.' + scope + '.'
    const candidates = keys.filter(key => key.startsWith(prefix) && !key.slice(prefix.length).includes('.'))
    candidates.push('fs62.active.v2.' + scope)
    if (scope === 'guest') candidates.push(layoutKey, artworkKey)
    for (const key of candidates) {
      try {
        const marker = 'design.import.' + key
        if (localStorage.getItem(marker)?.startsWith('done:')) continue
        if (key.startsWith('fs62.active.v2.')) {
          const id = JSON.parse(localStorage.getItem(key) ?? 'null')?.id
          if (!id || keys.includes(prefix + id)) continue
        }
        const draft = read(key)
        if (!draft) continue
        const name = (draft.brief.theme.trim() || draft.artwork?.brand?.trim() || '展台布局方案').slice(0, 80)
        const { width, depth, height } = draft.config
        const dimensions = [width, depth, height].join(' × ') + ' m'
        items.push({ key, marker, name, dimensions, guest: scope === 'guest', view: key === artworkKey ? 'art' : 'layout' })
      } catch { /* 单份损坏的本机数据不影响其余旧稿。 */ }
    }
  }
  return items
}

export function prepareImport(item: LegacyDraft): CreateDesignDraft {
  const draft = read(item.key)
  const previous = localStorage.getItem(item.marker)
  if (!draft || previous?.startsWith('done:')) throw new Error('Legacy draft unavailable')
  const requestId = previous || crypto.randomUUID()
  const layout = toBomLayout(draft.config, draft.entities, draft.checks)
  if (draft.brief.theme || draft.brief.decor) layout.brief = draft.brief
  localStorage.setItem(item.marker, requestId)
  return { requestId, sourceType: 'template', name: item.name, draft, layout }
}
