import { Ajv } from 'ajv';
import type { DesignLayout } from '../../layouts/types.js';
import type { BomRuleProvider, RuleIssue } from '../types.js';
import { calculateFs62Bom } from './bom.js';
import { defaultFs62BomRules, fs62Errors, fs62SettingsSchema, type Fs62BomRuleSettings } from './bom-rules.js';
import { fs62ArchFrameSku, fs62Dimensions } from './dimensions.js';
import { layout } from './layout.js';
import { ajvErrorsToIssues, invalidSettings, migrateSettings, schemaVersion } from './migration.js';
import { getStandardCases } from './standard-cases.js';

// Stored renderer layouts also carry job metadata outside the geometry.
const validLayout = new Ajv({ allErrors: true }).compile<DesignLayout>({ ...layout, additionalProperties: true });

function referencedSkus(settings: Fs62BomRuleSettings) {
  const values = [
    settings.columnSku,
    settings.capSku,
    settings.graphicSku,
    settings.carpetSku,
    ...settings.frames.map(f => f.sku),
    ...settings.doors.map(d => d.sku),
    ...Object.values(settings.connections)
      .flat()
      .map(p => p.sku),
    ...settings.rules.flatMap(r => (r.kind === 'material' ? [r.sku] : [])),
    ...fs62Dimensions.archSpans.map(fs62ArchFrameSku),
  ];
  return [...new Set(values.map(value => value.trim()).filter(Boolean))].sort();
}

export const fs62BomRules: BomRuleProvider = {
  schemaVersion,
  settingsSchema: fs62SettingsSchema,
  getDefaultSettings: () => structuredClone(defaultFs62BomRules.settings),
  getStandardCases,
  parseSettings(raw, version) {
    const settings = migrateSettings(raw, version);
    return {
      validate() {
        const warnings: RuleIssue[] = [];
        for (const group of ['frames', 'doors'] as const) {
          for (const [index, item] of settings[group].entries()) {
            if (!item.enabled)
              warnings.push({
                code: group === 'frames' ? 'FS62_FRAME_DISABLED' : 'FS62_DOOR_DISABLED',
                severity: 'warning',
                message: '存在停用的标准框或门规格，请确认适用范围',
                path: group + '[' + index + '].enabled',
                sku: item.sku,
              });
          }
        }
        return { errors: fs62Errors(settings), warnings };
      },
      calculate(input) {
        if (!validLayout(input.layout)) invalidSettings('Invalid FS62 layout', ajvErrorsToIssues(validLayout.errors));
        const errors = fs62Errors(settings);
        if (errors.length) invalidSettings('Invalid FS62 rules', errors);
        const issues: RuleIssue[] = [];
        const result = calculateFs62Bom(input.layout, { version: input.version, settings }, issues);
        return { ...result, issues, engineVersion: 'fs62-1', metrics: { heightMm: result.heightMm } };
      },
      serialize: () => structuredClone(settings),
      extractReferencedSkus: () => referencedSkus(settings),
    };
  },
};
