import { useLayoutHistory } from './useLayoutHistory'
import { computed, inject, onScopeDispose, provide, reactive, ref, watch, type InjectionKey } from 'vue'
import { useRoute } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { getDesign, saveDesign, type DesignDraft } from '@/services/api/design/records'
import { createDesignDraft, getCurrentDesignDraft, getDesignDraft, updateDesignDraft, type ServerDesignDraft } from '@/services/api/design/drafts'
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

function readDraft(owner: string, id: string): (Session & { synced?: boolean; remoteId?: string }) | undefined {
  try {
    const raw = localStorage.getItem(draftKey(owner, id)) ?? localStorage.getItem('fs62.active.v2.' + owner)
    if (!raw) return
    const value = JSON.parse(raw)
    if (!('backgroundJobId' in value)) value.backgroundJobId = value.artworkJobId
    if (value.id === id && value.draft?.config && Array.isArray(value.draft.entities)) return value
  } catch { /* try the server if the local copy cannot be read */ }
}

function emptySession(): Session {
  const config: TemplateLayout = { width: 6, depth: 3, height: 2.5, wings: 'both', stations: 6, carpet: 'gray', outer: true }
  return { id: '', draft: {
    config, entities: [], checks: [], entrance: 'bottom', summary: '', brief: { theme: '', decor: '' },
  } }
}

function failureReason(failure: unknown) {
  const error = failure as { data?: { error?: { reason?: string } }; reason?: string }
  return error?.data?.error?.reason ?? error?.reason ?? ''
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
  const revision = ref<number>()
  const isDraft = computed(() => revision.value !== undefined)
  const blocked = ref(false)
  const savingDraft = ref(false)
  const savedAt = ref('')
  const existingId = ref('')
  const requestId = crypto.randomUUID()
  const switched = ref(false)
  const active = () => !disposed && !switched.value && auth.currentUser?.id === owner
  function checkIdentity(event: StorageEvent) {
    if (event.key === 'auth' || event.key === null) switched.value = true
  }
  window.addEventListener('storage', checkIdentity)
  onScopeDispose(() => window.removeEventListener('storage', checkIdentity))
  let syncedSnapshot = ''
  const session = reactive(emptySession())
  const width = Number(route.query.width)
  const depth = Number(route.query.depth)
  if ([3, 4, 5, 6].includes(width)) session.draft.config.width = width
  if ([3, 4].includes(depth)) session.draft.config.depth = depth
  session.draft.entities = templateEntities(session.draft.config)
  const error = ref('')
  const ready = ref(false)
  function cache() {
    if (!active() || isDraft.value) return
    try {
      synced.value = !!syncedSnapshot && JSON.stringify(session) === syncedSnapshot
      localStorage.setItem(draftKey(scope, session.id), JSON.stringify({ ...session, synced: synced.value, remoteId: remoteId.value }))
      localStorage.setItem(activeKey(scope), session.id)
    } catch { error.value = '本机草稿空间不足，请点击保存同步到服务器。' }
  }
  function confirmed(time: string) {
    const date = new Date(time)
    savedAt.value = Number.isFinite(date.getTime()) ? date.toTimeString().slice(0, 5) : ''
  }

  function restore(remote: ServerDesignDraft) {
    if (!active()) return
    if (!remote.designId || !Number.isInteger(remote.revision) || remote.revision < 1) throw new Error('Invalid draft')
    const { layoutJob: job, generationInput, draft } = remote
    if (job && job.status !== 'succeeded') {
      error.value = job.status === 'pending' || job.status === 'generating'
        ? '平面初稿正在生成，请返回展台设计查看进度。'
        : '平面初稿尚未生成，请返回展台设计重试。'
      return
    }
    if (draft?.config && Array.isArray(draft.entities) && draft.brief && (!job || draft.layoutJobId === job.jobId)) {
      session.draft = draft as DesignDraft
      session.backgroundJobId = draft.backgroundJobId
    } else if (job?.result && generationInput) {
      const { width, depth, height, ...layout } = generatedLayout(job.result, generationInput)
      Object.assign(session.draft.config, { width, depth, height })
      Object.assign(session.draft, layout)
    } else if (remote.sourceType === 'blank' && !remote.layout && !draft) {
      session.draft = emptySession().draft
      Object.assign(session.draft.config, { wings: 'none', stations: 0 })
    } else {
      throw new Error('Invalid editor draft')
    }
    session.id = remote.designId
    session.layoutJobId = job?.jobId
    session.conceptJobId = remote.conceptJobId
    revision.value = remote.revision
    confirmed(remote.updatedAt)
    syncedSnapshot = JSON.stringify(session)
    synced.value = true
    ready.value = true
  }

  async function openById(id: string) {
    let remote: ServerDesignDraft
    try {
      remote = await getDesignDraft(id)
    } catch (failure) {
      const status = (failure as { statusCode?: number }).statusCode
      const reason = failureReason(failure)
      if (!owner || route.query.generated === '1' ||
          (status !== 404 && reason !== 'DESIGN_DRAFT_NOT_FOUND' && reason !== 'DESIGN_BROWSER_REQUIRED')) throw failure
      // 第四阶段前保留正式方案编辑。先验证服务端记录，不能把失效草稿降级为本机编辑。
      const record = await getDesign(id)
      if (!active() || record.designId !== id || !record.draft?.config || !Array.isArray(record.draft.entities)) throw new Error()
      const local = readDraft(scope, id)
      const source = local && !local.synced && !local.layoutJobId && local.remoteId === id ? local : record
      const { draft, conceptJobId, backgroundJobId } = source
      Object.assign(session, { id, draft, conceptJobId, backgroundJobId })
      remoteId.value = id
      if (source === record) syncedSnapshot = JSON.stringify(session)
      cache()
      ready.value = true
      return
    }
    if (remote.designId !== id) throw new Error()
    restore(remote)
  }

  async function load(id?: string, fresh = false, legacy?: string) {
    error.value = ''
    try {
      if (route.query.backgroundJobId && !id && !fresh) {
        error.value = '请返回展台设计，选择要应用背景图的展台方案。'
        return
      }
      if (id && !legacy) return await openById(id)
      if (!fresh && !legacy) {
        const current = await getCurrentDesignDraft()
        if (!current) throw new Error()
        return restore(current)
      }
      if (legacy === 'guest' && owner) {
        const guestId = id || activeDesignId()
        const guest = guestId && readDraft('guest', guestId)
        if (!guest) throw new Error()
        session.draft = guest.draft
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
      const blank = route.query.blank === '1' || !owner
      if (blank && !legacy) {
        session.draft.entities = []
        Object.assign(session.draft.config, { wings: 'none', stations: 0 })
      }
      restore(await createDesignDraft({
        requestId, sourceType: blank ? 'blank' : 'template', name: name(), draft: session.draft, layout: layout(),
      }))
    } catch (failure) {
      if (!active()) return
      const reason = failureReason(failure)
      if (reason === 'DESIGN_DRAFT_EXISTS' || reason === 'DESIGN_DRAFT_NOT_FOUND' ||
          (failure as { statusCode?: number }).statusCode === 404) {
        error.value = reason === 'DESIGN_DRAFT_EXISTS'
          ? '当前已有未完成的设计，请继续编辑已有草稿。'
          : '该设计已失效或无权访问，请返回展台设计。'
        try {
          const current = await getCurrentDesignDraft()
          if (active() && current && current.designId !== id) existingId.value = current.designId
        } catch { error.value = '无法读取当前草稿，请重试。' }
        return
      }
      error.value = '无法打开方案，请重试或返回展台设计查看当前草稿。'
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
  function saveRecord() {
    cache()
    if (!owner) return Promise.resolve()
    const id = session.id
    const snapshot = JSON.stringify(session)
    const body = JSON.parse(JSON.stringify({
      name: name(), layout: layout(), draft: session.draft, conceptJobId: session.conceptJobId, backgroundJobId: session.backgroundJobId,
    }))
    const save = queue.then(async () => {
      if (!active()) throw new Error()
      await saveDesign(id, body)
      remoteId.value = id
      syncedSnapshot = snapshot
      if (JSON.stringify(session) === snapshot) cache()
      error.value = ''
    })
    queue = save.catch(() => {
      error.value = '方案同步失败，请检查网络与素材大小后重新保存。'
    })
    return save
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: Promise<void> | undefined

  async function flush() {
    try {
      // 每次只发送一份不可变快照。请求期间的编辑合并到下一次，用上一次确认的版本提交。
      while (active() && revision.value !== undefined && !blocked.value) {
        clearTimeout(timer)
        const snapshot = JSON.stringify(session)
        if (snapshot === syncedSnapshot) {
          synced.value = true
          error.value = ''
          return
        }
        synced.value = false
        savingDraft.value = true
        error.value = ''
        const { draft, layoutJobId, backgroundJobId }: Session = JSON.parse(snapshot)
        const updated = await updateDesignDraft(session.id, {
          revision: revision.value, name: name(), layout: JSON.parse(JSON.stringify(layout())),
          draft: { ...draft, layoutJobId, backgroundJobId },
        })
        if (!active()) throw new Error()
        if (updated.designId !== session.id || updated.revision !== revision.value + 1) throw new Error('Invalid revision')
        revision.value = updated.revision
        confirmed(updated.updatedAt)
        syncedSnapshot = snapshot
      }
      throw new Error('Inactive draft')
    } catch (failure) {
      clearTimeout(timer)
      if (active()) {
        const reason = failureReason(failure)
        blocked.value = ['DESIGN_DRAFT_CONFLICT', 'DESIGN_DRAFT_NOT_EDITABLE', 'DESIGN_DRAFT_NOT_FOUND',
          'DESIGN_DRAFT_GENERATING', 'DESIGN_BROWSER_REQUIRED'].includes(reason)
        error.value = reason === 'DESIGN_DRAFT_CONFLICT'
          ? '其他标签页已修改草稿，本页修改未提交。重新加载将丢弃本页修改。'
          : blocked.value ? '当前草稿已不可编辑，本页修改未提交。请返回展台设计查看当前草稿。'
            : '保存失败，修改仅保留在本页，强制关闭可能丢失。'
      }
      throw failure
    } finally {
      savingDraft.value = false
    }
  }

  function sync() {
    if (!isDraft.value) return saveRecord()
    if (!active() || blocked.value) return Promise.reject(new Error('Inactive draft'))
    if (!pending) pending = flush().finally(() => { pending = undefined })
    return pending
  }

  watch(session, () => {
    if (!ready.value || !active()) return
    if (!isDraft.value) return cache()
    clearTimeout(timer)
    synced.value = !savingDraft.value && !blocked.value && JSON.stringify(session) === syncedSnapshot
    if (synced.value) error.value = ''
    if (synced.value || savingDraft.value || error.value) return
    timer = setTimeout(() => void sync().catch(() => {}), 800)
  }, { deep: true })

  // 画布拖动使用临时副本，仅监听提交后的构件和已确认的素材。
  watch(() => {
    if (!ready.value || !isDraft.value) return
    const { entities, artwork, faces } = session.draft
    return JSON.stringify([entities, artwork?.logo || '', artwork?.product || '',
      Object.entries(faces ?? {}).filter(([, face]) => face.image).map(([id, face]) => [id, face.image])])
  }, (_, previous) => {
    if (previous && !error.value) void sync().catch(() => {})
  })
  onScopeDispose(() => clearTimeout(timer))
  const history = useLayoutHistory(() => ready.value ? session.draft : null)
  const context = {
    session, history, synced, cache, sync, load, layout, name, ready, error,
    switched, isDraft, existingId, savedAt, savingDraft, blocked,
    remoteId: computed(() => active() ? remoteId.value : undefined),
  }
  provide(designKey, context)
  return context
}

export function useDesign() {
  return inject(designKey)!
}
