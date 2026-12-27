export const projectSourceLabels = {
  quote_request: '报价申请',
  custom_request: '定制需求',
  design_quote: '自主设计询价',
} as const;
export type ProjectSource = keyof typeof projectSourceLabels;
