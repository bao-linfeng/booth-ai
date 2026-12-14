import { requestClient } from '#/api/request';

export type Fs62RuleScope =
  | 'arch'
  | 'column'
  | 'door'
  | 'fixture'
  | 'plan'
  | 'wall';

export type Fs62SupplementalRule = (
  | {
      kind: 'material';
      quantity: number;
      sku: string;
      spec: string;
      unit: string;
    }
  | { kind: 'review' }
) & { name: string; per: Fs62RuleScope };

export interface Fs62BomRuleSettings {
  archInsideGraphicMm: number;
  archOutsideGraphicMm: number;
  columnCapExposureMm: number;
  cornerGraphicExtensionMm: number;
  deckMm: number;
  longEdgeThresholdMm: number;
  rules: Fs62SupplementalRule[];
}

export interface Fs62BomRuleVersion {
  createdAt: string;
  settings: Fs62BomRuleSettings;
  version: number;
}

const path = '/v1/admin/booth-designs/bom/rules';

export function getFs62BomRulesApi() {
  return requestClient.get<Fs62BomRuleVersion>(path);
}

export function updateFs62BomRulesApi(
  expectedVersion: number,
  settings: Fs62BomRuleSettings,
) {
  return requestClient.put<Fs62BomRuleVersion>(path, {
    expectedVersion,
    settings,
  });
}
