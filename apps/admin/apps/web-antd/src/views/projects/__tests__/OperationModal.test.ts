import type { App } from 'vue';

import type { ProjectDetail } from '#/api/core/projects';

import { createApp, h, ref } from 'vue';

import { message } from 'ant-design-vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import OperationModal from '../OperationModal.vue';
import { button, flush } from './fake-vben';

const form = await vi.hoisted(async () => {
  const { createFakeForm } = await import('./fake-vben');
  return createFakeForm();
});
const modal = await vi.hoisted(async () => {
  const { createFakeModal } = await import('./fake-vben');
  return createFakeModal();
});
const api = vi.hoisted(() => ({
  followUpApi: vi.fn(),
  getProjectApi: vi.fn(),
  linkSchemeApi: vi.fn(),
  quotationRevisionsApi: vi.fn(),
}));

const access = vi.hoisted(() => ({ codes: new Set<string>() }));
const schemes = vi.hoisted(() => ({
  getSchemeListApi: vi.fn(),
  listSchemeAssetsApi: vi.fn(),
}));

vi.mock('#/adapter/form', () => ({ useVbenForm: form.useVbenForm }));
vi.mock('@vben/access', () => ({
  useAccess: () => ({
    hasAccessByCodes: (codes: string[]) =>
      codes.every((code) => access.codes.has(code)),
  }),
}));
vi.mock('#/api/core/schemes', () => ({
  getSchemeListApi: schemes.getSchemeListApi,
}));
vi.mock('#/api/core/assets', () => ({
  listSchemeAssetsApi: schemes.listSchemeAssetsApi,
}));
vi.mock('@vben/common-ui', () => ({ useVbenModal: modal.useVbenModal }));
vi.mock('@vben/utils', () => ({ formatDateTime: (value: string) => value }));
vi.mock('ant-design-vue', async () => {
  const { fakeAntd } = await import('./fake-vben');
  return fakeAntd();
});
vi.mock('#/api/core/projects', () => ({
  ...api,
  projectEventLabels: {},
  statusLabels: {
    closed: '已关闭',
    following: '跟进中',
    lost: '未成交',
    pending: '待跟进',
    quoted: '已报价',
    won: '已成交',
  },
}));

const revisionChanged = {
  response: { data: { error: { reason: 'PROJECT_REVISION_CHANGED' } } },
};
const quotation = {
  completeness: 'ready',
  revision: 2,
  validUntil: '2026-11-30',
} as ProjectDetail['quotation'];
function project(overrides: Partial<ProjectDetail> = {}): ProjectDetail {
  return {
    assigneeAdminId: 'admin-1',
    projectId: 'project-1',
    publicResult: null,
    quotation,
    revision: 5,
    status: 'following',
    statusTransitions: ['quoted', 'won', 'lost', 'closed'],
    updatedAt: '2026-10-01T00:00:00Z',
    ...overrides,
  } as ProjectDetail;
}

let app: App | undefined;
let container: HTMLElement;
const reloads = vi.fn();
async function mount() {
  container = document.createElement('div');
  document.body.append(container);
  const modalRef = ref<{
    open: (
      record: ProjectDetail,
      operation: string,
      preset?: { ending?: boolean; targetStatus?: ProjectDetail['status'] },
    ) => Promise<void>;
  }>();
  app = createApp({
    render: () => h(OperationModal, { onReload: reloads, ref: modalRef }),
  });
  app.mount(container);
  await flush();
  if (!modalRef.value) throw new Error('OperationModal did not mount');
  return modalRef.value;
}
async function confirm() {
  await modal.confirm();
  await flush();
}
function alertText() {
  return container.querySelector('[role="alert"]')?.textContent ?? '';
}

const revision = (number: number, completeness: 'incomplete' | 'ready') => ({
  completeness,
  createdAt: '2026-10-01T00:00:00Z',
  createdByName: '销售',
  currency: 'CNY',
  revision: number,
  totalAmount: completeness === 'ready' ? '1000' : null,
  validUntil: '2026-11-30',
  validityTimeZone: 'Asia/Shanghai',
});

beforeEach(() => {
  vi.clearAllMocks();
  access.codes = new Set();
  schemes.getSchemeListApi.mockResolvedValue({
    data: [
      { code: 'SC-6030', lengthMm: 6000, name: '六米展台', widthMm: 3000 },
    ],
    page: 1,
    pageSize: 20,
    total: 1,
  });
  schemes.listSchemeAssetsApi.mockResolvedValue([
    { thumbnailUrl: null },
    { thumbnailUrl: 'https://s3.test/rendering/thumb' },
  ]);
  api.quotationRevisionsApi.mockResolvedValue([
    revision(3, 'incomplete'),
    revision(2, 'ready'),
    revision(1, 'ready'),
  ]);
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

describe('operation modal follow-up', () => {
  it('keeps the existing appointment by default and sends a date only for scheduling', async () => {
    const modalApi = await mount();
    const record = project({ nextFollowUpAt: '2026-10-03T02:00:00Z' });
    await modalApi.open(record, 'follow-up');
    expect(container.textContent).toContain('已预约 2026-10-03T02:00:00Z');
    expect(form.state.values.nextFollowUpAction).toBe('keep');
    expect(form.resolved('nextFollowUpAt').show).toBe(false);
    await confirm();
    expect(api.followUpApi.mock.calls[0]?.[1]).toMatchObject({
      nextFollowUpAction: 'keep',
    });
    await modalApi.open(record, 'follow-up');
    form.edit({
      nextFollowUpAction: 'set',
      nextFollowUpAt: '2026-10-05T10:00:00+08:00',
    });
    expect(form.resolved('nextFollowUpAt')).toMatchObject({
      show: true,
      rules: 'required',
    });
    await confirm();
    expect(api.followUpApi.mock.calls[1]?.[1]).toMatchObject({
      nextFollowUpAction: 'set',
      nextFollowUpAt: '2026-10-05T02:00:00.000Z',
    });
    await modalApi.open(record, 'follow-up');
    form.edit({
      nextFollowUpAction: 'cancel',
      nextFollowUpAt: '2026-10-05T10:00:00+08:00',
    });
    expect(form.resolved('nextFollowUpAt').show).toBe(false);
    await confirm();
    const cancelled = api.followUpApi.mock.calls[2]?.[1];
    expect(cancelled.nextFollowUpAction).toBe('cancel');
    expect(cancelled).not.toHaveProperty('nextFollowUpAt');
  });

  it('ignores hidden dates on closure and allows a new schedule only after reopening', async () => {
    const modalApi = await mount();
    await modalApi.open(project(), 'follow-up');
    form.edit({
      nextFollowUpAction: 'set',
      nextFollowUpAt: '2026-10-05T10:00:00+08:00',
      targetStatus: 'closed',
    });
    expect(form.resolved('nextFollowUpAction').show).toBe(false);
    expect(form.resolved('nextFollowUpAt').show).toBe(false);
    await confirm();
    const closed = api.followUpApi.mock.calls[0]?.[1];
    expect(closed).not.toHaveProperty('nextFollowUpAction');
    expect(closed).not.toHaveProperty('nextFollowUpAt');
    await modalApi.open(
      project({ status: 'closed', statusTransitions: ['following'] }),
      'follow-up',
    );
    expect(form.resolved('nextFollowUpAction').show).toBe(false);
    form.edit({ targetStatus: 'following' });
    expect(form.resolved('nextFollowUpAction').show).toBe(true);
    expect(form.state.values.nextFollowUpAction).toBe('keep');
    expect(form.state.values.nextFollowUpAt).toBeUndefined();
  });

  it('submits only the fields of the chosen status with the platform quotation as evidence', async () => {
    const modalApi = await mount();
    await modalApi.open(project(), 'follow-up');
    expect(modal.state.title).toBe('追加跟进与状态记录');
    expect(form.state.values).toMatchObject({
      channel: 'email',
      contactMethod: 'phone',
      evidenceType: 'platform',
      quotationRevision: 2,
    });
    expect(form.state.values).not.toHaveProperty('targetStatus');
    expect(form.options('quotationRevision')).toEqual([
      { label: 'r2 · CNY 1000 · 有效期至 2026-11-30', value: 2 },
      { label: 'r1 · CNY 1000 · 有效期至 2026-11-30', value: 1 },
    ]);
    expect(form.options('channel')).toContainEqual({
      label: '邮件',
      value: 'email',
    });
    expect(() => form.field('publicResult')).toThrow('Missing schema field');
    form.edit({
      content: '客户确认报价',
      outcome: '切换状态后残留的隐藏字段',
      targetStatus: 'quoted',
    });
    expect(form.resolved('quotationRevision')).toMatchObject({ show: true });
    expect(form.resolved('reference')).toMatchObject({ show: false });
    expect(form.resolved('outcome')).toMatchObject({ show: false });
    api.followUpApi.mockResolvedValue({});
    await confirm();

    expect(api.followUpApi).toHaveBeenCalledTimes(1);
    const [projectId, input] = api.followUpApi.mock.calls[0] ?? [];
    expect(projectId).toBe('project-1');
    expect(input).toMatchObject({
      content: '客户确认报价',
      expectedRevision: 5,
      quoteEvidence: {
        channel: 'email',
        quotationRevision: 2,
        type: 'platform',
      },
      requestKey: '00000000-0000-4000-8000-000000000001',
      targetStatus: 'quoted',
    });
    expect(input).not.toHaveProperty('outcome');
    expect(input).not.toHaveProperty('publicResult');
    expect(message.success).toHaveBeenCalledWith('项目记录已保存');
    expect(modal.api.close).toHaveBeenCalled();
    expect(reloads).toHaveBeenCalledTimes(1);
    expect(reloads).toHaveBeenCalledWith('quoted');
  });

  it('records a manual send after email failure without changing the quoted sales stage', async () => {
    const modalApi = await mount();
    await modalApi.open(
      project({
        status: 'quoted',
        statusTransitions: ['following', 'won', 'lost', 'closed'],
        quotationDelivery: {
          revision: 2,
          status: 'failed',
          errorCode: 'SMTP_EENVELOPE',
        },
      }),
      'follow-up',
    );
    expect(form.options('targetStatus')).toContainEqual({
      value: 'quoted',
      label: '登记人工发送凭据（保持已报价）',
    });
    expect(form.resolved('quotationRevision').show).toBe(false);
    form.edit({ targetStatus: 'quoted', content: '已线下发送' });
    expect(form.resolved('quotationRevision').show).toBe(true);
    api.followUpApi.mockResolvedValue({});
    await confirm();
    expect(api.followUpApi.mock.calls[0]?.[1]).toMatchObject({
      quoteEvidence: { type: 'platform', quotationRevision: 2 },
      targetStatus: 'quoted',
      nextFollowUpAction: 'keep',
    });
  });

  it('requires platform evidence for design quotes even before review', async () => {
    const modalApi = await mount();
    await modalApi.open(
      project({ quotation: null, sourceType: 'design_quote' }),
      'follow-up',
    );
    expect(form.state.values.evidenceType).toBe('platform');
    expect(form.options('evidenceType')).toEqual([
      expect.objectContaining({ value: 'platform', disabled: true }),
    ]);
    expect(form.field('quotationRevision').help).toContain('工程复核');
  });

  it('defaults to external evidence and disables platform evidence when there is no complete quotation', async () => {
    const modalApi = await mount();
    await modalApi.open(project({ quotation: null }), 'follow-up');
    expect(form.state.values.evidenceType).toBe('external_manual');
    const options = form.options('evidenceType') as {
      disabled?: boolean;
      value: string;
    }[];
    expect(
      options.find((option) => option.value === 'platform')?.disabled,
    ).toBe(true);
    expect(form.field('quotationRevision').help).toContain(
      '还没有平台报价修订',
    );
    expect(api.quotationRevisionsApi).not.toHaveBeenCalled();
  });

  it('treats a project whose revisions are all incomplete like one without platform evidence', async () => {
    api.quotationRevisionsApi.mockResolvedValue([revision(1, 'incomplete')]);
    const modalApi = await mount();
    await modalApi.open(project(), 'follow-up');
    expect(form.state.values.evidenceType).toBe('external_manual');
    expect(form.state.values.quotationRevision).toBeUndefined();
    expect(form.field('quotationRevision').help).toContain(
      '还没有填写完整的报价修订',
    );
  });

  it('preselects following for pending projects and honours quick-action presets', async () => {
    const pending = project({
      status: 'pending',
      statusTransitions: ['following', 'quoted', 'closed'],
    });
    const modalApi = await mount();
    await modalApi.open(pending, 'follow-up');
    expect(form.state.values.targetStatus).toBe('following');
    await modalApi.open(pending, 'follow-up', { targetStatus: 'closed' });
    expect(form.state.values.targetStatus).toBe('closed');
    await modalApi.open(project(), 'follow-up', { targetStatus: 'won' });
    expect(form.state.values.targetStatus).toBe('won');
    // 不在可选状态内的预设被忽略
    await modalApi.open(
      project({ statusTransitions: ['following'] }),
      'follow-up',
      {
        targetStatus: 'won',
      },
    );
    expect(form.state.values).not.toHaveProperty('targetStatus');
  });

  it('limits the end-project entry to one required terminal status', async () => {
    const modalApi = await mount();
    await modalApi.open(
      project({ statusTransitions: ['quoted', 'won', 'lost'] }),
      'follow-up',
      { ending: true },
    );
    expect(modal.api.setState).toHaveBeenCalledWith({ title: '结束项目' });
    const target = form.field('targetStatus');
    expect(target).toMatchObject({
      component: 'RadioGroup',
      label: '结束方式',
      rules: 'selectRequired',
    });
    expect(form.options('targetStatus')).toEqual([
      { label: '已成交', value: 'won' },
      { label: '未成交', value: 'lost' },
    ]);
    expect(form.state.values).not.toHaveProperty('targetStatus');
    form.edit({ targetStatus: 'lost' });
    expect(form.resolved('outcome')).toMatchObject({
      rules: 'required',
      show: true,
    });

    await modalApi.open(project(), 'follow-up');
    expect(form.field('targetStatus')).toMatchObject({
      component: 'Select',
      label: '变更状态',
    });

    // 待跟进只能关闭：以「关闭项目」为标题并直接选中
    await modalApi.open(
      project({
        status: 'pending',
        statusTransitions: ['following', 'quoted', 'closed'],
      }),
      'follow-up',
      { ending: true },
    );
    expect(modal.api.setState).toHaveBeenLastCalledWith({ title: '关闭项目' });
    expect(form.options('targetStatus')).toEqual([
      { label: '已关闭', value: 'closed' },
    ]);
    expect(form.state.values.targetStatus).toBe('closed');
  });

  it('offers reopening for a terminal project and requires a reason only when reopening', async () => {
    const modalApi = await mount();
    await modalApi.open(
      project({ status: 'lost', statusTransitions: ['following'] }),
      'follow-up',
    );
    const target = form.field('targetStatus');
    expect(target.label).toBe('重开项目');
    expect(form.options('targetStatus')).toEqual([
      { label: '重开为「跟进中」', value: 'following' },
    ]);
    expect(container.textContent).toContain('项目已结束，可追加说明或重开');
    expect(form.resolved('reopenReason')).toMatchObject({ show: false });
    form.edit({ targetStatus: 'following' });
    expect(form.resolved('reopenReason')).toMatchObject({
      rules: 'required',
      show: true,
    });
  });

  it('keeps the draft on a revision conflict, retries with the same key and reloads the latest revision on request', async () => {
    const modalApi = await mount();
    await modalApi.open(project(), 'follow-up');
    form.edit({ content: '已沟通', outcome: '客户签约', targetStatus: 'won' });
    api.followUpApi.mockRejectedValue(revisionChanged);
    await confirm();
    expect(alertText()).toContain('项目已被他人更新');
    expect(modal.api.close).not.toHaveBeenCalled();
    expect(form.state.values.content).toBe('已沟通');

    await confirm();
    const keys = api.followUpApi.mock.calls.map(
      ([, input]) => input.requestKey,
    );
    expect(keys[1]).toBe(keys[0]);

    api.getProjectApi.mockResolvedValue(
      project({ revision: 6, status: 'won', statusTransitions: ['following'] }),
    );
    button(container, '载入最新修订').click();
    await flush();
    expect(api.getProjectApi).toHaveBeenCalledWith('project-1');
    expect(alertText()).toBe('');
    expect(form.state.values.targetStatus).toBeUndefined();
    expect(form.state.values.content).toBe('已沟通');
    expect(form.field('targetStatus').label).toBe('重开项目');
    expect(reloads).toHaveBeenCalledTimes(1);

    api.followUpApi.mockResolvedValue({});
    await confirm();
    const last = api.followUpApi.mock.calls.at(-1)?.[1];
    expect(last.expectedRevision).toBe(6);
    expect(last.requestKey).not.toBe(keys[0]);
    expect(last).not.toHaveProperty('targetStatus');
  });

  it('issues a new request key once the draft changes and offers no reload for non-conflict failures', async () => {
    const modalApi = await mount();
    await modalApi.open(project(), 'follow-up');
    form.edit({ content: '第一次' });
    api.followUpApi.mockRejectedValue(new Error('network'));
    await confirm();
    expect(alertText()).toContain('保存未确认');
    expect(container.textContent).not.toContain('载入最新修订');
    form.edit({ content: '修改后' });
    await confirm();
    const [first, second] = api.followUpApi.mock.calls.map(
      ([, input]) => input.requestKey,
    );
    expect(second).not.toBe(first);
  });
});

describe('operation modal scheme', () => {
  it('links the confirmed scheme with the customer confirmation note', async () => {
    const modalApi = await mount();
    await modalApi.open(project(), 'scheme');
    expect(modal.state.title).toBe('确认关联方案');
    expect(form.field('schemeCode').label).toBe('已确认方案编号');
    form.edit({ confirmationNote: '客户邮件确认', schemeCode: 'SC-6030' });
    api.linkSchemeApi.mockResolvedValue({});
    await confirm();
    expect(api.linkSchemeApi).toHaveBeenCalledWith('project-1', {
      confirmationNote: '客户邮件确认',
      expectedRevision: 5,
      requestKey: '00000000-0000-4000-8000-000000000001',
      schemeCode: 'SC-6030',
    });
    expect(schemes.getSchemeListApi).not.toHaveBeenCalled();
  });

  it('searches published schemes and previews the picked one before relinking', async () => {
    access.codes = new Set(['assets-renderings.read', 'schemes.read']);
    const modalApi = await mount();
    await modalApi.open(project({ schemeCode: 'SC-OLD' }), 'scheme');
    expect(modal.state.title).toBe('重新关联方案');
    expect(container.textContent).toContain('当前已关联 SC-OLD');
    expect(schemes.getSchemeListApi).toHaveBeenCalledWith({
      keyword: undefined,
      pageSize: 20,
      publishStatus: 'published',
    });
    expect(form.options('schemeCode')).toEqual([
      { label: 'SC-6030 · 六米展台', value: 'SC-6030' },
    ]);
    const props = form.field('schemeCode').componentProps as {
      onChange: (value: string) => Promise<void>;
      onSearch: (keyword: string) => void;
    };
    vi.useFakeTimers();
    props.onSearch('六米');
    props.onSearch('六米展');
    await vi.runAllTimersAsync();
    vi.useRealTimers();
    expect(schemes.getSchemeListApi).toHaveBeenCalledTimes(2);
    expect(schemes.getSchemeListApi).toHaveBeenLastCalledWith(
      expect.objectContaining({ keyword: '六米展' }),
    );
    await props.onChange('SC-6030');
    await flush();
    expect(schemes.listSchemeAssetsApi).toHaveBeenCalledWith(
      'SC-6030',
      'rendering',
    );
    const picked = container.querySelector('[data-test="picked-scheme"]');
    expect(picked?.textContent).toContain('六米展台');
    expect(picked?.textContent).toContain('SC-6030 · 6 × 3 m');
    expect(picked?.querySelector('img')?.getAttribute('src')).toBe(
      'https://s3.test/rendering/thumb',
    );
  });
});
