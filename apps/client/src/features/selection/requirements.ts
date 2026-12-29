import { emptyRequirement, type Requirement } from './types'

const squareMillimetres = 1_000_000
export function areaFromDimensions(lengthMm: number, widthMm: number) {
  return lengthMm * widthMm / squareMillimetres
}

export function isValidArea(area: number) {
  return area > 0 && area <= 1_000_000 && Math.round(area * squareMillimetres) / squareMillimetres === area
}

export function hasConflict(r: Requirement) {
  return r.requiredZoneIds.some(id => r.excludedZoneIds.includes(id)) ||
    r.requiredFeatureIds.some(id => r.excludedFeatureIds.includes(id))
}

export function isRequirementEmpty(r: Requirement) {
  return Object.values(r).every(value => value === null || (Array.isArray(value) && !value.length))
}

const fields = Object.keys(emptyRequirement()) as (keyof Requirement)[]
export function sameValue(a: unknown, b: unknown) {
  return a === b || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => item === b[index]))
}

export function sameRequirement(a: Requirement, b: Requirement) {
  return fields.every(key => sameValue(a[key], b[key]))
}

// 只保留解析改写前的字段。重新解析时，已手改的字段优先，尺寸组一起保留，避免混用两组长宽。
export function formChanges(form: Requirement, parsed: Requirement): Partial<Requirement> {
  return Object.fromEntries(fields.filter(key => !sameValue(form[key], parsed[key])).map(key => [key, form[key]]))
}

const dimensions: (keyof Requirement)[] = ['boothSpaceId', 'lengthMm', 'widthMm', 'areaM2']
export function formForParse(draft: Requirement, parsed: Requirement | null, previous: Partial<Requirement>): Requirement {
  if (!parsed) return draft
  const sizeEdited = dimensions.some(key => !sameValue(draft[key], parsed[key]))
  const restore = fields.filter(key => Object.hasOwn(previous, key) && sameValue(draft[key], parsed[key]) &&
    !(sizeEdited && dimensions.includes(key)))
  return { ...draft, ...Object.fromEntries(restore.map(key => [key, previous[key]])) }
}
