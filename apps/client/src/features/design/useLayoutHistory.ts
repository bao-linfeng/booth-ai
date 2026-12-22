import { computed, ref, watch } from 'vue'
import type { DesignDraft } from '@/services/api/design/records'

// Only committed layout data belongs to history. Artwork and the current view
// remain independent when the editor switches tabs.
export function useLayoutHistory(source: () => DesignDraft | null) {
  const past = ref<string[]>([])
  const future = ref<string[]>([])
  let current = ''
  function serialize() {
    const draft = source()
    return draft ? JSON.stringify([draft.config, draft.entities]) : ''
  }
  function reset() {
    past.value = []
    future.value = []
    current = serialize()
  }
  watch(serialize, next => {
    if (next === current) return
    if (!next || !current) return reset()
    past.value.push(current)
    if (past.value.length > 60) past.value.shift()
    current = next
    future.value = []
  }, { immediate: true })
  function restore(from: string[], to: string[]) {
    const draft = source()
    if (!draft || !from.length) return
    to.push(current)
    current = from.pop()!
    const [config, entities] = JSON.parse(current)
    Object.assign(draft.config, config)
    draft.entities = entities
  }
  return {
    reset, canUndo: computed(() => past.value.length > 0), canRedo: computed(() => future.value.length > 0),
    undo: () => restore(past.value, future.value), redo: () => restore(future.value, past.value),
  }
}
