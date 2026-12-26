import { computed, ref, watch } from 'vue'
import { layoutChecks } from './layout-checks'
import type { DesignFixture } from '@/services/api/design/fixtures'
import { refAutoReset } from '@vueuse/core'
import { useRoute, useRouter } from 'vue-router'
import { downloadDesignBom, previewDesignBom, saveDesignBomVersion, type DesignBom, type DesignBomLayout } from '@/services/api/design/bom'
import { PRODUCT_NAME, productSystemError } from './product-system'
import { useDesign } from './design'
import { useAuthStore } from '@/stores/auth'

export function useDesignBom(visible: () => boolean, models: () => DesignFixture[] = () => []) {
  const { session, isDraft, sync, remoteId, name, layout: source } = useDesign()
  function productionIssue() {
    const { entities, config } = session.draft
    return layoutChecks(entities, config, models()).find(issue => issue.blocking)?.message
  }
  const draftKey = () => 'fs62.design.' + session.id
  const route = useRoute()
  const router = useRouter()
  const auth = useAuthStore()
  const result = ref<DesignBom | null>(null)
  const previewError = ref('')
  const saveError = ref('')
  const exportError = ref('')
  const saving = ref(false)
  const saveSuccess = refAutoReset(false, 3000)
  const downloading = ref(false)
  const retry = ref(0)
  const archived = ref<{ id: string; revision: number; input: string; owner: string; ruleVersion: number }>()
  const input = computed(() => JSON.stringify(source()))
  const title = computed(() => name().trim().slice(0, 80) || `${PRODUCT_NAME} 展台`)
  const fingerprint = computed(() => JSON.stringify([title.value, input.value]))
  const saved = computed(() => {
    const version = archived.value
    if (!version || version.input !== fingerprint.value || version.owner !== auth.currentUser?.id) return
    if (result.value && version.ruleVersion !== result.value.ruleVersion) return
    return version
  })
  watch([() => auth.currentUser?.id, draftKey], ([owner, key]) => {
    archived.value = undefined
    if (!owner) return
    try {
      const value = localStorage.getItem(`${key}.bom-version.${owner}`)
      if (value) archived.value = JSON.parse(value) as typeof archived.value
    } catch { /* draft storage unavailable */ }
  }, { immediate: true })

  watch([visible, input, retry, remoteId], ([open, serialized, , designId], _, onCleanup) => {
    result.value = null
    previewError.value = ''
    exportError.value = ''
    if (!open) return
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        if (isDraft.value) {
          await sync()
          if (controller.signal.aborted || serialized !== input.value) return
        }
        const preview = await previewDesignBom(JSON.parse(serialized) as DesignBomLayout, controller.signal, designId)
        if (!controller.signal.aborted) result.value = preview
      } catch (error) {
        if (controller.signal.aborted) return
        const status = (error as { statusCode?: number }).statusCode
        previewError.value = productSystemError(error) ?? (status === 400 ? '布局包含无效尺寸或模块数量超限，请检查后重试。' : '暂时无法生成物料清单，请重试。')
      }
    }, 180)
    onCleanup(() => { window.clearTimeout(timer); controller.abort() })
  }, { immediate: true })

  async function save(persistDraft: () => void) {
    if (saving.value) return
    saveSuccess.value = false
    saveError.value = ''
    try {
      persistDraft()
    } catch {
      saveError.value = '无法保存本机草稿，请检查浏览器存储空间。'
      return
    }
    const owner = auth.currentUser?.id
    if (!owner && !isDraft.value) {
      const redirect = router.resolve({ path: route.path, query: { ...route.query, legacy: 'guest' } }).fullPath
      await router.push({ path: '/login', query: { redirect } })
      return
    }
    if (isDraft.value) {
      saving.value = true
      try {
        await sync()
        saveSuccess.value = true
        if (visible() && previewError.value) retry.value++
      } catch { /* 编辑器统一展示草稿错误 */ }
      finally { saving.value = false }
      return
    }
    if (!owner) return
    const versionInput = fingerprint.value
    const scope = draftKey()
    saving.value = true
    try {
      const id = session.id
      const savedTitle = title.value
      const snapshot = JSON.parse(input.value) as DesignBomLayout
      const issue = productionIssue()
      await sync()
      if (issue) {
        saveError.value = '草稿已保存，未生成清单版本。' + issue
        return
      }
      if (auth.currentUser?.id !== owner) return
      const version = await saveDesignBomVersion(id, savedTitle, snapshot)
      const archive = { id: version.id, revision: version.revision, input: versionInput, owner, ruleVersion: version.bom.ruleVersion }
      if (auth.currentUser?.id === owner && draftKey() === scope) {
        archived.value = archive
        saveSuccess.value = true
      }
      try { localStorage.setItem(`${scope}.bom-version.${owner}`, JSON.stringify(archive)) } catch { /* server version is saved */ }
    } catch (error) {
      saveError.value = productSystemError(error) ?? '服务端未保存清单版本，本机草稿已保留。请检查布局后重试。'
    } finally { saving.value = false }
  }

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
      if (isDraft.value) await sync()
      await downloadDesignBom(title.value, JSON.parse(input.value) as DesignBomLayout, saved.value, remoteId.value)
    } catch (error) {
      exportError.value = productSystemError(error) ?? 'Excel 下载失败，请重试。'
    } finally { downloading.value = false }
  }

  return { result, previewError, saveError, saveSuccess, exportError, saving, downloading, saved, retry: () => { retry.value++ }, save, download }
}
