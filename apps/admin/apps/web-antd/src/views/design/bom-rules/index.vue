<script setup lang="ts">
import type { RuleSystem } from '#/api/core/design/bom-rules';

import { computed, onMounted, ref, shallowRef } from 'vue';

import { useAccess } from '@vben/access';
import { Page } from '@vben/common-ui';

import {
  Alert,
  Button,
  Card,
  Flex,
  message,
  Modal,
  Select,
  Spin,
} from 'ant-design-vue';

import { listRuleSystems, ruleApi } from '#/api/core/design/bom-rules';

import { editors } from './registry';
import RuleWorkspace from './RuleWorkspace.vue';

const { hasAccessByCodes } = useAccess();
const systems = shallowRef<RuleSystem[]>([]);
const selected = ref<string>();
const workspace = ref<InstanceType<typeof RuleWorkspace>>();
const loading = ref(false);
const failed = ref(false);
const system = computed(() =>
  systems.value.find((s) => s.id === selected.value),
);
const editor = computed(() =>
  editors.get(system.value?.productSystemCode ?? ''),
);
const conflict = computed(
  () =>
    systems.value.filter(
      (s) => s.productSystemCode === system.value?.productSystemCode,
    ).length > 1,
);
const options = computed(() =>
  systems.value.map((s) => ({ label: s.name, value: s.id })),
);

async function load() {
  loading.value = true;
  failed.value = false;
  try {
    systems.value = await listRuleSystems();
    const counts = new Map<string, number>();
    for (const item of systems.value) {
      counts.set(
        item.productSystemCode,
        (counts.get(item.productSystemCode) ?? 0) + 1,
      );
    }
    if (!system.value)
      selected.value = (
        systems.value.find(
          (s) =>
            (counts.get(s.productSystemCode) ?? 0) === 1 &&
            s.initialized &&
            s.capabilities.bomRules &&
            editors.has(s.productSystemCode),
        ) ?? systems.value[0]
      )?.id;
  } catch {
    failed.value = true;
  } finally {
    loading.value = false;
  }
}
onMounted(load);
function select(id: unknown) {
  if (typeof id !== 'string') return;
  if (workspace.value?.writing || id === selected.value) return;
  const change = () => {
    selected.value = id;
  };
  if (workspace.value?.dirty)
    Modal.confirm({ title: '放弃未保存修改并切换产品体系？', onOk: change });
  else change();
}
function initialize() {
  const current = system.value;
  if (!current) return;
  Modal.confirm({
    title: `初始化${current.name}的算量规则？`,
    content: '将使用默认配置创建首个生效版本，保留已有规则和草稿。',
    async onOk() {
      loading.value = true;
      try {
        await ruleApi(current.productSystemCode).initialize();
        message.success('算量规则已初始化');
        await load();
      } finally {
        loading.value = false;
      }
    },
  });
}
</script>
<template>
  <Page>
    <Card>
      <Spin :spinning="loading">
        <Flex vertical gap="middle">
          <Flex gap="small" align="center">
            产品体系
            <Select
              class="w-56"
              :value="selected"
              :options="options"
              :disabled="loading || workspace?.writing"
              @change="select"
            />
          </Flex>
          <Alert
            v-if="failed"
            type="error"
            message="产品体系加载失败"
            show-icon
          >
            <template #action>
              <Button @click="load">重新加载</Button>
            </template>
          </Alert>
          <template v-else-if="system">
            <Alert
              v-if="conflict"
              type="error"
              message="产品体系字典存在重复映射，请检查体系编码和别名。"
              show-icon
            />
            <Alert
              v-else-if="!system.capabilities.bomRules"
              type="info"
              message="当前产品体系暂不支持自动算量。"
              show-icon
            />
            <Alert
              v-else-if="!system.initialized"
              type="warning"
              message="当前产品体系的算量规则待初始化。"
              show-icon
            >
              <template #action>
                <Button
                  v-if="hasAccessByCodes(['design-bom-rules.publish'])"
                  :loading="loading"
                  @click="initialize"
                >
                  初始化规则
                </Button>
              </template>
            </Alert>
            <Alert
              v-else-if="!editor"
              type="info"
              message="当前页面暂不支持编辑该产品体系。"
              show-icon
            />
            <RuleWorkspace
              v-else
              :key="system.id"
              ref="workspace"
              :system="system"
              :editor="editor"
            />
          </template>
          <Alert
            v-else-if="!loading"
            type="info"
            message="暂无启用的产品体系。"
            show-icon
          />
        </Flex>
      </Spin>
    </Card>
  </Page>
</template>
