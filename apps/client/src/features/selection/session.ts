import { getVisitorId } from '@/lib/visitor-id'
import { formChanges, sameRequirement } from './requirements'
import { emptyRequirement, type SelectionResult, type ParseResponse, type Requirement, type SelectionState } from './types'

// 智选会话（sessionStorage）的唯一读写入口：Match 经 useSelectionSession 保存/恢复，报价页经 handoff.ts 取交接数据。
// 结构变更时只需在此处升级版本号，读写双方自动保持一致。
const selectionSessionKey = 'booth-ai:ai-selection'
const selectionResultKey = selectionSessionKey + ':result'
const selectionSessionVersion = 6

export type PersistedSelection = {
  version: typeof selectionSessionVersion
  requirement: Requirement
  text: string
  state: SelectionState
  submittedText: string | null
  parseResult: ParseResponse | null
  parsedText: string | null
  previousForm: Partial<Requirement>
  liveMatchData: SelectionResult | null
  attemptId: string
  /** attemptId/parseId/matchId 所属的访客；与当前访客不一致（退出、令牌失效后访客 ID 已轮换）时整个会话作废 */
  visitorId: string
  parseId: string | null
  matchId: string | null
  imagesExpiresAt: number
  activeImageByCode: Record<string, number>
  confirmedClarifications?: Record<number, string>
}

export type SelectionSessionInput = Omit<PersistedSelection, 'version'>

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string')
}

function isNullableNumber(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isFinite(value))
}

export function isRequirement(value: unknown): value is Requirement {
  if (!isRecord(value)) return false
  const nullableNumbers = ['lengthMm', 'widthMm', 'maxHeightMm', 'areaM2', 'openingCount']
  const nullableStrings = ['boothSpaceId', 'productSystemId', 'budgetTierId']
  return nullableNumbers.every(field => isNullableNumber(value[field])) &&
    nullableStrings.every(field => value[field] === null || typeof value[field] === 'string') &&
    ['styleIds', 'industryIds', 'zoneIds', 'featureIds', 'keywords', 'requiredZoneIds', 'requiredFeatureIds', 'excludedZoneIds', 'excludedFeatureIds'].every(field => isStringArray(value[field]))
}

function isParseResponse(value: unknown): value is ParseResponse {
  if (!isRecord(value) || !isRequirement(value.requirement)) return false
  const fieldSources = value.fieldSources
  const overrides = value.overrides
  const clarifications = value.clarifications
  const warnings = value.warnings
  return (value.status === 'ready' || value.status === 'needs_clarification') &&
    (value.parser === 'llm' || value.parser === 'rules' || value.parser === 'none') &&
    typeof value.degraded === 'boolean' &&
    isRecord(fieldSources) && Object.values(fieldSources).every(source => isRecord(source) && ['form', 'text', 'derived'].includes(String(source.source)) && (source.evidence === undefined || typeof source.evidence === 'string')) &&
    Array.isArray(overrides) && overrides.every(item => isRecord(item) && typeof item.field === 'string' && typeof item.evidence === 'string') &&
    Array.isArray(clarifications) && clarifications.every(item => isRecord(item) && typeof item.field === 'string' && typeof item.reason === 'string' && typeof item.question === 'string' && isStringArray(item.candidates)) &&
    isStringArray(value.unhandledText) &&
    Array.isArray(warnings) && warnings.every(item => isRecord(item) && typeof item.code === 'string' && typeof item.message === 'string')
}

function isMatchResponse(value: unknown): value is SelectionResult {
  if (!isRecord(value) || !isRequirement(value.requirement) || !Array.isArray(value.items)) return false
  const counts = value.counts
  return (value.status === 'matched' || value.status === 'no_match' || value.status === 'needs_clarification') &&
    (value.mode === 'filtered' || value.mode === 'random') &&
    value.items.every(item => {
      if (!isRecord(item) || typeof item.code !== 'string' || !item.code || (item.matchType === 'random') !== (value.mode === 'random') || !['direct', 'reference', 'random'].includes(String(item.matchType))) return false
      if (!Array.isArray(item.images) || !item.images.length || !item.images.every(image => isRecord(image) && typeof image.assetId === 'string' && typeof image.thumbnailUrl === 'string' && typeof image.previewUrl === 'string' && typeof image.originalUrl === 'string' && typeof image.order === 'number' && typeof image.width === 'number' && typeof image.height === 'number')) return false
      const specifications = item.specifications
      return isRecord(specifications) && ['lengthMm', 'widthMm', 'heightMm', 'areaM2', 'openingCount'].every(field => typeof specifications[field] === 'number') &&
        typeof specifications.productSystemId === 'string' && typeof specifications.productSystemLabel === 'string' &&
        isStringArray(item.reasons) && Array.isArray(item.pendingConfirmations) && item.pendingConfirmations.every((p: unknown) => isRecord(p) && typeof p.message === 'string' && p.type === 'missing_field') && isStringArray(item.preferenceMisses) &&
        Array.isArray(item.differences) && item.differences.every(difference => isRecord(difference) &&
          ['field', 'requested', 'actual', 'reason'].every(field => typeof difference[field] === 'string'))
    }) &&
    isRecord(counts) && ['direct', 'reference', 'random', 'total'].every(field => typeof counts[field] === 'number') &&
    counts.total === value.items.length && (value.status === 'matched') === (value.items.length > 0) &&
    isStringArray(value.reasons)
}

function isSelectionState(value: unknown): value is SelectionState {
  return typeof value === 'string' && ['idle', 'parsing', 'matching', 'needs_clarification', 'results', 'empty', 'error'].includes(value)
}

function readJson(key: string): unknown {
  try { return JSON.parse(sessionStorage.getItem(key) ?? 'null') } catch { return null }
}

// v5 中解析结果可能随草稿一起改动，以独立保存的解析基准为准。
function upgradeSession(value: Record<string, unknown>) {
  const result = value.liveMatchData
  const parsed = value.parseResult
  if (isRecord(parsed) && isRequirement(value.parsedRequirement)) {
    parsed.requirement = value.parsedRequirement
    const form = { ...value.parsedRequirement }
    if (isParseResponse(parsed)) {
      for (const change of [...parsed.overrides].reverse()) {
        if (Object.hasOwn(form, change.field)) Object.assign(form, { [change.field]: change.previousValue })
      }
      if (isRequirement(form)) value.previousForm = formChanges(form, parsed.requirement)
    }
  }
  if (!isRecord(result)) return null
  try {
    const snapshot: unknown = JSON.parse(String(value.snapshot))
    if (!isRecord(snapshot) || !isRequirement(snapshot.requirement) || !isRequirement(result.requirement) ||
        !sameRequirement(snapshot.requirement, result.requirement)) return null
    if (!('matchId' in value)) value.matchId = value.searchId
    return { ...result, matchId: result.matchId ?? result.searchId, visitorId: result.visitorId ?? value.visitorId,
      submittedText: snapshot.text, parseId: value.parseId, version: selectionSessionVersion }
  } catch { return null }
}

function validResult(result: unknown, draft: Record<string, unknown>): result is SelectionResult & { submittedText: string } {
  return isRecord(result) && result.version === selectionSessionVersion &&
    result.visitorId === draft.visitorId && result.attemptId === draft.attemptId && result.parseId === draft.parseId &&
    typeof result.matchId === 'string' && !!result.matchId && result.matchId === draft.matchId &&
    typeof result.submittedText === 'string' && isMatchResponse(result) &&
    ((draft.state === 'results' && result.status === 'matched') || (draft.state === 'empty' && result.status === 'no_match') ||
      (draft.state === 'needs_clarification' && result.status === 'needs_clarification'))
}

export function readSelectionSession(): PersistedSelection | null {
  const value = readJson(selectionSessionKey)
  if (!isRecord(value) || (value.version !== selectionSessionVersion && value.version !== 5) ||
      value.visitorId !== getVisitorId() || !isRequirement(value.requirement) || typeof value.text !== 'string' ||
      typeof value.attemptId !== 'string' || !value.attemptId || !isSelectionState(value.state)) {
    clearSelectionSession()
    return null
  }
  const result = value.version === 5 ? upgradeSession(value) : readJson(selectionResultKey)
  const previousForm = isRecord(value.previousForm) && isRequirement({ ...emptyRequirement(), ...value.previousForm }) ? value.previousForm : {}
  const parsed = value.parseResult
  const parseResult = isParseResponse(parsed) && typeof value.parsedText === 'string' &&
    (!parsed.visitorId || parsed.visitorId === value.visitorId) && (!parsed.attemptId || parsed.attemptId === value.attemptId) &&
    (!parsed.parseId || parsed.parseId === value.parseId) ? parsed : null
  const match = validResult(result, value) && (value.parseId === null || (parseResult && typeof value.parseId === 'string')) ? result : null
  let state = value.state
  if (!match && (state === 'results' || state === 'empty' || (state === 'needs_clarification' && !parseResult))) state = 'idle'
  const active = value.activeImageByCode
  const confirmed = value.confirmedClarifications
  const session: PersistedSelection = {
    version: selectionSessionVersion, state, requirement: value.requirement, text: value.text,
    attemptId: value.attemptId, visitorId: value.visitorId,
    parseResult, parsedText: parseResult ? String(value.parsedText) : null, previousForm,
    parseId: parseResult && typeof value.parseId === 'string' ? value.parseId : null,
    liveMatchData: match, matchId: match?.matchId ?? null, submittedText: match?.submittedText ?? null,
    imagesExpiresAt: match && typeof value.imagesExpiresAt === 'number' && Number.isFinite(value.imagesExpiresAt) ? value.imagesExpiresAt : 0,
    activeImageByCode: isRecord(active) && Object.values(active).every(index => typeof index === 'number' && Number.isInteger(index) && index >= 0) ? active as Record<string, number> : {},
    confirmedClarifications: parseResult && isRecord(confirmed) && Object.values(confirmed).every(item => typeof item === 'string') ? confirmed as Record<number, string> : {},
  }
  if (value.version === 5) writeSelectionSession(session)
  return session
}

// 表单按字段替换，图片刷新才替换结果对象。编辑描述或切换视角只写草稿。
export function writeSelectionSession(value: SelectionSessionInput, previousResult?: SelectionResult | null) {
  const { liveMatchData, submittedText, ...draft } = value
  try {
    sessionStorage.setItem(selectionSessionKey, JSON.stringify({ ...draft, version: selectionSessionVersion }))
    if (liveMatchData === previousResult) return
    if (!liveMatchData) {
      sessionStorage.removeItem(selectionResultKey)
      return
    }
    const { status, mode, requirement, items, counts, reasons } = liveMatchData
    sessionStorage.setItem(selectionResultKey, JSON.stringify({
      version: selectionSessionVersion, visitorId: liveMatchData.visitorId ?? value.visitorId, attemptId: liveMatchData.attemptId ?? value.attemptId,
      parseId: value.parseId, matchId: liveMatchData.matchId ?? value.matchId,
      submittedText, status, mode, requirement, items, counts, reasons,
    }))
  } catch {
    // 超出容量时让旧结果失效，避免带着旧条件进入询价。
    try { sessionStorage.removeItem(selectionResultKey) } catch { return }
  }
}

export function clearSelectionSession() {
  try {
    sessionStorage.removeItem(selectionSessionKey)
    sessionStorage.removeItem(selectionResultKey)
  } catch { return }
}
