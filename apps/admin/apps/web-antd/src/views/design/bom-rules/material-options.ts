import type { InjectionKey, ShallowRef } from 'vue';

import type { MaterialMapping } from '#/api/core/design/promotion';

import { computed, inject } from 'vue';

export const ruleMaterials: InjectionKey<ShallowRef<MaterialMapping[]>> =
  Symbol('ruleMaterials');

export function useMaterialOptions() {
  const materials = inject(ruleMaterials);
  const options = computed(() =>
    (materials?.value ?? [])
      .filter((item) => item.enabled !== false && item.sku.length <= 64)
      .map((item) => ({
        label: [item.sku, item.productName, item.sourceUnit]
          .filter(Boolean)
          .join(' · '),
        value: item.sku,
      })),
  );
  return (optional = false) => ({
    showSearch: true,
    optionFilterProp: 'label',
    placeholder: '选择启用的物料',
    options: optional
      ? [{ label: '留空', value: '' }, ...options.value]
      : options.value,
  });
}
