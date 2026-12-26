<script setup lang="ts">
import type { CsAgent } from '#/api/core/customer-service';

import { ref } from 'vue';

import { useVbenModal } from '@vben/common-ui';

import { message } from 'ant-design-vue';

import { useVbenForm, z } from '#/adapter/form';
import {
  listAgentsApi,
  transferConversationApi,
} from '#/api/core/customer-service';

const emit = defineEmits<{ done: [] }>();
const QUEUE = '__queue__';

const conversationId = ref('');
const [Form, formApi] = useVbenForm<{ target: string; reason: string }>({
  layout: 'vertical',
  showDefaultActions: false,
  wrapperClass: 'grid-cols-1',
  handleSubmit: submit,
  schema: [
    {
      component: 'Select',
      fieldName: 'target',
      label: '改派给',
      defaultValue: QUEUE,
      rules: 'selectRequired',
      componentProps: {
        showSearch: true,
        optionFilterProp: 'label',
        options: agentOptions([]),
      },
    },
    {
      component: 'Textarea',
      fieldName: 'reason',
      label: '原因（仅后台可见）',
      rules: z.string().trim().min(1, '请填写改派原因').max(500),
      componentProps: { maxlength: 500, rows: 3, showCount: true },
    },
  ],
});

function agentOptions(agents: CsAgent[]) {
  return [
    { label: '退回队列', value: QUEUE },
    ...agents.map((agent) => ({
      label: `${agent.displayName}（${agent.online ? '在线' : '离线'} · 接待 ${agent.activeCount}）`,
      value: agent.adminId,
    })),
  ];
}

const [Modal, modalApi] = useVbenModal({
  title: '改派会话',
  async onConfirm() {
    await formApi.validateAndSubmitForm();
  },
});

async function submit({ target, reason }: { target: string; reason: string }) {
  modalApi.setState({ confirmLoading: true });
  try {
    await transferConversationApi(conversationId.value, {
      adminId: target === QUEUE ? null : target,
      reason: reason.trim(),
    });
    message.success('已改派');
    emit('done');
    modalApi.close();
  } finally {
    modalApi.setState({ confirmLoading: false });
  }
}

let request = 0;
async function open(id: string, currentAgentId: null | string) {
  const current = ++request;
  conversationId.value = id;
  modalApi.open();
  await formApi.resetForm();
  formApi.updateSchema([
    { fieldName: 'target', componentProps: { options: agentOptions([]) } },
  ]);
  const list = await listAgentsApi();
  if (current !== request) return;
  formApi.updateSchema([
    {
      fieldName: 'target',
      componentProps: {
        options: agentOptions(
          list.filter((agent) => agent.adminId !== currentAgentId),
        ),
      },
    },
  ]);
}

defineExpose({ open });
</script>

<template>
  <Modal>
    <Form />
  </Modal>
</template>
