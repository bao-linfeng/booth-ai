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

export interface DesignBomRuleSettings {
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
  settings: DesignBomRuleSettings;
  version: number;
}

const path = '/v1/admin/design/bom/rules';

export function getDesignBomRulesApi() {
  return requestClient.get<DesignBomRuleVersion>(path);
}

export function updateDesignBomRulesApi(
  expectedVersion: number,
  settings: DesignBomRuleSettings,
) {
  return requestClient.put<DesignBomRuleVersion>(path, {
    expectedVersion,
    settings,
  });
}
