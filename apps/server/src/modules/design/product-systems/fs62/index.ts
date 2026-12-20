import type pg from 'pg';
import type { DesignLayout } from '../../layouts/types.js';
import { calculateFs62Bom } from './bom.js';
import { getFs62BomRules, updateFs62BomRules } from './bom-rules.js';
import { fs62Renderer } from './model.js';

export const fs62 = {
  renderer: fs62Renderer,
  getRules: getFs62BomRules,
  updateRules: updateFs62BomRules,
  async loadCalculator(db: pg.Pool | pg.PoolClient) {
    const rules = await getFs62BomRules(db);
    return { version: rules.version, calculate: (layout: DesignLayout) => calculateFs62Bom(layout, rules) };
  },
};
