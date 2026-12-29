import type { CreditKind } from '#/api/core/credits';

export const creditKinds: Record<CreditKind, { color: string; label: string }> =
  {
    sign_in: { label: '签到', color: 'blue' },
    recharge: { label: '充值', color: 'green' },
    theme_consume: { label: 'AI换主题', color: 'orange' },
    artwork_consume: { label: '四面平面素材', color: 'blue' },
    booth_concept_consume: { label: '概念图生成', color: 'purple' },
    canvas_artwork_consume: { label: '设计背景图', color: 'cyan' },
  };

export const creditKindFilter = {
  component: 'Select' as const,
  fieldName: 'kind',
  label: '类型',
  componentProps: {
    options: Object.entries(creditKinds).map(([value, { label }]) => ({
      value,
      label,
    })),
    allowClear: true,
    placeholder: '全部',
  },
};
