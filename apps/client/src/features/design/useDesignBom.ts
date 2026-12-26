import { computed, ref, watch } from 'vue'
import { layoutChecks } from './layout-checks'
import type { DesignFixture } from '@/services/api/design/fixtures'
import { downloadDesignBom, previewDesignBom, type DesignBom, type DesignBomLayout } from '@/services/api/design/bom'
import { PRODUCT_NAME, productSystemError } from './product-system'
import { useDesign } from './design'

export function useDesignBom(visible: () => boolean, models: () => DesignFixture[] = () => []) {
  const { session, sync, name, layout: source } = useDesign()
  function productionIssue() {
    const { entities, config } = session.draft
    return layoutChecks(entities, config, models()).find(issue => issue.blocking)?.message
      ?? result.value?.issues?.find(issue => issue.severity === 'error')?.message
  }
  const result = ref<DesignBom | null>(null)
  const previewError = ref('')
  const exportError = ref('')
  const downloading = ref(false)
  const retry = ref(0)
  const input = computed(() => JSON.stringify(source()))
  const title = computed(() => name().trim().slice(0, 80) || `${PRODUCT_NAME} 展台`)
  watch([visible, input, retry], ([open, serialized], _, onCleanup) => {
    result.value = null
    previewError.value = ''
    exportError.value = ''
    if (!open) return
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        await sync()
        if (controller.signal.aborted || serialized !== input.value) return
        const preview = await previewDesignBom(JSON.parse(serialized) as DesignBomLayout, controller.signal)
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
    if (downloading.value || !result.value) return
    const issue = productionIssue()
    if (issue) {
      exportError.value = '暂无法导出。' + issue
      return
    }
    downloading.value = true
    exportError.value = ''
    try {
      await sync()
      await downloadDesignBom(title.value, JSON.parse(input.value) as DesignBomLayout)
    } catch (error) {
      exportError.value = productSystemError(error) ?? 'Excel 下载失败，请重试。'
    } finally { downloading.value = false }
  }

  return { result, previewError, productionIssue, exportError, downloading, retry: () => { retry.value++ }, download }
}
