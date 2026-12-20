export type BomRow = { group: string; name: string; sku: string; spec: string; qty: number; unit: string; location: string };

export interface DesignBom {
  ruleVersion: number;
  rows: BomRow[];
  notes: string[];
  frames: number;
  columns: number;
  fixtures: number;
  doors: number;
  walls: number;
  arches: number;
  area: number;
  heightMm: number;
}
