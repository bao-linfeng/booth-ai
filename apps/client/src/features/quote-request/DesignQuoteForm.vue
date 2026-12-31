<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { Button } from '@/components/ui/button'
import { useDesignCustomerService } from '@/features/customer-service/useCustomerServiceContext'
import { saveNotice } from '@/features/design/save-notice'
import { productSystemError } from '@/features/design/product-system'
import { useAuthStore } from '@/stores/auth'
import { editorPath } from '@/router/editor'
import { loadDesignQuote, submitDesignQuote, type DesignQuoteContext, type DesignQuoteRequest } from '@/services/api/design-quote-requests'
import { toRequestPayload } from './form'
import { useRequestDraft } from './useRequestDraft'
import { useRequestSubmission } from './useRequestSubmission'
import { useRequestValidation } from './useRequestValidation'
import DesignQuoteSummary from './DesignQuoteSummary.vue'
import DesignQuotePaused from './DesignQuotePaused.vue'
import RequestFormFields from './RequestFormFields.vue'
import RequestReceipt from './RequestReceipt.vue'

const route = useRoute()
const { t } = useI18n()
const auth = useAuthStore()
const designId = String(route.params.designId)
const revision = Number(route.query.revision)
const owner = auth.currentUser!.id
const draft = useRequestDraft('design', `booth:design-quote:${owner}:${designId}:${revision}`, auth.currentUser)
const { form, pending, receipt } = draft
const { validate, fieldErrors } = useRequestValidation(form, { isLoggedIn: () => auth.isLoggedIn })
const { consult } = useDesignCustomerService('design_history')
const notice = ref(saveNotice.value?.owner === owner ? saveNotice.value.message : '')
saveNotice.value = undefined
const context = shallowRef<DesignQuoteContext>()
const loading = ref(false)
const paused = ref(false)
const conflict = ref(false)
const error = ref('')
const confirmed = ref(false)
const needsLayout = ref(false)
const invalidLayout = computed(() => needsLayout.value || context.value?.issues.some(issue => issue.severity === 'error'))
const ready = computed(() => !!context.value?.confirmationToken && !!context.value.bomVersionId &&
  !!context.value.designSnapshot.layout && !invalidLayout.value)
const reasonMessages: Record<string, string> = {
  DESIGN_DRAFT_LAYOUT_REQUIRED: 'designQuote.unavailable',
  DESIGN_RECORD_CONFLICT: 'designQuote.changed',
  DESIGN_QUOTE_CHANGED: 'designQuote.changed',
  DESIGN_QUOTE_NOT_READY: 'designQuote.unavailable',
  DESIGN_QUOTE_FILE_FAILED: 'designQuote.fileFailed',
}

async function refresh(recalculate = false, initial = false) {
  if (loading.value || pending.value) return
  loading.value = true
  error.value = ''
  confirmed.value = false
  conflict.value = false
  needsLayout.value = false
  if (!initial) notice.value = ''
  try {
    const result = await loadDesignQuote(designId, recalculate ? context.value?.designSnapshot.revision : undefined)
    context.value = result
    if (initial && revision && revision !== result.designSnapshot.revision) {
      notice.value = [notice.value, t('designQuote.latest')].filter(Boolean).join(' ')
    }
  } catch (failure) {
    const reason = (failure as { data?: { error?: { reason?: string } } }).data?.error?.reason
    if (reason === 'ROUTE_NOT_FOUND') {
      paused.value = true
      return
    }
    needsLayout.value = reason === 'DESIGN_DRAFT_LAYOUT_REQUIRED'
    conflict.value = true
    error.value = productSystemError(failure) || t(reasonMessages[reason ?? ''] || 'projects.errorLoadFailed')
  } finally { loading.value = false }
}

const { busy, submit } = useRequestSubmission<DesignQuoteRequest>({
  draft, error, conflict, resumeEditing: async () => { if (!context.value) await refresh() }, validate, reasonMessages, send: submitDesignQuote,
  onRouteUnavailable: () => { paused.value = true },
  currentUserId: () => auth.currentUser?.id ?? null,
  ready: () => ready.value && confirmed.value && !conflict.value && !loading.value && auth.currentUser?.id === owner,
  messages: { accountChanged: 'quoteRequest.errorAccountChanged', rejected: 'quoteRequest.errorFormInvalid', network: 'quoteRequest.errorNetworkSubmit' },
  build(requestKey) {
    const current = context.value!
    return { ...toRequestPayload(form), requestKey, designId, expectedRevision: current.designSnapshot.revision,
      bomVersionId: current.bomVersionId!, confirmationToken: current.confirmationToken!, confirmed: true }
  },
})
const frozen = computed(() => busy.value || !!pending.value)
function retryAfterPause() {
  paused.value = false
  if (pending.value) void submit()
  else void refresh(false, !context.value)
}
function newRequest() {
  receipt.value = null
  draft.persist()
  void refresh()
}
if (!receipt.value && !pending.value) void refresh(false, true)
</script>

<template>
  <RequestReceipt v-if="receipt" :receipt="receipt" logged-in :guest-email="form.email" @new-request="newRequest" />
  <DesignQuotePaused v-else-if="paused">
    <Button variant="outline" type="button" @click="retryAfterPause">
      {{ t(pending ? 'quoteRequest.retrySubmit' : 'quoteRequest.refreshAndConfirm') }}
    </Button>
  </DesignQuotePaused>
  <div v-else class="space-y-6">
    <header class="studio-header"><h1 class="studio-title">{{ t('projects.sourceDesignQuote') }}</h1></header>
    <p v-if="notice" role="status" class="rounded-lg bg-muted p-3">{{ notice }}</p>
    <form class="grid items-start gap-6 lg:grid-cols-2" novalidate @submit.prevent="submit">
      <div class="min-w-0 space-y-4">
        <Button v-if="!pending && !loading && invalidLayout" as-child>
          <RouterLink :to="{ path: editorPath(designId), query: { edit: '1', view: 'layout', from: 'designs' } }">
            {{ t('designQuote.reviewLayout') }}
          </RouterLink>
        </Button>
        <p v-if="loading" role="status">{{ t('projects.loading') }}</p>
        <template v-else-if="context && !pending">
          <DesignQuoteSummary :snapshot="context.designSnapshot" :items="context.designBomItems" />
          <p v-for="(issue, index) in context.issues" :key="index" role="alert" class="text-sm"
            :class="issue.severity === 'error' ? 'text-destructive' : 'text-warning'">{{ issue.message }}</p>
          <label v-if="ready && !conflict" class="flex items-start gap-2 text-sm">
            <input v-model="confirmed" type="checkbox" class="mt-1" />
            {{ t('designQuote.confirm') }}
          </label>
          <p v-else-if="!ready" class="text-sm text-muted-foreground">{{ t('designQuote.unavailable') }}</p>
          <div class="flex flex-wrap gap-2">
            <Button v-if="!ready && context.designSnapshot.layout && !conflict && !invalidLayout" type="button" @click="refresh(true)">{{ t('designQuote.recalculate') }}</Button>
            <Button variant="outline" type="button" @click="consult(context.designSnapshot)">{{ t('customerService.consult') }}</Button>
            <Button variant="link" type="button" as-child><RouterLink to="/history/designs">{{ t('aiWorkbench.myDesigns') }}</RouterLink></Button>
          </div>
        </template>
        <div v-else-if="!pending" class="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" @click="consult()">{{ t('customerService.consult') }}</Button>
          <Button type="button" variant="link" as-child><RouterLink to="/history/designs">{{ t('aiWorkbench.myDesigns') }}</RouterLink></Button>
        </div>
        <p v-else-if="!busy" role="status">{{ t('projects.sourceDesignQuote') }} · v{{ pending.expectedRevision }} · {{ error || t('quoteRequest.errorNetworkSubmit') }}</p>
      </div>
      <div class="min-w-0 space-y-4">
        <fieldset :disabled="frozen" class="studio-panel min-w-0 divide-y">
          <RequestFormFields :form="form" :errors="fieldErrors" :frozen="frozen" logged-in />
        </fieldset>
        <p v-if="error && !pending" role="alert" class="text-sm text-destructive">{{ error }}</p>
        <Button v-if="!pending && (conflict || !context)" variant="outline" type="button" :disabled="loading" @click="refresh()">{{ t('quoteRequest.refreshAndConfirm') }}</Button>
        <Button type="submit" class="w-full" :disabled="busy || loading || (!pending && (!ready || conflict || !confirmed))">
          {{ busy ? t('quoteRequest.submitting') : pending ? t('quoteRequest.retrySubmit') : t('quoteRequest.submitQuote') }}
        </Button>
      </div>
    </form>
  </div>
</template>
