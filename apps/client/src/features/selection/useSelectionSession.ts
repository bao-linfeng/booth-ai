import { computed, onBeforeUnmount, watch } from 'vue'
import { clearSelectionSession, readSelectionSession, writeSelectionSession, type PersistedSelection, type SelectionSessionInput } from './session'

export function useSelectionSession(options: {
  snapshot: () => SelectionSessionInput
  restore: (value: PersistedSelection) => void
  clear: () => void
}) {
  const saved = readSelectionSession()
  if (saved) options.restore(saved)

  // 表单、解析基准和匹配结果分别替换，无需深度遍历图片和方案详情。
  const current = computed(options.snapshot)
  let previous = current.value
  function save(value: SelectionSessionInput) {
    if (previous === value) return
    writeSelectionSession(value, previous.liveMatchData)
    previous = value
  }
  watch(current, save)
  onBeforeUnmount(() => save(current.value))

  function reset() {
    options.clear()
    previous = current.value
    clearSelectionSession()
  }
  return { reset }
}
