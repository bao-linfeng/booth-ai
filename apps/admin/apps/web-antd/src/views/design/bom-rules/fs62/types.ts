export type DesignRuleScope =
  | 'arch'
  | 'column'
  | 'door'
  | 'fixture'
  | 'plan'
  | 'wall';

export type DesignSupplementalRule = (
  | {
      kind: 'material';
      quantity: number;
      sku: string;
      spec: string;
      unit: string;
    }
  | { kind: 'review' }
) & { name: string; per: DesignRuleScope };

export interface DesignBomSpecification {
  enabled: boolean;
  height: number;
  name: string;
  sku: string;
}

export interface DesignBomAccessory {
  name: string;
  quantity: number;
  sku: string;
  spec: string;
  unit: string;
}

export interface DesignBomRuleSettings {
  areaDecimals: number;
  bottomCaps: number;
  capSku: string;
  carpetSku: string;
  columnSku: string;
  connections: Record<
    'arch' | 'bolt' | 'column' | 'corner' | 'raised' | 'seam' | 'side',
    DesignBomAccessory[]
  >;
  doors: DesignBomSpecification[];
  fixtureUnits: Record<'counter' | 'display' | 'meeting' | 'other', string>;
  frames: Array<DesignBomSpecification & { width: number }>;
  graphicSku: string;
  hemMm: number;
  middleBolt: boolean;
  splitting: Record<
    'arch' | 'end' | 'horizontal' | 'narrow' | 'wide',
    number[]
  >;
  topCaps: number;
  trimMm: number;
  wastePercent: number;
  archInsideGraphicMm: number;
  archOutsideGraphicMm: number;
  columnCapExposureMm: number;
  cornerGraphicExtensionMm: number;
  deckMm: number;
  longEdgeThresholdMm: number;
  rules: DesignSupplementalRule[];
}
