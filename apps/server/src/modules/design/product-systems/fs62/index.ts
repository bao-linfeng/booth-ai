import type pg from 'pg';
import type { DesignLayout } from '../../layouts/types.js';
import { calculateFs62Bom } from './bom.js';
import { currentRules } from '../../bom-rules/repository.js';
import { fs62Renderer } from './model.js';

export const fs62 = {
  renderer: fs62Renderer,

  async loadCalculator(db: pg.Pool | pg.PoolClient) {
    const rules = await currentRules(db);
    return { version: rules.version, calculate: (layout: DesignLayout) => calculateFs62Bom(layout, rules) };
  },
};
