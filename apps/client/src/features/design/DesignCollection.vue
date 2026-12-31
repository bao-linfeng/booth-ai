<script setup lang="ts">
import { useDesignCustomerService } from '@/features/customer-service/useCustomerServiceContext'
import { designQuoteEnabled, designQuoteLink } from '@/features/quote-request/designQuote'
import { editorPath } from '@/router/editor'
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import LegacyDraftImport from './LegacyDraftImport.vue'
import CurrentDraftCard from './CurrentDraftCard.vue'
import DraftActions from './DraftActions.vue'
import { useLayoutDraft } from './useLayoutDraft'
import { saveNotice } from './save-notice'
import { getMyProjects } from '@/services/api/projects'
import { archiveDesign, listDesigns, type DesignListItem } from '@/services/api/design/records'
import { useAuthStore } from '@/stores/auth'
import { ArrowRight, Box } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import DesignThumbnail from './DesignThumbnail.vue'

const props = defineProps<{ recent?: boolean; from?: string }>()
const { t } = useI18n()
const auth = useAuthStore()
const { consult } = useDesignCustomerService('design_history')
const router = useRouter()
const actions = ref<InstanceType<typeof DraftActions>>()
const state = useLayoutDraft()
onMounted(() => { void state.load() })

function editLink(design: DesignListItem) {
  return { path: editorPath(design.designId), query: { edit: '1', view: 'layout', from: props.from } }
}

function resume() {
  const item = state.current.value
  if (!item) return
  if (item.layoutJob && item.layoutJob.status !== 'succeeded') {
    void router.push({ path: '/design', query: { resumeDraft: item.designId } })
    return
  }
  void router.push({ path: editorPath(item.designId), query: { view: 'layout', from: props.from } })
}

const notice = ref<typeof saveNotice.value>()
function takeNotice() {
  notice.value = saveNotice.value
  saveNotice.value = undefined
}
if (!props.recent) takeNotice()

function saved() {
  if (props.recent) return
  takeNotice()
  page.value = 1
  retry.value++
  void state.load()
}

const locatingProject = ref('')
onBeforeUnmount(() => { locatingProject.value = '' })
async function relatedProjects(designId: string) {
  if (locatingProject.value) return
  const owner = auth.currentUser?.id
  locatingProject.value = designId
  try {
    const result = await getMyProjects({ designId, page: 1, pageSize: 1 }).catch(() => null)
    if (locatingProject.value !== designId || auth.currentUser?.id !== owner || !designs.value?.items.some(item => item.designId === designId)) return
    if (result?.total === 1 && result.items[0]) {
      await router.push('/projects/' + result.items[0].projectId)
    } else {
      await router.push({ path: '/projects', query: { designId } })
    }
  } finally { locatingProject.value = '' }
}

const page = ref(1)
const pageSize = props.recent ? 3 : 10
const archiveTarget = ref<DesignListItem>()
const archiving = ref(false)
const archiveFailed = ref(false)
function resetArchive() {
  archiveTarget.value = undefined
  archiving.value = false
  archiveFailed.value = false
}
watch(() => auth.currentUser?.id, () => { page.value = 1; resetArchive() })
async function confirmArchive() {
  const target = archiveTarget.value
  if (!target || archiving.value) return
  archiving.value = true
  archiveFailed.value = false
  try {
    await archiveDesign(target)
    if (archiveTarget.value !== target) return
    notice.value = { owner: auth.currentUser?.id, message: t('aiWorkbench.archiveSuccess') }
    resetArchive()
    if (page.value > 1 && designs.value?.items.length === 1) page.value--
    retry.value++
  } catch {
    if (archiveTarget.value !== target) return
    archiveFailed.value = true
    archiving.value = false
  }
}
const designs = ref<Awaited<ReturnType<typeof listDesigns>>>()
const failed = ref(false)
const retry = ref(0)
watch([() => auth.currentUser?.id, page, retry], async ([owner], _, cleanup) => {
  let cancelled = false
  cleanup(() => { cancelled = true })
  designs.value = undefined
  failed.value = false
  if (!owner) return
  try {
    const result = await listDesigns(page.value, pageSize)
    if (!cancelled) designs.value = result
  } catch { if (!cancelled) failed.value = true }
}, { immediate: true })
</script>

<template>
  <div class="space-y-4">
    <p v-if="notice && notice.owner === auth.currentUser?.id" role="status" class="rounded-lg bg-muted p-3">{{ notice.message }}</p>
    <CurrentDraftCard :state="state" :actions="actions" can-retry @resume="resume" @saved="saved" />
    <DraftActions ref="actions" />
    <LegacyDraftImport v-if="auth.currentUser && !recent" :key="auth.currentUser.id" :owner="auth.currentUser.id" />
    <h2 v-if="auth.currentUser && !recent" class="studio-section-title">
      {{ t('aiWorkbench.savedDesigns') }} <span v-if="designs" class="text-muted-foreground">({{ designs.total }})</span>
    </h2>
    <RouterLink v-if="!auth.currentUser" :to="{ path: '/login', query: { redirect: $route.fullPath } }" >{{ t('aiWorkbench.login') }}</RouterLink>
    <Button v-else-if="failed" variant="outline" @click="retry++">{{ t('aiWorkbench.retry') }}</Button>
    <template v-else-if="designs">
      <p v-if="!designs.items.length" class="text-muted-foreground">{{ t('aiWorkbench.empty') }}</p>
      <div v-else class="studio-grid">
        <div v-for="design in designs.items" :key="design.designId"
          class="flex min-w-0 flex-col rounded-lg border bg-card p-4 md:p-6 transition-colors hover:border-primary/60">
          <RouterLink class="group block flex-1" :to="editLink(design)">
            <div class="mb-4 flex aspect-[4/3] justify-center rounded-md bg-image-surface p-4 text-primary" aria-hidden="true">
              <DesignThumbnail v-if="design.preview" class="size-full" :preview="design.preview" />
              <Box v-else class="size-10 self-center opacity-50" />
            </div>
            <h3 class="studio-card-title line-clamp-2 break-words group-hover:text-primary">{{ design.name }}</h3>
            <p v-if="design.preview" class="mt-1 text-sm text-muted-foreground">{{ design.preview.width / 1000 }} × {{ design.preview.depth / 1000 }} m</p>
            <div class="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <time class="text-muted-foreground" :datetime="design.updatedAt">{{ new Date(design.updatedAt).toLocaleString() }}</time>
              <span class="inline-flex items-center gap-1 text-primary">{{ t('aiWorkbench.edit') }}<ArrowRight class="size-3" /></span>
            </div>
          </RouterLink>
          <div v-if="!recent" class="mt-3 flex flex-wrap gap-2">
            <Button v-if="designQuoteEnabled" size="sm" as-child>
              <RouterLink v-if="design.quoteState === 'review_layout'" :to="editLink(design)">
                {{ t('designQuote.reviewLayout') }}
              </RouterLink>
              <RouterLink v-else :to="designQuoteLink(design)">
                {{ t(design.quoteState === 'recalculate' ? 'designQuote.recalculateFirst' : 'titles.quoteRequest') }}
              </RouterLink>
            </Button>
            <Button size="sm" variant="outline" :disabled="!!locatingProject" @click="relatedProjects(design.designId)">
              {{ locatingProject === design.designId ? t('projects.loading') : t('designQuote.projects') }}
            </Button>
            <Button size="sm" variant="ghost" @click="archiveTarget = design">{{ t('aiWorkbench.archive') }}</Button>
          </div>
          <Button v-if="!recent" variant="outline" size="sm" class="mt-3 w-full" @click="consult(design)">
            {{ t('customerService.consult') }} · v{{ design.revision }}
          </Button>
        </div>
      </div>
      <div v-if="!recent && designs.total > pageSize" class="mt-3 flex justify-end gap-2">
        <Button variant="outline" :disabled="page === 1" @click="page--">{{ t('aiWorkbench.prev') }}</Button>
        <Button variant="outline" :disabled="page * pageSize >= designs.total" @click="page++">{{ t('aiWorkbench.next') }}</Button>
      </div>
    </template>
    <p v-else>{{ t('aiWorkbench.loading') }}</p>
    <Dialog :open="!!archiveTarget" @update:open="open => { if (!open && !archiving) resetArchive() }">
      <DialogContent v-if="archiveTarget">
        <DialogHeader>
          <DialogTitle>{{ t('aiWorkbench.archiveTitle') }}</DialogTitle>
          <DialogDescription>{{ t('aiWorkbench.archiveDescription') }}</DialogDescription>
        </DialogHeader>
        <p class="break-words">{{ archiveTarget.name }} · v{{ archiveTarget.revision }}</p>
        <p v-if="archiveFailed" role="alert" class="text-sm text-destructive">{{ t('aiWorkbench.archiveError') }}</p>
        <DialogFooter>
          <Button variant="outline" :disabled="archiving" @click="resetArchive">{{ t('aiWorkbench.archiveCancel') }}</Button>
          <Button :disabled="archiving" @click="confirmArchive">{{ t(archiving ? 'aiWorkbench.archiving' : 'aiWorkbench.archiveConfirm') }}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
</template>
