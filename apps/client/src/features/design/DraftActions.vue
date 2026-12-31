<script setup lang="ts">
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { designQuoteLink } from '@/features/quote-request/designQuote'
import { useRoute, useRouter } from 'vue-router'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import type { DesignReference } from '@/services/api/customer-service'
import { useAuthStore } from '@/stores/auth'
import { draftEditingError, finishDraft, replaceDraft, type DraftStart, type ServerDesignDraft } from '@/services/api/design/drafts'
import { saveDesignBomVersion } from '@/services/api/design/bom'
import { layoutChecks } from './layout-checks'
import DesignThumbnail from './DesignThumbnail.vue'
import { saveNotice } from './save-notice'

const router = useRouter()
const route = useRoute()
const auth = useAuthStore()
type Result = ServerDesignDraft | 'continue' | 'done' | null
type Mode = 'choose' | 'save' | 'discard'
type Editor = {
  quote?: boolean
  consult?: (record?: DesignReference) => Promise<void>
  prepare: (discard: boolean) => Promise<ServerDesignDraft>
  release: () => void
  issue: () => string | undefined
}
const current = shallowRef<ServerDesignDraft>()
const mode = ref<Mode>('choose')
const title = ref('')
const target = ref<'new' | 'update'>('new')
const { t } = useI18n()
const quoting = ref(false)
const consulting = ref(false)
const busy = ref(false)
const error = ref('')
const conflict = ref(false)
let pending: { resolve: (value: Result) => void; next?: DraftStart; editor?: Editor } | undefined
const dimensions = computed(() => current.value?.draft?.config ?? current.value?.generationInput)
const preview = computed(() => {
  const item = current.value
  if (!item?.layout || !item.draft?.entities) return
  return { width: item.layout.width, depth: item.layout.depth, blocks: item.draft.entities }
})
const status = computed(() => {
  const state = current.value?.layoutJob?.status
  return state ? ({ pending: '等待生成', generating: '正在生成', succeeded: '已生成', cancelled: '已取消', failed: '生成失败' })[state] : '编辑中'
})
const unavailable = computed(() => {
  const item = current.value
  const editingError = item && draftEditingError(item)
  if (editingError) return editingError
  if (!auth.currentUser) return '登录后可保存方案。'
  if (['pending', 'generating'].includes(item?.layoutJob?.status ?? '')) return '正在生成，请等待生成完成后再保存。'
  if (!item?.layout && !item?.draft?.plan && !item?.layoutJob?.result) return '尚无平面布局，暂时无法保存方案。'
  return ''
})

function close(value: Result = null) {
  pending?.resolve(value)
  pending = undefined
  current.value = undefined
  busy.value = false
}
watch(() => auth.currentUser?.id, () => close())
function identityChanged(event: StorageEvent) {
  if (!event.key || event.key === 'auth') close()
}
window.addEventListener('storage', identityChanged)
onScopeDispose(() => {
  window.removeEventListener('storage', identityChanged)
  close()
})
function open(item: ServerDesignDraft, step: Mode, next?: DraftStart, editor?: Editor) {
  if (pending) return Promise.resolve(null)
  current.value = item
  mode.value = step
  quoting.value = !!editor?.quote
  consulting.value = !!editor?.consult
  title.value = item.name || '展台布局方案'
  target.value = item.sourceDesignId ? 'update' : 'new'
  error.value = ''
  conflict.value = false
  return new Promise<Result>(resolve => { pending = { resolve, next, editor } })
}
defineExpose({
  async replace(item: ServerDesignDraft, next: DraftStart) {
    const result = await open(item, 'choose', next)
    return result === 'done' ? null : result
  },
  save: (item: ServerDesignDraft, editor?: Editor) => open(item, 'save', undefined, editor),
  async discard(item: ServerDesignDraft, editor?: Editor) {
    return await open(item, 'discard', undefined, editor) === 'done'
  },
})

function consultWithoutSaving() {
  const consult = pending?.editor?.consult
  close()
  void consult?.()
}

async function confirm() {
  const operation = pending
  if (!operation || !current.value || busy.value) return
  const { next, editor } = operation
  const discard = mode.value === 'discard'
  const name = title.value.trim()
  if (!discard && (!name || unavailable.value)) return
  busy.value = true
  error.value = ''
  try {
    const item = editor ? await editor.prepare(discard) : current.value
    if (pending !== operation) return
    const decision = discard ? { action: 'discard' as const } : { action: 'save' as const, name, target: target.value }
    if (next) {
      const created = await replaceDraft(item, decision, next)
      if (pending === operation) close(created)
      return
    }
    const saved = await finishDraft(item.designId, item.revision, decision)
    if (pending !== operation) return
    editor?.release()
    if (discard) {
      close('done')
      if (editor) await router.replace('/design')
      return
    }
    let message = '方案已保存。'
    try {
      const draft = item.draft
      const issue = editor ? editor.issue() : draft?.config && draft.entities
        ? layoutChecks(draft.entities, draft.config).find(check => check.blocking)?.message : undefined
      if (!item.layout || issue) message += '未生成清单。' + (issue || '请先在编辑器中复核平面布局。')
      else {
        const version = await saveDesignBomVersion(saved.designId, saved.revision, name, item.layout)
        message += '已生成清单版本 v' + version.revision + '。'
      }
    } catch (failure) {
      const e = failure as { statusCode?: number }
      message += e.statusCode === 409 ? '方案已被更新，未生成旧版本清单。'
        : e.statusCode === 400 ? '布局未通过算量检查，未生成清单。'
          : '清单生成失败，请检查布局或网络后重试。'
    }
    if (pending !== operation) return
    saveNotice.value = { owner: auth.currentUser?.id, message }
    close('done')
    void editor?.consult?.(saved)
    await router.replace(editor?.quote ? designQuoteLink(saved) : '/history/designs')
  } catch (failure) {
    if (pending !== operation) return
    const e = failure as { data?: { error?: { reason?: string } }; reason?: string }
    const reason = e.data?.error?.reason ?? e.reason
    if (reason === 'DESIGN_RECORD_CONFLICT') {
      target.value = 'new'
      conflict.value = true
      error.value = '原方案已更新，请另存为新方案。'
    } else if (reason === 'DESIGN_TEMPLATE_UNAVAILABLE') {
      error.value = t('schemeDetail.templateUnavailable')
    } else if (reason?.startsWith('DESIGN_DRAFT_')) {
      error.value = '草稿状态已变化，请重新加载后再操作。'
    } else error.value = '操作失败，请检查网络后重试。'
  } finally {
    if (pending === operation) busy.value = false
  }
}
</script>

<template>
  <Dialog :open="!!current" @update:open="value => { if (!value && !busy) close() }">
    <DialogContent v-if="current">
      <DialogHeader>
        <DialogTitle>{{ mode === 'choose' ? '当前已有未完成的设计' : mode === 'save' ? '保存方案' : '放弃草稿' }}</DialogTitle>
        <DialogDescription>{{ mode === 'discard' ? '放弃后无法继续编辑此草稿，已保存的原方案不受影响。' : consulting ? '附带设计卡片需要先保存方案。保存后将结束编辑，并将方案名称和版本发送给客服。' : mode === 'save' ? '保存后将结束当前草稿的编辑。' : '请选择如何处理当前草稿。' }}</DialogDescription>
      </DialogHeader>
      <div class="flex items-center gap-3 rounded-lg bg-muted p-3 text-sm">
        <DesignThumbnail v-if="preview" :preview="preview" class="size-20 shrink-0 text-primary" aria-label="草稿布局预览" />
        <img v-else-if="current.referenceUrls?.[0]" :src="current.referenceUrls[0]" alt="草稿参考图" class="size-20 rounded object-contain" />
        <div class="min-w-0 break-words">
          <strong>{{ current.name || '展台布局方案' }}</strong>
          <p><span v-if="dimensions">{{ dimensions.width }} × {{ dimensions.depth }} × {{ dimensions.height }} m · </span>{{ status }}</p>
          <p class="text-muted-foreground">最近编辑 {{ new Date(current.updatedAt).toLocaleString() }}</p>
        </div>
      </div>
      <template v-if="mode === 'save'">
        <label class="space-y-2">方案名称<Input v-model="title" maxlength="80" :disabled="busy" /></label>
        <fieldset v-if="current.sourceDesignId" class="flex gap-4 text-sm" :disabled="busy">
          <label><input v-model="target" type="radio" value="update" :disabled="conflict" /> 更新原方案</label>
          <label><input v-model="target" type="radio" value="new" /> 另存为新方案</label>
        </fieldset>
      </template>
      <p v-if="mode !== 'discard' && unavailable" class="text-sm text-muted-foreground">{{ unavailable }}</p>
      <p v-if="error" role="alert" class="text-sm text-destructive">{{ error }}</p>
      <DialogFooter class="flex-wrap gap-2">
        <template v-if="mode === 'choose'">
          <Button variant="outline" @click="close('continue')">继续编辑</Button>
          <Button :disabled="!!unavailable" @click="mode = 'save'">保存后新建</Button>
          <Button variant="destructive" @click="mode = 'discard'">放弃并新建</Button>
        </template>
        <template v-else>
          <Button variant="outline" :disabled="busy" @click="close()">取消</Button>
          <Button v-if="consulting" variant="outline" :disabled="busy" @click="consultWithoutSaving">普通咨询</Button>
          <Button v-if="mode === 'save' && !auth.currentUser" @click="router.push({ path: '/login', query: { redirect: route.fullPath } })">登录</Button>
          <Button v-else :variant="mode === 'discard' ? 'destructive' : 'default'" :disabled="busy || (mode === 'save' && (!title.trim() || !!unavailable))" @click="confirm">
            {{ busy ? (mode === 'discard' ? '放弃中…' : '保存中…') : mode === 'discard' ? '确认放弃' : quoting ? t('designQuote.save') : consulting ? '保存并咨询' : '确认保存' }}
          </Button>
        </template>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
