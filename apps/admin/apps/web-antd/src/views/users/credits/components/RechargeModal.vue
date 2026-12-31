<script setup lang="ts">
import type { CreditTransaction, RechargeParams } from '#/api/core/credits';

import { computed, ref, watch } from 'vue';

import { useVbenModal } from '@vben/common-ui';
import { useUserStore } from '@vben/stores';
import { debounce } from '@vben/utils';

import { Alert, message } from 'ant-design-vue';

import { useVbenForm, z } from '#/adapter/form';
import { findRechargeApi, rechargeCreditApi } from '#/api/core/credits';
import { getUserListApi } from '#/api/core/user-manage';
import { randomUuid } from '#/utils/random-uuid';

const emit = defineEmits(['reload']);

const userOptions = ref<{ value: string; label: string }[]>([]);
const userFetching = ref(false);
const userStore = useUserStore();
const operator = computed(() => userStore.userInfo?.userId);
const storageKey = (id: string) => `booth:recharge:${id}`;
const pending = ref<RechargeParams>();
const receipt = ref<CreditTransaction>();
const retry = ref(false);
const busy = ref(false);

const fetchUsers = async (username?: string) => {
  userFetching.value = true;
  try {
    const res = await getUserListApi({ page: 1, pageSize: 50, username });
    userOptions.value = res.data.map((u) => ({
      value: u.id,
      label: u.nickname ? `${u.nickname}（${u.username}）` : u.username,
    }));
  } catch {
    message.error('读取用户失败，请重新搜索');
  } finally {
    userFetching.value = false;
  }
};

const debouncedFetchUsers = debounce(fetchUsers, 300);

function setAction() {
  if (receipt.value) {
    modalApi.setState({ title: '充值已入账', confirmText: '再充一笔' });
  } else if (pending.value) {
    modalApi.setState({
      title: '核对上次充值',
      confirmText: retry.value ? '按原请求补交' : '核对上次充值',
    });
  } else {
    modalApi.setState({ title: '充值积分', confirmText: '确认充值' });
  }
}

async function processRecharge(payload: RechargeParams, lookup: boolean) {
  const id = operator.value;
  if (!id || busy.value) return;
  busy.value = true;
  modalApi.setState({ confirmLoading: true });
  try {
    if (!lookup) {
      try {
        sessionStorage.setItem(storageKey(id), JSON.stringify(payload));
      } catch {
        message.error(
          '无法保存充值请求，本次未提交。请允许浏览器使用会话存储。',
        );
        return;
      }
      pending.value = payload;
      retry.value = false;
    }
    const result = lookup
      ? await findRechargeApi(payload.requestKey)
      : await rechargeCreditApi(payload);
    if (id !== operator.value) return;
    if (!result) {
      retry.value = true;
      return;
    }
    if (
      result.userId !== payload.userId ||
      result.amount !== payload.amount ||
      result.operatorId !== id
    ) {
      message.error('返回流水与本次请求不一致，请核对积分流水');
      return;
    }
    sessionStorage.removeItem(storageKey(id));
    pending.value = undefined;
    receipt.value = result;
    emit('reload');
    message.success('充值已入账');
  } catch (error) {
    if (id !== operator.value) return;
    const reason = (
      error as { response?: { data?: { error?: { reason?: string } } } }
    )?.response?.data?.error?.reason;
    if (
      !lookup &&
      (reason === 'USER_NOT_FOUND' || reason === 'INVALID_AMOUNT')
    ) {
      sessionStorage.removeItem(storageKey(id));
      pending.value = undefined;
      message.error('充值未入账，请重新选择用户并核对额度');
      return;
    }
    message.error('充值结果未确认，请核对上次充值');
  } finally {
    busy.value = false;
    setAction();
    modalApi.setState({ confirmLoading: false });
  }
}

// 保留原始文本，避免 InputNumber 在失焦时取整或截断到边界值。
const amountHint = '请输入 1 到 2147483647 之间的整数';
const amountRule = z
  .string({ error: amountHint })
  .regex(/^\d+$/, amountHint)
  .refine(
    (value) => Number(value) >= 1 && Number(value) <= 2_147_483_647,
    amountHint,
  );

const [RechargeForm, formApi] = useVbenForm({
  handleSubmit: async (values) => {
    if (busy.value || pending.value || receipt.value || !operator.value) return;
    const amount = amountRule.safeParse(values.amount);
    if (!amount.success) return;
    await processRecharge(
      {
        requestKey: randomUuid(),
        userId: String(values.userId),
        amount: Number(amount.data),
        note: values.note,
      },
      false,
    );
  },
  schema: [
    {
      component: 'Select',
      fieldName: 'userId',
      label: '用户',
      rules: 'required',
      componentProps: {
        allowClear: true,
        showSearch: true,
        filterOption: false,
        placeholder: '搜索用户名',
        options: userOptions,
        loading: userFetching,
        onSearch: (val: string) => debouncedFetchUsers(val),
        onFocus: () => {
          if (userOptions.value.length === 0) fetchUsers();
        },
        class: 'w-full',
      },
    },
    {
      component: 'Input',
      fieldName: 'amount',
      label: '充值额度',
      rules: amountRule,
      componentProps: {
        inputmode: 'numeric',
        placeholder: amountHint,
        class: 'w-full',
      },
    },
    {
      component: 'Textarea',
      fieldName: 'note',
      label: '备注',
      componentProps: { placeholder: '选填', rows: 3 },
    },
  ],
  showDefaultActions: false,
  wrapperClass: 'grid-cols-1',
});

const [Modal, modalApi] = useVbenModal({
  onConfirm: async () => {
    if (busy.value) return;
    if (receipt.value) {
      startNew();
    } else if (pending.value) {
      await processRecharge(pending.value, !retry.value);
    } else {
      await formApi.validateAndSubmitForm();
    }
  },
  onCancel: () => {
    modalApi.close();
  },
  title: '充值积分',
});

function startNew() {
  receipt.value = undefined;
  retry.value = false;
  setAction();
  void formApi.resetForm();
  void fetchUsers();
}

function restorePending() {
  if (!operator.value) return;
  const raw = sessionStorage.getItem(storageKey(operator.value));
  const saved = raw ? JSON.parse(raw) : undefined;
  if (
    raw &&
    (!saved?.requestKey || !saved.userId || !Number.isInteger(saved.amount))
  )
    throw new Error('待核对的充值记录格式无效');
  pending.value = saved;
}

watch(
  operator,
  () => {
    modalApi.close();
    pending.value = undefined;
    receipt.value = undefined;
    retry.value = false;
    userOptions.value = [];
    try {
      restorePending();
    } catch {
      // 打开弹窗时再次读取并展示错误。
    }
  },
  { immediate: true },
);

function open() {
  if (busy.value || !operator.value) return;
  try {
    restorePending();
  } catch {
    message.error('无法读取上次充值请求，请先核对积分流水');
    return;
  }
  modalApi.open();
  if (pending.value) {
    retry.value = false;
    setAction();
  } else startNew();
}

defineExpose({ open, hasPending: computed(() => !!pending.value) });
</script>

<template>
  <Modal class="w-120">
    <div v-if="receipt" class="space-y-2">
      <Alert
        show-icon
        type="success"
        :message="`${receipt.username || receipt.userId} 已入账 ${receipt.amount} 积分`"
      />
      <p class="text-muted-foreground">流水号 {{ receipt.id }}</p>
      <p>“再充一笔”会打开新的充值表单。</p>
    </div>
    <div v-else-if="pending" class="space-y-2">
      <Alert
        show-icon
        type="warning"
        :message="
          retry
            ? '暂未查到流水。补交将使用原请求，已入账时不会重复充值。'
            : '上次结果未确认。核对只查询流水，不会发起充值。'
        "
      />
      <p>用户 ID {{ pending.userId }}</p>
      <p>充值 {{ pending.amount }} 积分</p>
      <p v-if="pending.note">备注 {{ pending.note }}</p>
    </div>
    <RechargeForm v-show="!pending && !receipt" />
  </Modal>
</template>
