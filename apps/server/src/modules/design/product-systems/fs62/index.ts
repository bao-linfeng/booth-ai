import { fs62Renderer } from './model.js';
import { fs62BomRules } from './bom-provider.js';
import { validateFs62Layout } from './layout.js';

export const fs62 = {
  code: 'fs62_fabric',
  dictionaryValues: ['fs62_fabric', 'FS62布框'],
  validateLayout: validateFs62Layout,
  renderer: fs62Renderer,
  bomRules: fs62BomRules,
} as const;
