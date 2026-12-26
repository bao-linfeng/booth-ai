import type { FunctionalComponent } from 'vue';

import { defineComponent, h, ref, shallowRef } from 'vue';

export function useVbenDrawer(options: {
  onOpenChange: (open: boolean) => void;
}) {
  const open = ref(false);
  const Drawer = defineComponent({
    props: { title: { type: String, default: '' } },
    setup:
      (props, { slots }) =>
      () =>
        open.value
          ? h('div', { 'data-drawer': 'open', role: 'dialog' }, [
              props.title,
              slots.default?.(),
              slots.footer?.(),
            ])
          : null,
  });
  function change(value: boolean) {
    open.value = value;
    options.onOpenChange(value);
  }
  return [Drawer, { open: () => change(true), close: () => change(false) }];
}

export function useVbenVxeGrid() {
  const data = shallowRef<Record<string, unknown>[]>([]);
  const Grid: FunctionalComponent = (_, { slots }) =>
    h('div', [
      slots['toolbar-actions']?.(),
      data.value.map((row) => Object.values(row).join('|')).join('\n'),
    ]);
  return [
    Grid,
    {
      setGridOptions: (options: { data: typeof data.value }) => {
        data.value = options.data;
      },
    },
  ];
}
