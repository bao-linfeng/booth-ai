import { fs62 } from './fs62/index.js';
import type { ProductSystemProvider } from './types.js';

export function createRegistry(providers: readonly ProductSystemProvider[]) {
  const values = new Map<string, ProductSystemProvider>();
  for (const provider of providers) {
    for (const value of new Set([provider.code, ...provider.dictionaryValues])) {
      if (!value.trim() || values.has(value)) throw new Error('Invalid or duplicate product system: ' + value);
      values.set(value, provider);
    }
  }
  return { lookup: (value: string) => values.get(value) };
}
export const registry = createRegistry([fs62]);
export function unsupported(): never {
  const reason = 'DESIGN_PRODUCT_SYSTEM_UNSUPPORTED';
  throw Object.assign(new Error(reason), { statusCode: 409, code: reason, reason });
}
export function resolveDesignSystem(value: string) {
  return registry.lookup(value) ?? unsupported();
}
