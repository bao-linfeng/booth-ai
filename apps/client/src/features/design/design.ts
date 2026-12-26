import { useLayoutHistory } from './useLayoutHistory'
import { computed, inject, onScopeDispose, provide, reactive, ref, watch, type InjectionKey } from 'vue'
import { useRoute } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { getDesign, saveDesign, type DesignDraft } from '@/services/api/design/records'
import { getDesignDraft, updateDesignDraft } from '@/services/api/design/drafts'
import { generatedLayout } from './generated-layout'
import { templateEntities, toBomLayout, type TemplateLayout } from './product-system'

// 热更新后异步布局页可能加载另一份模块，父子组件仍需使用同一个注入键。
const designKey: InjectionKey<ReturnType<typeof provideDesign>> = Symbol.for('booth-ai:design')

interface Session {
  id: string
  draft: DesignDraft
  conceptJobId?: string | null
  backgroundJobId?: string | null
  layoutJobId?: string
}

const activeKey = (owner: string) => 'fs62.active.v3.' + owner
const draftKey = (owner: string, id: string) => `fs62.draft.v3.${owner}.${id}`

export function activeDesignId(owner = 'guest'): string | undefined {
  try {
    const id = localStorage.getItem(activeKey(owner))
    if (id) return id
    const old = localStorage.getItem('fs62.active.v2.' + owner)
    if (old) return JSON.parse(old).id
  } catch { /* local storage unavailable */ }
}

function readDraft(owner: string, id: string): (Session & { synced?: boolean; remoteId?: string; draftRevision?: number }) | undefined {
  try {
    const raw = localStorage.getItem(draftKey(owner, id)) ?? localStorage.getItem('fs62.active.v2.' + owner)
    if (!raw) return
    const value = JSON.parse(raw)
    if (!('backgroundJobId' in value)) value.backgroundJobId = value.artworkJobId
    if (value.id === id && value.draft?.config && Array.isArray(value.draft.entities)) return value
  } catch { /* try the server if the local copy cannot be read */ }
}

function emptySession(id: string = crypto.randomUUID()): Session {
  const config: TemplateLayout = { width: 6, depth: 3, height: 2.5, wings: 'both', stations: 6, carpet: 'gray', outer: true }
  return { id, draft: {
    config, entities: [], checks: [], entrance: 'bottom', summary: '', brief: { theme: '', decor: '' },
  } }
}

export function provideDesign() {
  const auth = useAuthStore()
  const route = useRoute()
  const owner = auth.currentUser?.id
  const scope = owner || 'guest'
  let disposed = false
  onScopeDispose(() => { disposed = true })
  const synced = ref(false)
  const remoteId = ref<string>()
  let draftRevision: number | undefined
  let syncedSnapshot = ''
  const requested = route.params.designId
  const session = reactive(emptySession(typeof requested === 'string' && requested !== 'new' && !route.query.legacy ? requested : undefined))
  const width = Number(route.query.width)
  const depth = Number(route.query.depth)
  if ([3, 4, 5, 6].includes(width)) session.draft.config.width = width
  if ([3, 4].includes(depth)) session.draft.config.depth = depth
  session.draft.entities = templateEntities(session.draft.config)
  const error = ref('')
  const ready = ref(false)
  function cache() {
    if (disposed || auth.currentUser?.id !== owner) return
    try {
      synced.value = !!syncedSnapshot && JSON.stringify(session) === syncedSnapshot
      localStorage.setItem(draftKey(scope, session.id), JSON.stringify({ ...session, synced: synced.value, remoteId: remoteId.value, draftRevision }))
      localStorage.setItem(activeKey(scope), session.id)
    } catch { error.value = '本机草稿空间不足，请点击保存同步到服务器。' }
  }
  async function loadGenerated(id: string, local: ReturnType<typeof readDraft>) {
    const remote = await getDesignDraft(id)
    if (disposed || auth.currentUser?.id !== owner || remote.designId !== id) throw new Error()
    const { layoutJob: job, generationInput, draft } = remote
    if (!job || job.status !== 'succeeded' || !job.result || !generationInput) {
      error.value = job?.status === 'pending' || job?.status === 'generating'
        ? '平面初稿正在生成，请返回展台设计查看进度。'
        : '平面初稿尚未生成，请返回展台设计重试。'
      return
    }
    session.id = id
    session.layoutJobId = job.jobId
    session.conceptJobId = remote.conceptJobId
    draftRevision = remote.revision
    // 首先确认当前浏览器仍有权访问此草稿，再恢复同一任务尚未提交的本地修改。
    if (local?.layoutJobId === job.jobId && !local.synced && local.draftRevision) {
      session.draft = local.draft
      session.backgroundJobId = local.backgroundJobId
      draftRevision = local.draftRevision
    } else {
      if (draft?.layoutJobId === job.jobId && draft.config && Array.isArray(draft.entities) && draft.brief) {
        session.draft = draft as DesignDraft
        session.backgroundJobId = draft.backgroundJobId
      } else {
        const { width, depth, height, ...layout } = generatedLayout(job.result, generationInput)
        Object.assign(session.draft.config, { width, depth, height })
        Object.assign(session.draft, layout)
      }
      syncedSnapshot = JSON.stringify(session)
    }
    cache()
    ready.value = true
  }
  async function load(id?: string, fresh = false, legacy?: string) {
    error.value = ''
    try {
      if (route.query.backgroundJobId && !id && !fresh) {
        error.value = '请返回展台设计，选择要应用背景图的展台方案。'
        return
      }
      if (fresh && route.query.blank === '1') {
        session.draft.entities = []
        session.draft.config.wings = 'none'
        session.draft.config.stations = 0
      }
      const target = id || (!fresh && !legacy ? activeDesignId(scope) : undefined)
      if (legacy === 'guest' && owner) {
        const guestId = id || activeDesignId()
        const guest = guestId && readDraft('guest', guestId)
        if (!guest) throw new Error()
        session.draft = guest.draft
      } else if (target) {
        const local = readDraft(scope, target)
        if (route.query.generated === '1' || local?.layoutJobId) return await loadGenerated(target, local)
        // Unsynced edits belong to this browser. Refresh clean copies from the server.
        let design: Session | undefined = local
        if (owner && (!local || local.synced)) {
          try {
            const remote = await getDesign(target)
            if (remote.designId !== target || !remote.draft?.config || !Array.isArray(remote.draft.entities)) throw new Error()
            remoteId.value = target
            design = { id: remote.designId, draft: remote.draft, conceptJobId: remote.conceptJobId, backgroundJobId: remote.backgroundJobId }
          } catch (failure) {
            // A plain editor URL can outlive the local cache and its generated marker.
            if (!local && (failure as { statusCode?: number })?.statusCode === 404) return await loadGenerated(target, local)
            if (!local) throw failure
          }
        }
        if (disposed || auth.currentUser?.id !== owner || !design) throw new Error()
        const { draft, conceptJobId, backgroundJobId } = design
        Object.assign(session, { id: target, draft, conceptJobId, backgroundJobId })
        if (owner && !local?.synced && local?.remoteId === target) remoteId.value = target
        if (!local || local.synced) syncedSnapshot = JSON.stringify(session)
      } else if (legacy === 'layout' || legacy === 'workbench') {
        // Old drafts had no owner. Only import by explicit local action and
        // assign a new ID so an existing saved version cannot be overwritten.
        const raw = localStorage.getItem('fs62.' + legacy + '.draft.v1')
        if (!raw) throw new Error()
        const old = JSON.parse(raw)
        if (legacy === 'layout') {
          Object.assign(session.draft, old)
          const defaults = templateEntities(session.draft.config)
          if (!old.entities) session.draft.entities = defaults
          else session.draft.entities = session.draft.entities.flatMap(entity => {
            if (entity.kind !== 'column' || entity.width !== 62 || entity.depth !== 992 || !/^(left|right)-column$/.test(entity.id)) return [entity]
            const side = entity.id.split('-')[0]
            return defaults.filter(item => item.id === `${side}-wall` || item.id === entity.id)
          })
        } else {
          Object.assign(session.draft.config, old.layout)
          Object.assign(session.draft, {
            entities: old.entities ?? templateEntities(session.draft.config),
            artwork: old.artwork, faces: old.faces, activeFace: old.activeFace,
            brief: { theme: old.artwork?.title || '', decor: old.artwork?.subtitle || '' },
          })
        }
      }
      cache()
      ready.value = true
    } catch {
      error.value = '无法打开方案，请返回展台设计重试。'
    }
  }
  const layout = () => {
    const { config, entities, checks, brief } = session.draft
    const result = toBomLayout(config, entities, checks)
    if (brief.theme || brief.decor) result.brief = brief
    return result
  }
  const name = () => (session.draft.brief.theme.trim() || session.draft.artwork?.brand?.trim() || '展台布局方案').slice(0, 80)
  let queue = Promise.resolve()
  function sync() {
    cache()
    if (!owner) return Promise.resolve()
    const id = session.id
    const snapshot = JSON.stringify(session)
    const body = JSON.parse(JSON.stringify({
      name: name(), layout: layout(), draft: session.draft, conceptJobId: session.conceptJobId, backgroundJobId: session.backgroundJobId,
    }))
    const save = queue.then(async () => {
      if (auth.currentUser?.id !== owner) throw new Error()
      if (session.layoutJobId && draftRevision !== undefined) {
        const updated = await updateDesignDraft(id, {
          revision: draftRevision, name: body.name, layout: body.layout,
          draft: { ...body.draft, layoutJobId: session.layoutJobId, backgroundJobId: body.backgroundJobId },
        })
        draftRevision = updated.revision
      } else {
        await saveDesign(id, body)
        remoteId.value = id
      }
      syncedSnapshot = snapshot
      if (session.layoutJobId || JSON.stringify(session) === snapshot) cache()
      error.value = ''
    })
    queue = save.catch((failure) => {
      const reason = failure?.data?.error?.reason
      error.value = reason === 'DESIGN_DRAFT_CONFLICT' || reason === 'DESIGN_DRAFT_NOT_EDITABLE'
        ? '草稿版本已变化或已不可编辑，本页修改未提交。请返回展台设计查看当前草稿。'
        : '方案同步失败，请检查网络与素材大小后重新保存。'
    })
    return save
  }
  watch(session, () => { if (ready.value) cache() }, { deep: true })
  const history = useLayoutHistory(() => ready.value ? session.draft : null)
  const context = { session, history, synced, remoteId: computed(() => auth.currentUser?.id === owner ? remoteId.value : undefined), cache, sync, load, layout, name, ready, error }
  provide(designKey, context)
  return context
}

export function useDesign() {
  return inject(designKey)!
}
