import type {
  DesignBomRuleSettings,
  DesignRuleScope,
} from '#/api/core/design/bom-rules';

export const parameters = [
  { key: 'deckMm', label: '地面厚度', min: 0, max: 100, precision: 0 },
  {
    key: 'longEdgeThresholdMm',
    label: '追加中间螺栓的短边阈值',
    min: 992,
    max: 6000,
    precision: 0,
  },
  {
    key: 'columnCapExposureMm',
    label: '每端立柱封盖外露',
    min: 0,
    max: 62,
    precision: 0,
  },
  {
    key: 'cornerGraphicExtensionMm',
    label: '带柱转角画面每端外延',
    min: 0,
    max: 62,
    precision: 0,
  },
  {
    key: 'archOutsideGraphicMm',
    label: '弧形框外侧画面展开长',
    min: 1,
    max: 2000,
    precision: 1,
  },
  {
    key: 'archInsideGraphicMm',
    label: '弧形框内侧画面展开长',
    min: 1,
    max: 2000,
    precision: 1,
  },
] as const satisfies readonly {
  key: keyof Omit<DesignBomRuleSettings, 'rules'>;
  label: string;
  max: number;
  min: number;
  precision: number;
}[];

export const scopeLabels: Record<DesignRuleScope, string> = {
  plan: '整套设计',
  wall: '标准墙体',
  arch: '标准拱带',
  column: '立柱',
  door: '成品门',
  fixture: '展具',
};
