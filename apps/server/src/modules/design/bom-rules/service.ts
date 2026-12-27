import type pg from 'pg';
import { readMappings } from '../../design-materials/mappings.js';
import type { LayoutSnapshot, ProductSystemContext, ParsedBomRules, RuleIssue } from '../product-systems/types.js';
import { unsupported } from '../product-systems/registry.js';
import * as repo from './repository.js';
import { bind, review, simulate, simulationLayout, validateCases } from './simulation.js';

function ensureValid(errors: RuleIssue[]) {
  if (errors.length)
    throw Object.assign(new Error('Invalid BOM rules'), { statusCode: 400, reason: 'DESIGN_BOM_RULES_INVALID', details: { errors } });
}
function capability(system: ProductSystemContext) {
  return system.provider.bomRules ?? unsupported();
}
function parse(system: ProductSystemContext, row: repo.Snapshot) {
  return capability(system).parseSettings(row.settings, row.schemaVersion);
}
function view(system: ProductSystemContext, row: repo.Version) {
  return { ...row, settings: parse(system, row).serialize(), schemaVersion: capability(system).schemaVersion };
}
function draftView(system: ProductSystemContext, row: repo.Draft) {
  const rules = parse(system, row);
  return { ...row, settings: rules.serialize(), schemaVersion: capability(system).schemaVersion, validation: rules.validate() };
}
function write(system: ProductSystemContext, rules: ParsedBomRules, description: string) {
  return { settings: rules.serialize(), schemaVersion: capability(system).schemaVersion, skus: rules.extractReferencedSkus(), description };
}
export async function loadPublished(db: repo.Db, system: ProductSystemContext, version?: number) {
  capability(system);
  return view(system, await repo.currentRules(db, system.id, version));
}
export async function loadCalculator(db: repo.Db, system: ProductSystemContext) {
  capability(system);
  const row = await repo.currentRules(db, system.id);
  const rules = parse(system, row);
  ensureValid(rules.validate().errors);
  const calculator = bind(system, row.version, rules);
  return {
    version: row.version,
    preview(layout: LayoutSnapshot) {
      return calculator.calculate(layout);
    },
    calculate(layout: LayoutSnapshot) {
      const result = calculator.calculate(layout);
      ensureValid(result.issues.filter(i => i.severity === 'error'));
      return result;
    },
  };
}

async function materialWarnings(client: pg.PoolClient, id: string, rules: ParsedBomRules) {
  const skus = [...rules.extractReferencedSkus()];
  if (!skus.length) return [];
  const mappings = await readMappings(client, id, skus, true);
  const bySku = new Map(mappings.map(item => [item.sku, item]));
  const references = rules.materialReferences?.() ?? skus.map(sku => ({ sku, unit: '', path: '' }));
  const issues: RuleIssue[] = [];
  for (const { sku, unit, path } of references) {
    const entry = bySku.get(sku);
    const issue = { sku, path, severity: 'warning' } as const;
    if (!entry) issues.push({ ...issue, code: 'MATERIAL_MISSING', message: '当前产品体系缺少物料档案' });
    else if (entry.enabled === false) issues.push({ ...issue, code: 'MATERIAL_DISABLED', message: '物料档案已停用' });
    else if (unit && unit !== entry.sourceUnit)
      issues.push({
        ...issue,
        code: 'MATERIAL_UNIT_MISMATCH',
        message: `规则单位为 ${unit}，档案来源单位为 ${entry.sourceUnit || '未设置'}`,
      });
  }
  return issues;
}

export function ruleService(pool: pg.Pool, system: ProductSystemContext) {
  const provider = capability(system);
  const cases = provider.getStandardCases();
  const { id } = system;
  async function inspect(client: pg.PoolClient, current: repo.Version, snapshot: repo.Draft | null, checkMaterials = true) {
    const saved = snapshot ?? repo.missing();
    const rules = parse(system, saved);
    const active = bind(system, current.version, parse(system, current));
    return {
      active,
      rules,
      saved,
      validation: review(system, active, rules, saved.revision, cases, checkMaterials ? await materialWarnings(client, id, rules) : []),
    };
  }
  return {
    current: (version?: number) => loadPublished(pool, system, version),
    async history() {
      return (await repo.versions(pool, id)).map(row => view(system, row));
    },
    async draft() {
      const row = await repo.draft(pool, id);
      return row ? draftView(system, row) : null;
    },
    initialize: (admin: string) =>
      repo.locked(pool, id, async client => {
        const current = (await repo.versions(client, id, undefined, true))[0];
        if (current) return view(system, current);
        const rules = provider.parseSettings(provider.getDefaultSettings(), provider.schemaVersion);
        ensureValid(validateCases(cases, bind(system, 1, rules), rules.validate()).errors);
        return view(system, await repo.insertVersion(client, id, 1, write(system, rules, '初始化'), admin, null));
      }),
    save: (expected: repo.Expected, admin: string, input: { settings: unknown; description: string } | number) =>
      repo.withRules(pool, id, expected, async (client, _, current) => {
        const source =
          typeof input === 'number' ? await repo.currentRules(client, id, input) : { ...input, schemaVersion: provider.schemaVersion };
        const data = write(system, parse(system, source), typeof input === 'number' ? '恢复自 v' + input : source.description);
        return draftView(system, await repo.writeDraft(client, id, current.version, admin, data));
      }),
    discard: (expected: repo.Expected) => repo.withRules(pool, id, expected, repo.discard),
    validate: (expected: repo.Expected) =>
      repo.withRules(pool, id, expected, async (client, _id, current, snapshot) => (await inspect(client, current, snapshot)).validation),
    simulate: (input: repo.Expected & { source: 'case' | 'design' | 'bom'; id: string }) =>
      repo.withRules(pool, id, input, async (client, _, current, snapshot) => {
        const { active, rules, validation } = await inspect(client, current, snapshot, false);
        ensureValid(validation.errors);
        const layout = await simulationLayout(client, id, cases, input.source, input.id);
        return simulate(layout, active, bind(system, current.version + 1, rules));
      }),
    publish: (input: repo.Expected & { reviewToken: string }, admin: string) =>
      repo.withRules(pool, id, input, async (client, _, current, snapshot) => {
        const { rules, validation, saved } = await inspect(client, current, snapshot);
        ensureValid(validation.errors);
        if (validation.reviewToken !== input.reviewToken)
          throw Object.assign(new Error('Review changed'), { statusCode: 409, reason: 'REVISION_CONFLICT' });
        const row = await repo.insertVersion(client, id, current.version + 1, write(system, rules, saved.description), admin, {
          revision: saved.revision,
          ...validation,
        });
        await repo.discard(client, id);
        return view(system, row);
      }),
  };
}
