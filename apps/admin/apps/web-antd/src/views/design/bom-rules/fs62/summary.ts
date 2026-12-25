import type { DesignBomRuleSettings } from './types';

function isSettings(value: unknown): value is DesignBomRuleSettings {
  return (
    !!value &&
    typeof value === 'object' &&
    'frames' in value &&
    Array.isArray(value.frames) &&
    'doors' in value &&
    Array.isArray(value.doors) &&
    'rules' in value &&
    Array.isArray(value.rules) &&
    'splitting' in value &&
    !!value.splitting &&
    typeof value.splitting === 'object' &&
    'horizontal' in value.splitting &&
    Array.isArray(value.splitting.horizontal) &&
    'connections' in value &&
    !!value.connections
  );
}
export function summaries(
  settings: unknown,
): Record<string, string> | undefined {
  if (!isSettings(settings)) return undefined;
  return {
    supplement: `${settings.rules.length} 条规则，其中待核提示 ${settings.rules.filter((r) => r.kind === 'review').length} 条`,
    product: `模数 496 mm，孔距 62 mm，已启用 ${settings.frames.filter((item) => item.enabled).length} 种标准框`,
    frames: `墙体横向优先级 ${settings.splitting.horizontal.join(' → ')} mm`,
    connections: `${Object.keys(settings.connections).length} 类连接，${settings.middleBolt ? `超过 ${settings.longEdgeThresholdMm} mm 追加中间螺栓` : '两端固定'}`,
    columns: `立柱 ${settings.columnSku}，每根 ${settings.topCaps + settings.bottomCaps} 个封盖，已启用 ${settings.doors.filter((item) => item.enabled).length} 种成品门`,
    graphics: `${settings.graphicSku}，转角每端外延 ${settings.cornerGraphicExtensionMm} mm`,
    floor: `地面厚度 ${settings.deckMm} mm，地毯损耗率 ${settings.wastePercent}%`,
  };
}
