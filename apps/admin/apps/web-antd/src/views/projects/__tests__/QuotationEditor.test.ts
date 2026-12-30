import type { App } from 'vue';

import type { ProjectDetail, Quotation } from '#/api/core/projects';

import { createApp, h, shallowRef } from 'vue';

import { message } from 'ant-design-vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { reviewQuotationRows } from '../design-review';
import { quotationGaps } from '../presentation';
import QuotationEditor from '../QuotationEditor.vue';
import { button, flush } from './fake-vben';

const form = await vi.hoisted(async () => {
  const { createFakeForm } = await import('./fake-vben');
  return createFakeForm();
});
const access = vi.hoisted(() => ({ codes: new Set<string>() }));
const api = vi.hoisted(() => ({
  listSelectableMaterials: vi.fn(),
  quotationApi: vi.fn(),
  quotationDownloadApi: vi.fn(),
  quotationRevisionsApi: vi.fn(),
  saveQuotationApi: vi.fn(),
}));
vi.mock('#/api/core/design/promotion', () => ({
  listSelectableMaterials: api.listSelectableMaterials,
}));

vi.mock('@vben/common-ui', async () => {
  const { ref, defineComponent, h } = await import('vue');
  return {
    useVbenModal: ({
      onConfirm,
      confirmText,
    }: {
      onConfirm: () => void;
      confirmText: string;
    }) => {
      const visible = ref(false);
      return [
        defineComponent(
          (_, { slots }) =>
            () =>
              visible.value
                ? h('div', { role: 'dialog' }, [
                    slots.default?.(),
                    h('button', { onClick: onConfirm }, confirmText),
                  ])
                : null,
        ),
        {
          open: () => (visible.value = true),
          close: () => (visible.value = false),
        },
      ];
    },
  };
});
vi.mock('#/adapter/vxe-table', async () => {
  const { defineComponent, h } = await import('vue');
  type Options = {
    columns: { field?: string; slots: { default: string } }[];
    proxyConfig: () => unknown[];
    rowClassName: (args: { row: unknown }) => string;
  };
  return {
    localGridProxy: (getRows: () => unknown[]) => getRows,
    useVbenVxeGrid: ({ gridOptions }: { gridOptions: Options }) => [
      defineComponent(
        (_, { slots }) =>
          () =>
            h(
              'table',
              { 'data-rows': gridOptions.proxyConfig().length },
              gridOptions.proxyConfig().map((row) =>
                h(
                  'tr',
                  {
                    'data-test': 'row',
                    class: gridOptions.rowClassName({ row }),
                  },
                  gridOptions.columns.map((column) =>
                    h(
                      'td',
                      { 'data-field': column.field },
                      slots[column.slots.default]?.({ column, row }),
                    ),
                  ),
                ),
              ),
            ),
      ),
      { reload: vi.fn() },
    ],
  };
});
vi.mock('#/adapter/form', () => ({ useVbenForm: form.useVbenForm }));
vi.mock('#/api/core/projects', () => ({
  ...api,
  poolReasonLabels: {},
  projectEventLabels: {},
  statusLabels: {},
}));
vi.mock('ant-design-vue', async () => {
  const { fakeAntd } = await import('./fake-vben');
  const { defineComponent, h: render } = await import('vue');
  return {
    ...(await fakeAntd()),
    Input: defineComponent({
      props: { value: String },
      emits: ['update:value', 'change'],
      setup:
        (props, { emit }) =>
        () =>
          render('input', {
            value: props.value,
            onInput: (event: Event) => {
              emit('update:value', (event.target as HTMLInputElement).value);
              emit('change');
            },
          }),
    }),
    Checkbox: defineComponent({
      props: { checked: Boolean },
      emits: ['update:checked', 'change'],
      setup:
        (props, { emit }) =>
        () =>
          render('input', {
            type: 'checkbox',
            checked: props.checked,
            onChange: () => {
              emit('update:checked', !props.checked);
              emit('change');
            },
          }),
    }),
  };
});
vi.mock('@vben/access', () => ({
  useAccess: () => ({
    hasAccessByCodes: (codes: string[]) =>
      codes.some((code) => access.codes.has(code)),
  }),
}));
vi.mock('@vben/utils', () => ({
  cloneDeep: <T>(value: T): T => structuredClone(value),
  downloadFileFromBlob: vi.fn(),
  formatDateTime: (value: string) => value,
}));

const savedQuotation: Quotation = {
  changeReason: '首次报价',
  completeness: 'ready',
  createdAt: '2026-10-01T00:00:00Z',
  currency: 'CNY',
  currencyScale: 2,
  exclusions: '',
  inclusions: '',
  items: [
    {
      clientLineId: 'line-1',
      kind: 'installation',
      lineAmount: '1200.00',
      name: '搭建',
      pricingUnit: '项',
      quantity: '1',
      unitPrice: '1200',
    },
    {
      clientLineId: 'line-2',
      kind: 'other',
      lineAmount: null,
      name: '运输待补',
      pricingUnit: '项',
      quantity: '1',
      unitPrice: '',
    },
  ],
  priceBasis: 'excluded',
  quotationNo: 'QT-001',
  revision: 2,
  roundingMode: 'HALF_UP',
  terms: '',
  totalAmount: null,
  validationIssues: [],
  validityTimeZone: 'Asia/Shanghai',
  validUntil: '2099-11-30',
};
function savedLine(index: number) {
  const line = savedQuotation.items[index];
  if (!line) throw new Error(`Missing saved line ${index}`);
  return line;
}
function project(overrides: Partial<ProjectDetail> = {}): ProjectDetail {
  return {
    assigneeAdminId: 'admin-1',
    materials: {
      bom: {
        items: [
          {
            erpCode: 'ERP-01',
            id: 'bom-1',
            ordinal: 1,
            pricingUnit: '根',
            productModel: 'FS62',
            productName: '铝框立柱',
            quantity: '6',
            specificationMm: '3000',
          },
        ],
      },
    },
    projectId: 'project-1',
    projectNo: 'PJ-001',
    quotation: null,
    request: { materialBudget: { amount: '30000', currency: 'USD' } },
    revision: 5,
    status: 'following',
    ...overrides,
  } as ProjectDetail;
}

let app: App | undefined;
let container: HTMLElement;
const reloads = vi.fn();
async function mount(initial: ProjectDetail) {
  const current = shallowRef(initial);
  container = document.createElement('div');
  document.body.append(container);
  app = createApp({
    render: () =>
      h(QuotationEditor, { onReload: reloads, project: current.value }),
  });
  app.directive('access', {});
  app.mount(container);
  await flush();
  return current;
}
async function save() {
  button(container, '保存新报价修订').click();
  await flush();
}
const saved = () => api.saveQuotationApi.mock.calls.map(([, input]) => input);

function chooseHistory(revision: number) {
  const select = container.querySelector<HTMLSelectElement>(
    '[data-test="history"]',
  );
  if (!select) throw new Error('Missing history select');
  select.value = String(revision);
  select.dispatchEvent(new Event('change'));
}
const summary = (revision: number) => ({
  completeness: 'ready',
  createdAt: '2026-10-01T00:00:00Z',
  createdByName: '销售',
  currency: 'CNY',
  revision,
  totalAmount: '1200.00',
  validUntil: '2026-11-30',
  validityTimeZone: 'Asia/Shanghai',
});

beforeEach(() => {
  vi.clearAllMocks();
  api.quotationRevisionsApi.mockResolvedValue([summary(2), summary(1)]);
  access.codes = new Set(['projects.quotation']);
  let key = 0;
  vi.spyOn(crypto, 'randomUUID').mockImplementation(
    () => `00000000-0000-4000-8000-00000000000${++key}` as const,
  );
});
afterEach(() => {
  app?.unmount();
  container.remove();
  app = undefined;
});

describe('quotation editor', () => {
  it('waives difference reasons only for a custom request without an original BOM', async () => {
    access.codes.add('projects.follow-up');
    const line = { ...savedLine(0), kind: 'material' as const, name: '横梁' };
    const quotation = { ...savedQuotation, items: [line] };
    const manual = project({
      sourceType: 'custom_request',
      schemeCode: null,
      materials: {},
      request: {
        scopeCodes: ['materials'],
        contact: { name: '客户', email: 'buyer@example.com' },
      },
      quotation,
    });
    await mount(manual);
    expect(container.textContent).toContain('材料行可免填差异原因');
    expect(quotationGaps(manual, [])).toHaveLength(1);
    api.saveQuotationApi.mockResolvedValue({ projectRevision: 6, quotation });
    await save();
    expect(saved()[0].items[0]).not.toHaveProperty('differenceReason');
    button(container, '保存并发送报价').click();
    await flush();
    expect(container.querySelector('[role="dialog"]')).not.toBeNull();
    for (const overrides of [
      { sourceType: 'quote_request' as const },
      { sourceType: 'design_quote' as const },
      { schemeCode: 'linked' },
    ]) {
      const result = reviewQuotationRows(
        { ...manual, ...overrides },
        [line],
        new Map(),
        'CNY',
        'excluded',
      );
      expect(result.draftIssue).toContain('差异原因');
    }
  });

  it.each(['custom_request', 'quote_request', 'design_quote'] as const)(
    'requires explanations for additions and quantity changes and reports omitted BOM lines for %s',
    (sourceType) => {
      const initial = project({
        sourceType,
        schemeCode: sourceType === 'design_quote' ? null : 'linked',
      });
      const source = initial.materials.bom?.items[0];
      if (!source) throw new Error('Missing BOM fixture');
      const line = {
        ...savedLine(0),
        kind: 'material' as const,
        name: source.productName,
        model: source.productModel ?? '',
        specificationMm: source.specificationMm ?? '',
        pricingUnit: source.pricingUnit,
        quantity: source.quantity,
      };
      const sources = new Map([[source.id, source]]);
      const review = (item: Quotation['items'][number]) =>
        reviewQuotationRows(initial, [item], sources, 'CNY', 'excluded')
          .draftIssue;
      expect(review(line)).toContain('差异原因');
      const linked = { ...line, bomItemId: source.id };
      expect(review(linked)).toBe('');
      expect(review({ ...linked, quantity: '7' })).toContain('差异原因');
      expect(
        review({ ...linked, quantity: '7', differenceReason: '备用' }),
      ).toBe('');
      expect(quotationGaps(initial, [])).toEqual([
        expect.stringContaining('未导入'),
      ]);
    },
  );
  it('keeps BOM and catalog prices separate, checks the price basis and requires confirmation before applying a change', async () => {
    const initial = project();
    const source = initial.materials.bom?.items[0];
    if (!source) throw new Error('Missing BOM fixture');
    Object.assign(source, {
      measurementKind: 'count',
      sku: 'FRAME',
      productSystemId: 'system-1',
      unitPrice: '80',
      referencePrice: '85',
      defaultUnit: '根',
      referenceCurrency: 'CNY',
      referencePriceBasis: 'excluded',
    });
    await mount(initial);
    button(container, '从项目清单快照复制材料').click();
    await flush();
    const price = () =>
      container.querySelector<HTMLInputElement>(
        '[data-field="unitPrice"] input',
      )?.value;
    expect(price()).toBe('');
    expect(container.textContent).toContain('标准 BOM 单价 80');
    expect(container.textContent).toContain('CNY 85/根');
    expect(container.textContent).not.toContain('采用询价时价格');
    form.edit({ currency: 'CNY' });
    await flush();
    button(container, '采用询价时价格').click();
    await flush();
    expect(price()).toBe('');
    button(container, '确认采用').click();
    await flush();
    expect(price()).toBe('85');
    api.listSelectableMaterials.mockResolvedValue([
      { ...source, referencePrice: '92' },
    ]);
    button(container, '比对当前档案价').click();
    await vi.dynamicImportSettled();
    await flush();
    expect(api.listSelectableMaterials).toHaveBeenCalledWith('system-1');
    expect(price()).toBe('85');
    button(container, '采用当前档案价格').click();
    await flush();
    expect(container.textContent).toContain('原正式单价 85');
    button(container, '确认采用').click();
    await flush();
    expect(price()).toBe('92');
    expect(source.referencePrice).toBe('85');
    await save();
    expect(message.error).toHaveBeenCalledWith('请填写报价第 1 行的差异原因');
    expect(api.saveQuotationApi).not.toHaveBeenCalled();
  });
  it('confirms replacement, reviews a design BOM and sends only after pricing and measurement', async () => {
    access.codes.add('projects.follow-up');
    const initial = project({
      sourceType: 'design_quote',
      request: { contact: { name: '客户', email: 'buyer@example.test' } },
      quotation: savedQuotation,
      designSnapshot: {
        designId: 'd',
        revision: 1,
        title: '客户展台',
        layout: {
          width: 3000,
          depth: 3000,
          height: 2500,
          walls: [],
          columns: [],
          doors: [],
          fixtures: [],
        },
        files: [],
        omissions: [],
        bomRevision: 1,
        bomVersionId: 'b',
        reviewed: false,
        issues: [{ code: 'check', severity: 'warning', message: '需复核' }],
      },
    });
    const frozen = initial.materials.bom?.items[0];
    if (!frozen || !initial.designSnapshot)
      throw new Error('Missing design fixture');
    frozen.id = '3035a619-e379-8fb4-ab80-8a54e2d4db88';
    frozen.erpCode = null;
    const current = await mount(initial);
    button(container, '从项目清单快照复制材料').click();
    await flush();
    expect(container.querySelector('table')?.dataset.rows).toBe('2');
    button(container, '确认覆盖').click();
    await flush();
    expect(container.querySelector('table')?.dataset.rows).toBe('1');
    const send = () => button(container, '保存并发送报价').click();
    send();
    expect(message.error).toHaveBeenCalledWith(
      expect.stringContaining('工程复核'),
    );
    current.value = {
      ...initial,
      designSnapshot: { ...initial.designSnapshot, reviewed: true },
    };
    await flush();
    send();
    expect(message.error).toHaveBeenCalledWith(
      expect.stringContaining('待补 ERP 编码、未确认计量、待补有效单价'),
    );
    expect(api.saveQuotationApi).not.toHaveBeenCalled();
    function input(field: string) {
      const element = container.querySelector<HTMLInputElement>(
        `[data-field="${field}"] input`,
      );
      if (!element) throw new Error(`Missing ${field}`);
      return element;
    }
    function fill(field: string, value: string) {
      const control = input(field);
      control.value = value;
      control.dispatchEvent(new Event('input'));
    }
    fill('erpCode', 'ERP-02');
    fill('unitPrice', '30');
    input('measurementConfirmed').click();
    await flush();
    fill('quantity', '7');
    await flush();
    expect(input('measurementConfirmed').checked).toBe(false);
    send();
    expect(message.error).toHaveBeenCalledWith(
      expect.stringContaining('待填差异原因'),
    );
    fill('differenceReason', '含备用件');
    input('measurementConfirmed').click();
    form.edit({ changeReason: '完成核价' });
    await flush();
    send();
    await flush();
    api.saveQuotationApi.mockResolvedValue({
      projectRevision: 6,
      quotation: savedQuotation,
    });
    const dialog = container.querySelector<HTMLElement>('[role="dialog"]');
    if (!dialog) throw new Error('Missing send dialog');
    button(dialog, '保存并发送').click();
    await flush();
    expect(saved()[0]).toMatchObject({
      sendEmail: true,
      items: [
        {
          bomItemId: frozen.id,
          measurementConfirmed: true,
          erpCode: 'ERP-02',
          quantity: '7',
          unitPrice: '30',
          differenceReason: '含备用件',
        },
      ],
    });
    expect(frozen).toMatchObject({ quantity: '6', erpCode: null });
  });
  it('starts a first revision from the BOM snapshot and saves it against the project revision', async () => {
    const current = await mount(project());
    expect(form.state.values).toMatchObject({
      currency: 'USD',
      priceBasis: 'excluded',
      validityTimeZone: 'Asia/Shanghai',
    });
    button(container, '从项目清单快照复制材料').click();
    await flush();
    expect(container.querySelector('table')?.dataset.rows).toBe('1');
    form.edit({ changeReason: '首次报价' });
    api.saveQuotationApi.mockResolvedValue({
      projectRevision: 6,
      quotation: { ...savedQuotation, revision: 1 },
    });
    await save();

    expect(api.saveQuotationApi).toHaveBeenCalledWith(
      'project-1',
      expect.objectContaining({
        changeReason: '首次报价',
        expectedQuotationRevision: 0,
        expectedRevision: 5,
        requestKey: expect.stringMatching(/^0{8}-/),
      }),
    );
    expect(saved()[0].items).toEqual([
      {
        bomItemId: 'bom-1',
        clientLineId: expect.any(String),
        erpCode: 'ERP-01',
        kind: 'material',
        model: 'FS62',
        name: '铝框立柱',
        pricingUnit: '根',
        quantity: '6',
        specificationMm: '3000',
        unitPrice: null,
      },
    ]);
    expect(message.success).toHaveBeenCalled();
    expect(reloads).toHaveBeenCalledTimes(1);
    expect(api.quotationRevisionsApi).not.toHaveBeenCalled();
    current.value = project({
      quotation: { ...savedQuotation, revision: 1 },
      revision: 6,
    });
    await flush();
    expect(api.quotationRevisionsApi).toHaveBeenCalledTimes(1);
  });

  it('strips server line amounts, sends blank prices as null and chains the next save onto the saved revision', async () => {
    await mount(project({ quotation: savedQuotation, revision: 7 }));
    form.edit({ changeReason: '调整运输' });
    api.saveQuotationApi.mockResolvedValue({
      projectRevision: 8,
      quotation: { ...savedQuotation, revision: 3 },
    });
    await save();
    const first = saved()[0];
    expect(first).toMatchObject({
      expectedQuotationRevision: 2,
      expectedRevision: 7,
    });
    expect(
      first.items.map((item: { unitPrice: unknown }) => item.unitPrice),
    ).toEqual(['1200', null]);
    expect(first.items.some((item: object) => 'lineAmount' in item)).toBe(
      false,
    );

    form.edit({ changeReason: '再次调整' });
    await save();
    expect(saved()[1]).toMatchObject({
      expectedQuotationRevision: 3,
      expectedRevision: 8,
    });
  });

  it('keeps the draft and its request key when a save is not confirmed, and issues a new key once the draft changes', async () => {
    await mount(project({ quotation: savedQuotation }));
    form.edit({ changeReason: '调价' });
    api.saveQuotationApi.mockRejectedValue(new Error('network'));
    await save();
    expect(message.error).toHaveBeenCalledWith(
      expect.stringContaining('草稿已保留'),
    );
    await save();
    expect(saved()[1].requestKey).toBe(saved()[0].requestKey);
    expect(form.state.values.changeReason).toBe('调价');

    form.edit({ changeReason: '调价并补运输' });
    await save();
    expect(saved()[2].requestKey).not.toBe(saved()[0].requestKey);
    expect(reloads).not.toHaveBeenCalled();
  });

  it('does not let a parent reload overwrite an unsaved draft', async () => {
    const current = await mount(project({ quotation: savedQuotation }));
    form.edit({ changeReason: '未保存的修改' });
    current.value = project({
      quotation: { ...savedQuotation, changeReason: '他人保存', revision: 3 },
      revision: 9,
    });
    await flush();
    expect(form.state.values.changeReason).toBe('未保存的修改');

    button(container, '放弃草稿').click();
    await flush();
    expect(form.state.values.changeReason).toBe('他人保存');
    expect(() => button(container, '放弃草稿')).toThrow('Button not found');
  });

  it('shows each revision’s delivery outcome independently from completeness', async () => {
    api.quotationRevisionsApi.mockResolvedValue([
      { ...summary(3), deliveryStatus: 'pending' },
      { ...summary(2), deliveryStatus: 'manual' },
      { ...summary(1), deliveryStatus: 'unknown' },
    ]);
    await mount(project({ quotation: savedQuotation }));
    const options = container.querySelector(
      '[data-test="history"]',
    )?.textContent;
    expect(options).toContain('r3 · 邮件待发送');
    expect(options).toContain('r2 · 人工已发送');
    expect(options).toContain('r1 · 发送结果未确认');
  });

  it('retains history on a refresh failure and ignores late responses after switching projects', async () => {
    const current = await mount(project({ quotation: savedQuotation }));
    const history = () =>
      container.querySelector('[data-test="history"]')?.textContent;
    api.quotationRevisionsApi.mockRejectedValueOnce(new Error('network'));
    current.value = { ...current.value };
    await flush();
    expect(history()).toContain('r2 ·');
    let resolveHistory!: (rows: unknown[]) => void;
    api.quotationRevisionsApi.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveHistory = resolve;
      }),
    );
    current.value = { ...current.value };
    await flush();
    api.quotationApi.mockResolvedValueOnce({
      quotation: { ...savedQuotation, revision: 1 },
    });
    chooseHistory(1);
    await flush();
    expect(container.textContent).toContain('历史报价');
    api.quotationRevisionsApi.mockRejectedValueOnce(new Error('network'));
    current.value = project({
      projectId: 'project-2',
      quotation: savedQuotation,
    });
    await flush();
    resolveHistory([summary(9)]);
    await flush();
    expect(history()).not.toContain('r2 ·');
    expect(history()).not.toContain('r9 ·');
    expect(container.textContent).toContain('当前编辑');
  });

  it('blocks switching to history while dirty, and history is read-only', async () => {
    await mount(project({ quotation: savedQuotation }));
    expect(api.quotationRevisionsApi).toHaveBeenCalledWith('project-1');
    const options = [
      ...container.querySelectorAll('[data-test="history"] option'),
    ].map((option) => option.textContent);
    expect(options).toContain(
      'r1 · 未发送 · 已核齐 · CNY 1200.00 · 销售 2026-10-01T00:00:00Z',
    );
    form.edit({ changeReason: '未保存' });
    chooseHistory(1);
    await flush();
    expect(message.info).toHaveBeenCalledWith(
      expect.stringContaining('放弃草稿'),
    );
    expect(api.quotationApi).not.toHaveBeenCalled();

    button(container, '放弃草稿').click();
    await flush();
    api.quotationApi.mockResolvedValue({
      quotation: { ...savedQuotation, revision: 1 },
    });
    chooseHistory(1);
    await flush();
    expect(api.quotationApi).toHaveBeenCalledWith('project-1', 1);
    expect(container.textContent).toContain('历史报价');
    expect(container.textContent).toContain('原修订未记录报价范围');
    expect(container.textContent).not.toContain('导出已存修订');
    expect(form.state.commonConfig.disabled).toBe(true);
    expect(button(container, '保存新报价修订').disabled).toBe(true);
    await form.api.validateAndSubmitForm();
    expect(api.saveQuotationApi).not.toHaveBeenCalled();

    button(container, '回到当前').click();
    await flush();
    expect(container.textContent).toContain('当前编辑');
    expect(form.state.commonConfig.disabled).toBe(false);
  });

  it('keeps the draft on a revision conflict and saves onto the latest revisions after loading them', async () => {
    const current = await mount(project({ quotation: savedQuotation }));
    form.edit({ changeReason: '我的修改' });
    api.saveQuotationApi.mockRejectedValueOnce({
      response: { data: { error: { reason: 'QUOTATION_REVISION_CHANGED' } } },
    });
    await save();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      '报价已有更新的修订',
    );
    expect(message.error).not.toHaveBeenCalled();
    button(container, '载入最新').click();
    expect(reloads).toHaveBeenCalledTimes(1);
    current.value = project({
      quotation: { ...savedQuotation, changeReason: '他人保存', revision: 3 },
      revision: 9,
    });
    await flush();
    expect(form.state.values.changeReason).toBe('我的修改');
    expect(container.textContent).not.toContain('报价已有更新的修订');
    expect(container.textContent).toContain('待核，处理后方可发送');
    api.saveQuotationApi.mockResolvedValue({
      projectRevision: 10,
      quotation: { ...savedQuotation, revision: 4 },
      status: 'following',
    });
    await save();
    expect(saved().at(-1)).toMatchObject({
      changeReason: '我的修改',
      expectedQuotationRevision: 3,
      expectedRevision: 9,
    });
  });

  it('computes line amounts live, translates pending issues and blocks malformed numbers', async () => {
    await mount(
      project({
        quotation: {
          ...savedQuotation,
          validationIssues: ['PRICE_MISSING:line-2', 'INCLUSIONS_REQUIRED'],
        },
      }),
    );
    expect(
      container.querySelector('[data-test="issues"]')?.textContent,
    ).toContain('第 2 行「运输待补」缺单价、未填写包含范围');
    expect(
      container.querySelector('[data-test="live-total"]')?.textContent,
    ).toBe('待补完整价格');
    const rows = container.querySelectorAll('[data-test="row"]');
    expect(rows[1]?.className).toContain('quotation-row-missing');
    expect(
      [...container.querySelectorAll('[data-test="line-amount"]')].map(
        (cell) => cell.textContent,
      ),
    ).toEqual(['1200.00', '缺价']);
    app?.unmount();
    container.remove();

    const priced = {
      ...savedQuotation,
      items: [
        { ...savedLine(0), quantity: '3', unitPrice: '0.335' },
        { ...savedLine(1), unitPrice: '0.335' },
      ],
    };
    await mount(project({ quotation: priced }));
    expect(
      container.querySelector('[data-test="live-total"]')?.textContent,
    ).toBe('CNY 1.35');
    app?.unmount();
    container.remove();

    await mount(
      project({
        quotation: {
          ...savedQuotation,
          items: [{ ...savedLine(0), quantity: '1.0000001' }],
        },
      }),
    );
    form.edit({ changeReason: '格式错误' });
    await save();
    expect(api.saveQuotationApi).not.toHaveBeenCalled();
    expect(message.error).toHaveBeenCalledWith(
      expect.stringContaining('第 1 行数量或单价格式不正确'),
    );
  });

  it('offers common time zones first in a searchable list', async () => {
    await mount(project());
    const options = form.options('validityTimeZone') as { value: string }[];
    expect(options[0]?.value).toBe('Asia/Shanghai');
    expect(options.filter((option) => option.value === 'UTC')).toHaveLength(1);
    expect(form.field('validityTimeZone').componentProps?.showSearch).toBe(
      true,
    );
  });

  it('refuses to save for terminal projects or without the quotation permission', async () => {
    await mount(project({ quotation: savedQuotation, status: 'won' }));
    expect(container.textContent).toContain('终态项目需先通过跟进记录明确重开');
    expect(form.state.commonConfig.disabled).toBe(true);
    button(container, '从项目清单快照复制材料').click();
    await form.api.validateAndSubmitForm();
    app?.unmount();
    container.remove();

    access.codes = new Set();
    await mount(project({ quotation: savedQuotation }));
    expect(form.state.commonConfig.disabled).toBe(true);
    await form.api.validateAndSubmitForm();
    expect(api.saveQuotationApi).not.toHaveBeenCalled();
  });

  it('allows an incomplete draft but requires an explicit exclusion for a partial offer', async () => {
    access.codes.add('projects.follow-up');
    await mount(
      project({
        request: {
          scopeCodes: ['materials', 'installation'],
          contact: { email: 'buyer@example.com', name: '客户' },
        },
        quotation: { ...savedQuotation, items: [savedLine(0)] },
      }),
    );
    const send = () => button(container, '保存并发送报价').click();
    send();
    expect(message.error).toHaveBeenCalledWith(
      expect.stringContaining('铝框立柱'),
    );
    form.edit({ scopeMode: 'partial' });
    send();
    expect(message.error).toHaveBeenCalledWith('分项报价须填写不包含范围');
    form.edit({ exclusions: '不含材料' });
    send();
    await flush();
    const dialog = container.querySelector('[role="dialog"]');
    if (!dialog) throw new Error('Missing partial quotation dialog');
    expect(dialog.textContent).toContain('不含材料');
    button(dialog, '保存并发送').click();
    await flush();
    expect(saved()[0]).toMatchObject({
      scopeMode: 'partial',
      exclusions: '不含材料',
      sendEmail: true,
    });
  });

  it('checks validity on open and rechecks prices and expiry when confirming', async () => {
    access.codes.add('projects.follow-up');
    await mount(
      project({
        request: {
          scopeCodes: ['installation'],
          contact: { email: 'buyer@example.com', name: '客户' },
        },
        quotation: { ...savedQuotation, items: [savedLine(0)] },
      }),
    );
    async function send() {
      button(container, '保存并发送报价').click();
      await flush();
      return container.querySelector('[role="dialog"]');
    }
    form.edit({ validUntil: '2099-02-30' });
    expect(await send()).toBeNull();
    expect(message.error).toHaveBeenCalledWith('报价有效期无效');
    form.edit({ validUntil: '2099-02-28' });
    const dialog = await send();
    if (!dialog) throw new Error('Missing dialog');
    form.edit({ validUntil: '2000-01-01' });
    button(dialog, '保存并发送').click();
    await flush();
    expect(message.error).toHaveBeenCalledWith(
      expect.stringContaining('已过期'),
    );
    form.edit({ validUntil: '2099-02-28' });
    const next = await send();
    if (!next) throw new Error('Missing dialog');
    const price = container.querySelector<HTMLInputElement>(
      '[data-field="unitPrice"] input',
    );
    if (!price) throw new Error('Missing price');
    price.value = '';
    price.dispatchEvent(new Event('input'));
    button(next, '保存并发送').click();
    await flush();
    expect(message.error).toHaveBeenCalledWith(
      expect.stringContaining('未填单价'),
    );
    expect(api.saveQuotationApi).not.toHaveBeenCalled();
  });

  it('saves and queues the quotation email in one request when allowed to follow up', async () => {
    const contact = {
      scopeCodes: ['installation'],
      contact: { email: 'buyer@example.com', name: '客户' },
    };
    const priced = { ...savedQuotation, items: [savedLine(0)] };
    const withEmail = (quotation: Quotation) =>
      project({
        quotation,
        request: { ...project().request, ...contact },
      } as Partial<ProjectDetail>);
    await mount(withEmail(priced));
    expect(() => button(container, '保存并发送报价')).toThrow(
      'Button not found',
    );
    app?.unmount();
    container.remove();

    access.codes = new Set(['projects.follow-up', 'projects.quotation']);
    // 客户没有邮箱时不能发送
    await mount(
      project({
        quotation: priced,
        request: { ...project().request, contact: { name: '客户' } },
      } as Partial<ProjectDetail>),
    );
    expect(button(container, '保存并发送报价').disabled).toBe(true);
    app?.unmount();
    container.remove();

    // 有未填价的行时前端直接提示，不打开确认框
    await mount(withEmail(savedQuotation));
    button(container, '保存并发送报价').click();
    await flush();
    expect(message.error).toHaveBeenCalledWith(
      '第 2 行未填单价，补全价格后才能发送',
    );
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    app?.unmount();
    container.remove();

    api.quotationRevisionsApi.mockResolvedValue([
      { ...summary(2), deliveryStatus: 'accepted' },
      { ...summary(1), deliveryStatus: 'pending' },
    ]);
    const current = await mount(withEmail(priced));
    api.quotationRevisionsApi.mockClear();
    form.edit({ changeReason: '发送前调价' });
    button(container, '保存并发送报价').click();
    await flush();
    const dialog = container.querySelector('[role="dialog"]');
    if (!dialog) throw new Error('send dialog did not open');
    expect(
      dialog.querySelector('[data-test="send-recipient"]')?.textContent,
    ).toBe('buyer@example.com');
    expect(dialog.textContent).toContain(
      '邮件服务受理后，项目才转为「已报价」',
    );
    expect(dialog.textContent).toContain('受理不代表客户已收件');
    expect(dialog.textContent).toContain('发送新修订不会取消此前的邮件');
    api.saveQuotationApi.mockResolvedValue({
      projectRevision: 6,
      quotation: { ...priced, revision: 3 },
      status: 'following',
    });
    button(dialog, '保存并发送').click();
    await flush();
    expect(saved()[0]).toMatchObject({
      changeReason: '发送前调价',
      sendEmail: true,
    });
    expect(message.success).toHaveBeenCalledWith(
      expect.stringContaining('报价邮件已进入发送队列'),
    );
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(reloads).toHaveBeenLastCalledWith();
    current.value = { ...withEmail({ ...priced, revision: 3 }), revision: 6 };
    await flush();
    expect(api.quotationRevisionsApi).toHaveBeenCalledTimes(1);
    expect(
      container.querySelector('[data-test="history"]')?.textContent,
    ).toContain('r2 · 邮件服务已受理');

    // Worker 已受理邮件并推进项目版本，普通保存应使用刷新后的版本。
    current.value = { ...current.value, status: 'quoted', revision: 7 };
    await flush();
    api.quotationRevisionsApi.mockClear();
    form.edit({ changeReason: '再次调整' });
    api.saveQuotationApi.mockResolvedValue({
      projectRevision: 8,
      quotation: { ...priced, revision: 4 },
      status: 'quoted',
    });
    await save();
    expect(saved()[1]).not.toHaveProperty('sendEmail');
    expect(saved()[1].expectedRevision).toBe(7);
    expect(reloads).toHaveBeenLastCalledWith();
    current.value = withEmail({ ...priced, revision: 4 });
    await flush();
    expect(api.quotationRevisionsApi).toHaveBeenCalledTimes(1);
  });

  it('refuses to save while the project is waiting in the assignment pool', async () => {
    await mount(project({ assigneeAdminId: null, status: 'pending' }));
    expect(container.textContent).toContain('待分配项目需先分配承接人');
    expect(form.state.commonConfig.disabled).toBe(true);
    expect(button(container, '保存新报价修订').disabled).toBe(true);
    await form.api.validateAndSubmitForm();
    expect(api.saveQuotationApi).not.toHaveBeenCalled();
  });
});
