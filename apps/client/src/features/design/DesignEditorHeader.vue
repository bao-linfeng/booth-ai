<script lang="ts">
export const VIEW_TABS = [
  { id: 'plan', label: '平面布局', description: '编辑墙体与展具' },
  { id: 'art', label: '展台画面', description: '逐面编辑背景与标识' },
  { id: 'visual', label: '效果预览', description: '查看多视角效果图' },
  { id: 'orbit', label: '360° 查看', description: '旋转查看展台模型' },
  { id: 'framework', label: '结构预览', description: '查看框架与连接结构' },
  { id: 'bom', label: '物料清单', description: '查看用量与导出 Excel' },
] as const
export type ViewTab = typeof VIEW_TABS[number]['id']
</script>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { designQuoteEnabled } from '@/features/quote-request/designQuote'
import { useAuthStore } from '@/stores/auth'
import { useDesignCustomerService } from '@/features/customer-service/useCustomerServiceContext'
import { MessageCircle, Save } from 'lucide-vue-next'
import { ref } from 'vue'
import { Button } from '@/components/ui/button'
import DraftActions from './DraftActions.vue'
import { useDesign } from './design'

const props = defineProps<{ active: ViewTab; issue: () => string | undefined }>()
defineEmits<{ select: [view: ViewTab] }>()
const { session, name, synced, savingDraft, savedAt, blocked, error, prepare, release, snapshot, released } = useDesign()
const actions = ref<InstanceType<typeof DraftActions>>()
const editor = { prepare, release, issue: props.issue }
const auth = useAuthStore()
const { t } = useI18n()
const { consult } = useDesignCustomerService('design_editor')
function consultDesign() {
  if (!auth.isLoggedIn || blocked.value || released.value) return consult()
  return actions.value?.save(snapshot(), { ...editor, consult })
}
const groups = [
  { label: '设计编辑', tabs: VIEW_TABS.slice(0, 2) },
  { label: '效果查看', tabs: VIEW_TABS.slice(2, 4) },
  { label: '生产资料', tabs: VIEW_TABS.slice(4) },
]
const { config } = session.draft
</script>

<template>
  <header class="mb-4 flex flex-wrap items-end justify-between gap-4">
    <div class="min-w-0">
      <h1 class="my-1 break-words text-2xl font-semibold tracking-tight sm:text-3xl">{{ name() }}</h1>
      <p class="text-sm text-muted-foreground">
        标准展台 · {{ config.width }} × {{ config.depth }} m · {{ Number((config.width * config.depth).toFixed(2)) }} ㎡ ·
        <span role="status">{{ savingDraft ? '正在保存…' : error ? '保存失败' : synced ? '已保存 ' + savedAt : '待保存' }}</span>
      </p>
    </div>
    <div class="flex flex-wrap gap-2">
      <slot />
      <DraftActions ref="actions" />
      <Button variant="outline" size="sm" @click="consultDesign">
        <MessageCircle class="size-4" aria-hidden="true" />咨询客服
      </Button>
      <Button v-if="designQuoteEnabled && auth.isLoggedIn" variant="outline" size="sm" :disabled="blocked || released"
        @click="actions?.save(snapshot(), { ...editor, quote: true })">{{ t('titles.quoteRequest') }}</Button>
      <Button variant="outline" size="sm" :disabled="blocked || released" @click="actions?.discard(snapshot(), editor)">放弃草稿</Button>
      <Button size="sm" :disabled="blocked || released" @click="actions?.save(snapshot(), editor)">
        <Save class="size-4" aria-hidden="true" />保存方案
      </Button>
    </div>
  </header>
  <nav class="mb-3 grid gap-3 lg:grid-cols-3" aria-label="展台设计视图">
    <div v-for="group in groups" :key="group.label" class="grid grid-cols-2 gap-2">
      <h2 class="col-span-2 text-xs font-medium text-muted-foreground">{{ group.label }}</h2>
      <button v-for="tab in group.tabs" :key="tab.id" type="button" :aria-pressed="active === tab.id"
        class="grid gap-1 rounded-lg border bg-card px-3 py-2 text-left text-sm font-semibold hover:bg-muted disabled:opacity-50 aria-pressed:border-warning aria-pressed:bg-warning/10"
        @click="$emit('select', tab.id)">
        <span>{{ tab.label }}</span>
        <small class="font-normal text-muted-foreground">{{ tab.description }}</small>
      </button>
    </div>
  </nav>
</template>
