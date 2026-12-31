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

function materialReferences(settings: Fs62BomRuleSettings) {
  return [
    { sku: settings.columnSku, unit: '根', path: 'columnSku' },
    { sku: settings.capSku, unit: '个', path: 'capSku' },
    { sku: settings.graphicSku, unit: '面', path: 'graphicSku' },
    { sku: settings.carpetSku, unit: 'm²', path: 'carpetSku' },
    ...settings.frames.map(({ sku }, i) => ({ sku, unit: '片', path: `frames[${i}].sku` })),
    ...settings.doors.map(({ sku }, i) => ({ sku, unit: '樘', path: `doors[${i}].sku` })),
    ...Object.entries(settings.connections).flatMap(([key, parts]) =>
      parts.map(({ sku, unit }, i) => ({ sku, unit, path: `connections.${key}[${i}].sku` })),
    ),
    ...settings.rules.flatMap((rule, i) => (rule.kind === 'material' ? [{ sku: rule.sku, unit: rule.unit, path: `rules[${i}].sku` }] : [])),
    ...fs62Dimensions.archSpans.map(span => ({ sku: fs62ArchFrameSku(span), unit: '片', path: `archSpans.${span}` })),
  ]
    .map(ref => ({ ...ref, sku: ref.sku.trim(), unit: ref.unit.trim() }))
    .filter(ref => ref.sku);
}

export const fs62BomRules: BomRuleProvider = {
  engineVersion: 'fs62-2',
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
        return {
          ...result,
          issues,
          engineVersion: fs62BomRules.engineVersion,
          metrics: { heightMm: result.heightMm, deckMm: settings.deckMm },
        };
      },
      serialize: () => structuredClone(settings),
      materialReferences: () => materialReferences(settings),
      extractReferencedSkus: () => [...new Set(materialReferences(settings).map(r => r.sku))].sort(),
    };
  },
};
