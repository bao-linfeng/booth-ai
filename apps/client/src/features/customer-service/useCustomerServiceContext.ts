import { computed, onBeforeUnmount, watch } from 'vue'
import { useAuthStore } from '@/stores/auth'
import type { DesignReference, EntryPoint } from '@/services/api/customer-service'
import { useCustomerService, type PageContext } from './useCustomerService'

interface SchemeContext { schemeCode: string; themeJobId?: string }
interface ProjectContext { projectId: string; projectNo: string }

function useCustomerServiceContext(source: () => PageContext | null) {
  const { openWith, setPageContext } = useCustomerService()
  const current = computed(source)
  watch(current, setPageContext, { immediate: true })
  onBeforeUnmount(() => setPageContext(null))

  async function consult() {
    const page = current.value
    if (page) await openWith(page.context, page.entryPoint)
  }

  return { consult }
}

export function useSchemeCustomerService(source: () => SchemeContext | null | undefined, entryPoint: EntryPoint = 'scheme_detail') {
  return useCustomerServiceContext(() => {
    const scheme = source()
    if (!scheme) return null
    return {
      context: { kind: 'scheme', schemeCode: scheme.schemeCode, ...(scheme.themeJobId ? { themeJobId: scheme.themeJobId } : {}) },
      entryPoint,
      label: scheme.schemeCode,
    }
  })
}

export function useProjectCustomerService(source: () => ProjectContext | null | undefined, entryPoint: EntryPoint = 'my_project') {
  return useCustomerServiceContext(() => {
    const project = source()
    if (!project) return null
    return {
      context: { kind: 'project', projectId: project.projectId },
      entryPoint,
      label: project.projectNo,
    }
  })
}

/** 编辑器是草稿，历史页有多份设计。只附带本次明确保存或选择的版本。 */
export function useDesignCustomerService(entryPoint: 'design_editor' | 'design_history') {
  const { openWith } = useCustomerService()
  const auth = useAuthStore()
  function consult(record?: DesignReference) {
    return openWith(auth.isLoggedIn && record
      ? { kind: 'design', designId: record.designId, revision: record.revision }
      : undefined, entryPoint)
  }
  return { consult }
}
