import { computed, onUnmounted, ref } from 'vue'
import { randomUuid } from '@/lib/random-uuid'
import { getVisitorId } from '@/lib/visitor-id'
import { matchSchemes, parseRequirement } from '@/services/api/match/requirements'
import { emptyRequirement, type SelectionResult, type ParseResponse, type Requirement, type SelectionState } from './types'
import { formChanges, formForParse, hasConflict, isRequirementEmpty, sameRequirement, sameValue } from './requirements'
import type { PersistedSelection, SelectionSessionInput } from './session'
import { useSchemeImages } from './useSchemeImages'

const clarifiableFields: (keyof Requirement)[] = ['boothSpaceId', 'maxHeightMm', 'openingCount', 'productSystemId', 'styleIds', 'industryIds', 'zoneIds', 'featureIds', 'budgetTierId']

/** 澄清项对应可直接修改的需求字段；尺寸类澄清同时给出长宽（面积澄清再加面积），无对应字段时只能改写描述重新解析 */
export function clarificationFields(field: string): (keyof Requirement)[] {
  if (field === 'lengthMm' || field === 'widthMm' || field === 'areaM2') return ['lengthMm', 'widthMm', ...(field === 'areaM2' ? ['areaM2' as const] : [])]
  return clarifiableFields.includes(field as keyof Requirement) ? [field as keyof Requirement] : []
}

export function isDimensionClarification(field: string) {
  return field === 'lengthMm' || field === 'widthMm'
}

// 解析/匹配请求不会跨页面存活：恢复时把进行中的状态退回 idle，并提示用户重新提交
function restoredState(value: SelectionState): SelectionState {
  return value === 'parsing' || value === 'matching' ? 'idle' : value
}

/**
 * 智选的解析与匹配流程：持有需求、解析结果、匹配结果与请求序号（晚到的旧请求结果一律丢弃）。
 * 调用方负责前置校验（目录就绪、表单合法）；这里只处理真实接口链路。
 */
export function useSelectionFlow() {
  const requirement = ref(emptyRequirement())
  const text = ref('')
  const state = ref<SelectionState>('idle')
  const submittedText = ref<string | null>(null)
  const parseResult = ref<ParseResponse | null>(null)
  const parsedText = ref<string | null>(null)
  const parsedRequirement = computed(() => parseResult.value?.requirement ?? null)
  const previousForm = ref<Partial<Requirement>>({})
  const parseForm = computed(() => formForParse(requirement.value, parsedRequirement.value, previousForm.value))
  const matchData = ref<SelectionResult | null>(null)
  const attemptId = ref<string>(randomUuid())
  const parseId = ref<string>()
  const matchId = ref<string>()
  // attemptId/parseId/matchId 所属访客：访客 ID 轮换（退出、令牌失效、其他标签页换号）后不能再沿用这些 ID
  const ownerVisitorId = ref(getVisitorId())
  const confirmedClarifications = ref<Record<number, string>>({})
  const interruptedRequest = ref(false)
  const images = useSchemeImages(matchData)
  let requestSequence = 0

  const busy = computed(() => state.value === 'parsing' || state.value === 'matching')
  const stale = computed(() => !!matchData.value && (submittedText.value !== text.value || !sameRequirement(matchData.value.requirement, requirement.value)))
  const items = computed(() => matchData.value?.items ?? [])
  const clarifications = computed(() => parseResult.value?.clarifications ?? [])
  const textChangedSinceParse = computed(() => parsedText.value !== null && parsedText.value !== text.value)

  function clarificationValue(field: string) {
    return JSON.stringify(clarificationFields(field).map(key => requirement.value[key]))
  }

  const hasConditions = computed(() => !isRequirementEmpty(requirement.value))
  const unrecognized = computed(() => clarifications.value.some(item => item.field === 'text'))
  // 未识别文字始终保留供人工交接，只有明确点击继续才允许忽略。
  const unresolvedClarifications = computed(() => clarifications.value.filter((item, index) => {
    const parsed = parsedRequirement.value
    if (!parsed || item.field === 'text') return true
    if (item.field === 'areaM2' && !requirement.value.areaM2) return true
    if (confirmedClarifications.value[index] === clarificationValue(item.field)) return false
    const field = item.field as keyof Requirement
    if (!(field in requirement.value)) return true
    if (isDimensionClarification(item.field)) {
      return !requirement.value.lengthMm || !requirement.value.widthMm ||
        (requirement.value.lengthMm === parsed.lengthMm && requirement.value.widthMm === parsed.widthMm)
    }
    return sameValue(requirement.value[field], parsed[field])
  }))
  const readyToConfirm = computed(() => !!parsedRequirement.value && hasConditions.value && !textChangedSinceParse.value &&
    !hasConflict(requirement.value) && unresolvedClarifications.value.every(item => item.field === 'text'))

  function confirmClarification(index: number) {
    const item = clarifications.value[index]
    if (!item || !clarificationFields(item.field).length) return
    if (item.field === 'areaM2' && !requirement.value.areaM2) return
    if (isDimensionClarification(item.field) && (!requirement.value.lengthMm || !requirement.value.widthMm)) return
    confirmedClarifications.value[index] = clarificationValue(item.field)
  }

  // 描述被清空后旧解读作废：后续按表单匹配，检索不再关联旧解析记录
  function dropParse() {
    parsedText.value = null
    previousForm.value = {}
    parseResult.value = null
    parseId.value = undefined
    confirmedClarifications.value = {}
  }

  function clearText() {
    if (hasConflict(requirement.value)) requirement.value = parseForm.value
    text.value = ''
    dropParse()
    if (state.value === 'needs_clarification') state.value = 'idle'
  }

  function ensureOwnAttempt() {
    const visitorId = getVisitorId()
    if (ownerVisitorId.value === visitorId) return
    attemptId.value = randomUuid()
    if (parseResult.value) {
      const { attemptId, parseId, visitorId, ...interpretation } = parseResult.value
      parseResult.value = interpretation
    }
    parseId.value = undefined
    matchId.value = undefined
    ownerVisitorId.value = visitorId
  }

  function clear() {
    requestSequence++
    attemptId.value = randomUuid()
    ownerVisitorId.value = getVisitorId()
    requirement.value = emptyRequirement()
    text.value = ''
    dropParse()
    dropMatch()
    interruptedRequest.value = false
    state.value = 'idle'
  }

  function dropMatch() {
    matchId.value = undefined
    matchData.value = null
    submittedText.value = null
    images.clear()
  }

  function currentRequest(sequence: number) {
    if (sequence !== requestSequence) return false
    if (ownerVisitorId.value === getVisitorId()) return true
    clear()
    return false
  }

  async function parse(sequence: number) {
    confirmedClarifications.value = {}
    ensureOwnAttempt()
    dropMatch()
    state.value = 'parsing'
    try {
      const form = parseForm.value
      const data = await parseRequirement({ attemptId: attemptId.value, text: text.value, form })
      if (!currentRequest(sequence)) return false
      requirement.value = data.requirement
      parsedText.value = text.value
      previousForm.value = formChanges(form, data.requirement)
      parseResult.value = data
      attemptId.value = data.attemptId ?? attemptId.value
      parseId.value = data.parseId
      if (data.status === 'needs_clarification' || hasConflict(data.requirement) || !hasConditions.value) {
        state.value = 'needs_clarification'
        return false
      }
      return true
    } catch (error) {
      if (!currentRequest(sequence)) return false
      console.error('Parse failed', error)
      state.value = 'error'
      return false
    }
  }

  async function match(mode: 'random' | 'filtered', textProvided: boolean, sequence: number) {
    interruptedRequest.value = false
    ensureOwnAttempt()
    dropMatch()
    state.value = 'matching'
    try {
      const data = await matchSchemes({
        attemptId: attemptId.value, ...(parseId.value ? { parseId: parseId.value } : {}), mode, requirement: requirement.value,
        inputContext: { textProvided, text: text.value, degradedParse: parseResult.value?.degraded ?? false },
      })
      if (!currentRequest(sequence)) return
      matchData.value = data
      images.markFresh()
      attemptId.value = data.attemptId ?? attemptId.value
      matchId.value = data.matchId
      state.value = data.status === 'matched' ? 'results' : data.status === 'no_match' ? 'empty' : 'needs_clarification'
      submittedText.value = text.value
    } catch (error) {
      if (!currentRequest(sequence)) return
      console.error('Match failed', error)
      state.value = 'error'
    }
  }

  /** 提交当前需求：描述有改动或尚未解析时先解析，存在未解决的澄清则停在澄清；什么都没填时走灵感推荐 */
  async function submit() {
    const sequence = ++requestSequence
    interruptedRequest.value = false
    const textProvided = !!text.value.trim()
    // 描述被键盘删空或只剩空白：与“清空”按钮一致，不发送空文本解析，直接按表单匹配
    if (!textProvided && parsedText.value !== null) clearText()
    if (textProvided && (!parsedRequirement.value || textChangedSinceParse.value) && !await parse(sequence)) return
    if (textProvided && (!hasConditions.value || hasConflict(requirement.value) || unresolvedClarifications.value.length)) {
      state.value = 'needs_clarification'
      return
    }
    await match(isRequirementEmpty(requirement.value) && !textProvided ? 'random' : 'filtered', textProvided, sequence)
  }

  async function reparse() {
    interruptedRequest.value = false
    const sequence = ++requestSequence
    if (await parse(sequence)) await match('filtered', true, sequence)
  }

  function confirm() {
    if (!readyToConfirm.value) return
    return match('filtered', !!text.value.trim(), ++requestSequence)
  }

  function toSession(): SelectionSessionInput {
    return {
      requirement: requirement.value,
      text: text.value,
      state: state.value,
      submittedText: submittedText.value,
      parseResult: parseResult.value,
      parsedText: parsedText.value,
      previousForm: previousForm.value,
      liveMatchData: matchData.value,
      attemptId: attemptId.value,
      visitorId: ownerVisitorId.value,
      parseId: parseId.value ?? null,
      matchId: matchId.value ?? null,
      imagesExpiresAt: images.imagesExpiresAt.value,
      activeImageByCode: { ...images.activeImageByCode.value },
      confirmedClarifications: { ...confirmedClarifications.value },
    }
  }

  function restore(value: PersistedSelection) {
    confirmedClarifications.value = value.confirmedClarifications ?? {}
    interruptedRequest.value = value.state === 'parsing' || value.state === 'matching'
    requirement.value = value.requirement
    text.value = value.text
    state.value = restoredState(value.state)
    submittedText.value = value.submittedText
    parseResult.value = value.parseResult
    parsedText.value = value.parsedText
    previousForm.value = value.previousForm
    matchData.value = value.liveMatchData
    attemptId.value = value.attemptId
    ownerVisitorId.value = value.visitorId
    parseId.value = value.parseId ?? undefined
    matchId.value = value.matchId ?? undefined
    images.restore(value.imagesExpiresAt, value.activeImageByCode)
    void images.refreshExpired()
  }

  onUnmounted(() => { requestSequence++ })

  return {
    requirement, text, state, hasConditions, unrecognized, parseForm, parseResult, parsedRequirement, matchData, matchId, interruptedRequest,
    activeImageByCode: images.activeImageByCode,
    busy, stale, items, clarifications, textChangedSinceParse, unresolvedClarifications, readyToConfirm,
    confirmClarification, clearText, clear, submit, reparse, confirm, toSession, restore,
  }
}
