import { computed, ref, watch } from 'vue'
import { layoutChecks } from './layout-checks'
import type { DesignFixture } from '@/services/api/design/fixtures'
import { downloadDesignBom, previewDesignBom, type DesignBomPreview, type DesignBomLayout } from '@/services/api/design/bom'
import { PRODUCT_NAME, productSystemError } from './product-system'
import { useDesign } from './design'

export function useDesignBom(visible: () => boolean, models: () => DesignFixture[] = () => []) {
  const { session, sync, name, layout: source } = useDesign()
  function productionIssue() {
    const { entities, config } = session.draft
    return layoutChecks(entities, config, models(), result.value?.metrics?.deckMm).find(issue => issue.blocking)?.message
      ?? result.value?.issues?.find(issue => issue.severity === 'error')?.message
  }
  const result = ref<DesignBomPreview | null>(null)
  const previousPreview = ref<DesignBomPreview | null>(null)
  const previewError = ref('')
  const exportError = ref('')
  const downloading = ref(false)
  const retry = ref(0)
  const input = computed(() => JSON.stringify(source()))
  const title = computed(() => name().trim().slice(0, 80) || `${PRODUCT_NAME} 展台`)
  watch([visible, input, () => session.id, retry], ([open, serialized, draftId], old, onCleanup) => {
    if (!open || serialized !== old[1] || draftId !== old[2]) previousPreview.value = null
    result.value = null
    previewError.value = ''
    exportError.value = ''
    if (!open || !draftId) return
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        await sync()
        if (controller.signal.aborted || serialized !== input.value) return
        const preview = await previewDesignBom(JSON.parse(serialized) as DesignBomLayout, controller.signal, { draftId })
        if (!controller.signal.aborted) result.value = preview
      } catch (error) {
        if (controller.signal.aborted) return
        const status = (error as { statusCode?: number }).statusCode
        previewError.value = productSystemError(error) ?? (status === 400 ? '布局包含无效尺寸或模块数量超限，请检查后重试。' : '暂时无法生成物料清单，请重试。')
      }
    }, 180)
    onCleanup(() => { window.clearTimeout(timer); controller.abort() })
  }, { immediate: true })

  async function download() {
    const preview = result.value
    const serialized = input.value
    const draftId = session.id
    if (downloading.value || !preview) return
    const issue = productionIssue()
    if (issue) {
      exportError.value = '暂无法导出。' + issue
      return
    }
    downloading.value = true
    exportError.value = ''
    try {
      await sync()
      if (result.value !== preview || serialized !== input.value || draftId !== session.id) return
      await downloadDesignBom(title.value, JSON.parse(serialized) as DesignBomLayout, { draftId, preview })
      if (result.value === preview) previousPreview.value = null
    } catch (error) {
      if (result.value !== preview) return
      const reason = (error as { data?: { error?: { reason?: string } } }).data?.error?.reason
      if (reason === 'DESIGN_BOM_PREVIEW_CHANGED') {
        previousPreview.value = preview
        retry.value++
        return
      }
      exportError.value = productSystemError(error) ?? 'Excel 下载失败，请重试。'
    } finally { downloading.value = false }
  }

  return { result, previousPreview, previewError, productionIssue, exportError, downloading, retry: () => { retry.value++ }, download }
}
