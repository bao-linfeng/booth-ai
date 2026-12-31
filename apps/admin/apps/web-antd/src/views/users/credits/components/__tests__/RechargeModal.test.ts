import type { RechargeParams } from '#/api/core/credits';

import { createApp, nextTick } from 'vue';

import { afterEach, expect, it, vi } from 'vitest';

import RechargeModal from '../RechargeModal.vue';

const { form, modal } = await vi.hoisted(async () => {
  const { createFakeForm, createFakeModal } =
    await import('#/views/projects/__tests__/fake-vben');
  return { form: createFakeForm(), modal: createFakeModal() };
});
const api = vi.hoisted(() => ({
  rechargeCreditApi: vi.fn(),
  findRechargeApi: vi.fn(),
}));
const account = vi.hoisted(() => ({ userInfo: { userId: 'operator-1' } }));
vi.mock('@vben/stores', () => ({ useUserStore: () => account }));
vi.mock('@vben/common-ui', () => ({ useVbenModal: modal.useVbenModal }));
vi.mock('@vben/utils', () => ({ debounce: (fn: unknown) => fn }));
vi.mock('#/adapter/form', async () => {
  const { z } =
    await vi.importActual<typeof import('@vben/common-ui')>('@vben/common-ui');
  return { useVbenForm: form.useVbenForm, z };
});
vi.mock('#/api/core/credits', () => api);
vi.mock('#/api/core/user-manage', () => ({
  getUserListApi: async () => ({ data: [] }),
}));
vi.mock('ant-design-vue', async () => {
  const { fakeAntd } = await import('#/views/projects/__tests__/fake-vben');
  return fakeAntd();
});

function open(operator = 'operator-1') {
  account.userInfo.userId = operator;
  const root = document.createElement('div');
  const app = createApp(RechargeModal);
  (app.mount(root) as unknown as { open: () => void }).open();
  return { root, close: () => app.unmount() };
}

afterEach(() => {
  sessionStorage.clear();
  vi.clearAllMocks();
});

it('rejects invalid text without creating a pending charge or sending a request', async () => {
  const view = open();
  for (const amount of [
    '',
    '-3',
    '0',
    '2.6',
    '2147483648',
    '1e2',
    '1.0000000000000001',
  ]) {
    form.edit({ userId: 'buyer', amount });
    await modal.confirm();
    expect(api.rechargeCreditApi).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('booth:recharge:operator-1')).toBeNull();
  }
  view.close();
});

it.each([1, 2_147_483_647])(
  'submits the exact boundary value %i',
  async (amount) => {
    const view = open();
    const payload = { userId: 'buyer', amount };
    api.rechargeCreditApi.mockResolvedValueOnce({
      ...payload,
      operatorId: 'operator-1',
    });
    form.edit({ ...payload, amount: String(amount) });
    await modal.confirm();
    expect(api.rechargeCreditApi).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining(payload),
    );
    view.close();
  },
);

it('checks a lost receipt after refresh without charging, isolates operators and requires a new action for a second charge', async () => {
  const data = { userId: 'buyer', amount: 25, note: '活动' };
  const receipt = { ...data, id: 'tx-1', operatorId: 'operator-1' };
  api.rechargeCreditApi
    .mockRejectedValueOnce(new Error('lost'))
    .mockResolvedValueOnce({ ...receipt, id: 'tx-2' });
  api.findRechargeApi.mockResolvedValueOnce(receipt);
  const first = open();
  form.edit({ ...data, amount: '25' });
  await modal.confirm();
  const original = api.rechargeCreditApi.mock.calls[0]?.[0] as RechargeParams;
  first.close();
  const other = open('operator-2');
  await nextTick();
  expect(modal.state.title).toBe('充值积分');
  expect(other.root.textContent).not.toContain('buyer');
  other.close();
  const restored = open();
  await nextTick();
  expect(modal.state.title).toBe('核对上次充值');
  expect(restored.root.textContent).toContain('25 积分');
  await modal.confirm();
  expect(api.findRechargeApi).toHaveBeenCalledWith(original.requestKey);
  expect(restored.root.textContent).toContain('tx-1');
  await modal.confirm();
  expect(api.rechargeCreditApi).toHaveBeenCalledTimes(1);
  form.edit({ ...data, amount: '25' });
  await modal.confirm();
  expect(api.rechargeCreditApi).toHaveBeenCalledTimes(2);
  expect(api.rechargeCreditApi.mock.calls[1]?.[0].requestKey).not.toBe(
    original.requestKey,
  );
  restored.close();
});

it('replays the exact original payload only after a lookup with no result and explicit confirmation', async () => {
  api.rechargeCreditApi
    .mockRejectedValueOnce(new Error('lost'))
    .mockResolvedValueOnce({
      userId: 'buyer',
      amount: 25,
      operatorId: 'operator-1',
    });
  api.findRechargeApi.mockResolvedValueOnce(null);
  const first = open();
  form.edit({ userId: 'buyer', amount: '25', note: '活动' });
  await modal.confirm();
  first.close();
  const restored = open();
  await modal.confirm();
  expect(api.rechargeCreditApi).toHaveBeenCalledTimes(1);
  await modal.confirm();
  expect(api.rechargeCreditApi.mock.calls[1]).toEqual(
    api.rechargeCreditApi.mock.calls[0],
  );
  restored.close();
});
