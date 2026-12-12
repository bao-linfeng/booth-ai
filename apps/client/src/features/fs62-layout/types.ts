export type LayoutEntityKind = 'wall' | 'column' | 'fixture' | 'door'

export interface LayoutEntity {
  id: string
  name: string
  kind: LayoutEntityKind
  x: number
  y: number
  width: number
  depth: number
  color?: string
  sku?: string
  movable?: boolean
}

export interface GeneratedLayoutDraft {
  width: number
  depth: number
  height: number
  entrance: 'bottom' | 'top' | 'left' | 'right' | 'unknown'
  summary: string
  checks: string[]
  entities: LayoutEntity[]
}
