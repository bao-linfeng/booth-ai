import type { DesignBomDetail } from './bom';
import type { Layout } from './records';

import { requestClient } from '#/api/request';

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

export interface DesignBomRuleVersion {
  createdAt: string;
  createdBy: null | string;
  description: string;
  version: number;
  settings: DesignBomRuleSettings;
}
export interface RuleDraft {
  baseVersion: number;
  revision: number;
  description: string;
  settings: DesignBomRuleSettings;
}
export interface RuleLock {
  expectedVersion: number;
  expectedRevision: number;
}
export interface Simulation {
  layout: Layout;
  current: DesignBomDetail['bom'];
  draft: DesignBomDetail['bom'];
}
export type SimulationSource = 'bom' | 'case' | 'design';
const path = '/v1/admin/design/bom/rules';
const params = { productSystem: 'fs62_fabric' };
const options = { params };
export const ruleApi = {
  current: () => requestClient.get<DesignBomRuleVersion>(path, options),
  draft: () => requestClient.get<null | RuleDraft>(`${path}/draft`, options),
  versions: () =>
    requestClient.get<DesignBomRuleVersion[]>(`${path}/versions`, options),
  version: (version: number) =>
    requestClient.get<DesignBomRuleVersion>(
      `${path}/versions/${version}`,
      options,
    ),
  restore: (version: number, lock: RuleLock) =>
    requestClient.post<RuleDraft>(
      `${path}/versions/${version}/restore`,
      lock,
      options,
    ),
  save: (body: Pick<RuleDraft, 'description' | 'settings'> & RuleLock) =>
    requestClient.put<RuleDraft>(`${path}/draft`, body, options),
  discard: (lock: RuleLock) =>
    requestClient.delete<boolean>(`${path}/draft`, {
      params: { ...params, ...lock },
    }),
  validate: (lock: RuleLock) =>
    requestClient.post<{ errors: string[]; warnings: string[] }>(
      `${path}/validate`,
      lock,
      options,
    ),
  publish: (lock: RuleLock) =>
    requestClient.post<DesignBomRuleVersion>(
      `${path}/publish`,
      { ...lock, confirmed: true },
      options,
    ),
  simulate: (lock: RuleLock, source: SimulationSource, id: string) =>
    requestClient.post<Simulation>(
      `${path}/simulate`,
      { ...lock, source, id },
      options,
    ),
};
