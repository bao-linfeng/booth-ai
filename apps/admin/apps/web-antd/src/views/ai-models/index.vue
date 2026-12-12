<script setup lang="ts">
import type {
  AiModelRecord,
  AiProtocol,
  AiProviderRecord,
  BoothConceptJobRecord,
  PurposeAssignment,
} from '#/api/core/ai-models';

import { onMounted, ref } from 'vue';

import { Page } from '@vben/common-ui';
import { formatDateTime } from '@vben/utils';

import { Button, message, Modal, Table, TabPane, Tabs, Tag } from 'ant-design-vue';

import { useVbenVxeGrid } from '#/adapter/vxe-table';
import {
  deleteAiModelApi,
  deleteAiProviderApi,
  getAiModelAssignmentsApi,
  getBoothConceptJobsApi,
  getAiProtocolsApi,
  refreshAiProviderCatalogApi,
} from '#/api/core/ai-models';

import ArtworkSettingsPanel from './components/ArtworkSettingsPanel.vue';
import AssignmentPanel from './components/AssignmentPanel.vue';
import ModelFormModal from './components/ModelFormModal.vue';
import ProviderFormModal from './components/ProviderFormModal.vue';
import ProviderModelsTable from './components/ProviderModelsTable.vue';
import ThemeSettingsPanel from './components/ThemeSettingsPanel.vue';
import { discoveryErrorMessage } from './discovery-error';
import { createProviderGridOptions } from './options';

const protocols = ref<AiProtocol[]>([]);
const providers = ref<AiProviderRecord[]>([]);
const assignments = ref<PurposeAssignment[]>([]);
const boothConceptJobs = ref<BoothConceptJobRecord[]>([]);
const activeTab = ref('providers');
const refreshingIds = ref(new Set<string>());

const [Grid, gridApi] = useVbenVxeGrid({
  gridOptions: createProviderGridOptions((items) => {
    providers.value = items;
  }),
});

const providerModalRef = ref<InstanceType<typeof ProviderFormModal>>();
const modelModalRef = ref<InstanceType<typeof ModelFormModal>>();

function protocolLabel(id: string) {
  return protocols.value.find((item) => item.id === id)?.label ?? id;
}

async function loadAssignments() {
  assignments.value = await getAiModelAssignmentsApi();
}

async function loadBoothConceptJobs() {
  boothConceptJobs.value = await getBoothConceptJobsApi();
}

async function reload() {
  await Promise.all([gridApi.reload(), loadAssignments()]);
}

async function refreshCatalog(provider: AiProviderRecord) {
  refreshingIds.value = new Set([...refreshingIds.value, provider.id]);
  try {
    const { models } = await refreshAiProviderCatalogApi(provider.id);
    message.success(
      `「${provider.name}」模型目录已更新，共 ${models.length} 个`,
    );
    await gridApi.reload();
  } catch (error) {
    message.error(discoveryErrorMessage(error));
  } finally {
    const next = new Set(refreshingIds.value);
    next.delete(provider.id);
    refreshingIds.value = next;
  }
}

function confirmDeleteProvider(provider: AiProviderRecord) {
  Modal.confirm({
    title: `删除供应商「${provider.name}」？`,
    content: '只能删除没有模型的供应商；已保存的密钥会一并删除。',
    okType: 'danger',
    onOk: async () => {
      await deleteAiProviderApi(provider.id);
      message.success('供应商已删除');
      await reload();
    },
  });
}

function confirmDeleteModel(model: AiModelRecord) {
  Modal.confirm({
    title: `删除模型「${model.model}」？`,
    content:
      model.purposes.length > 0
        ? '该模型仍被用途使用，需先在「用途分配」中移除。'
        : '删除后不可恢复。',
    okType: 'danger',
    onOk: async () => {
      await deleteAiModelApi(model.id);
      message.success('模型已删除');
      await reload();
    },
  });
}

onMounted(async () => {
  protocols.value = await getAiProtocolsApi();
  await loadAssignments();
  await loadBoothConceptJobs();
});
</script>

<template>
  <Page auto-content-height>
    <Tabs v-model:active-key="activeTab" class="ai-model-tabs h-full">
      <TabPane key="providers" tab="供应商与模型" class="h-full">
        <Grid>
          <template #toolbar-actions>
            <Button
              type="primary"
              :disabled="!protocols.length"
              @click="providerModalRef?.open()"
              v-access:code="['ai-models.provider-create']"
            >
              新建供应商
            </Button>
          </template>
          <template #protocol="{ row }">
            {{ protocolLabel(row.protocol) }}
          </template>
          <template #credential="{ row }">
            <Tag :color="row.credentialConfigured ? 'success' : 'warning'">
              {{ row.credentialConfigured ? '已配置' : '缺少' }}
            </Tag>
          </template>
          <template #enabled="{ row }">
            <Tag :color="row.enabled ? 'success' : 'default'">
              {{ row.enabled ? '启用' : '停用' }}
            </Tag>
          </template>
          <template #modelCount="{ row }">{{ row.models.length }}</template>
          <template #catalog="{ row }">
            <span v-if="row.catalogRefreshedAt">
              {{ row.modelCatalog.length }} 个 ·
              {{ formatDateTime(row.catalogRefreshedAt) }}
            </span>
            <span v-else class="text-xs text-muted-foreground">未刷新</span>
          </template>
          <template #actions="{ row }">
            <Button
              type="link"
              size="small"
              :loading="refreshingIds.has(row.id)"
              :disabled="!row.credentialConfigured"
              @click="refreshCatalog(row)"
              v-access:code="['ai-models.discover']"
            >
              刷新模型
            </Button>
            <Button
              v-access:code="['ai-models.model-create']"
              type="link"
              size="small"
              @click="modelModalRef?.open(row)"
            >
              添加模型
            </Button>
            <Button
              type="link"
              size="small"
              @click="providerModalRef?.open(row)"
              v-access:code="['ai-models.provider-update']"
            >
              编辑
            </Button>
            <Button
              type="link"
              size="small"
              danger
              @click="confirmDeleteProvider(row)"
              v-access:code="['ai-models.provider-delete']"
            >
              删除
            </Button>
          </template>
          <template #models="{ row }">
            <ProviderModelsTable
              :provider="row"
              :protocols="protocols"
              @edit="modelModalRef?.open(row, $event)"
              @delete="confirmDeleteModel"
            />
          </template>
        </Grid>
      </TabPane>
      <TabPane key="assignments" tab="用途分配" class="h-full overflow-y-auto">
        <AssignmentPanel
          :assignments="assignments"
          :protocols="protocols"
          :providers="providers"
          @reload="reload"
        />
      </TabPane>
      <TabPane key="fs62-concepts" tab="FS62 概念任务" class="h-full overflow-y-auto">
        <div class="rounded-lg border bg-card p-4">
          <div class="mb-4 flex items-center justify-between">
            <div>
              <h2 class="m-0 text-base font-semibold">FS62 概念方案任务</h2>
              <p class="mb-0 mt-1 text-xs text-muted-foreground">仅展示任务摘要和状态；不显示参考图内容或供应商凭证。</p>
            </div>
            <Button @click="loadBoothConceptJobs">刷新</Button>
          </div>
          <Table
            :data-source="boothConceptJobs"
            :pagination="{ pageSize: 20 }"
            row-key="jobId"
            :columns="[
              { title: '任务 ID', dataIndex: 'jobId', key: 'jobId' },
              { title: '用户 ID', dataIndex: 'userId', key: 'userId' },
              { title: '面积', dataIndex: ['input', 'area'], key: 'area' },
              { title: '图片/单价', key: 'charge' },
              { title: '已选参考图', dataIndex: 'selectedAssetId', key: 'selectedAssetId' },
              { title: '积分对账', dataIndex: 'creditIssue', key: 'creditIssue' },
              { title: '需求/参考图', key: 'input' },
              { title: '状态', dataIndex: 'status', key: 'status' },
              { title: '创建时间', dataIndex: 'createdAt', key: 'createdAt' },
            ]"
          >
            <template #bodyCell="{ column, text, record }">
              <Tag v-if="column.key === 'status'" color="blue">{{ text }}</Tag>
              <span v-else-if="column.key === 'charge'">{{ record.usableCount }}/{{ record.requestedCount }} · {{ record.unitCredits ?? '—' }} 积分/张</span>
              <span v-else-if="column.key === 'input'">{{ record.input.hasDescription ? '有文字需求' : '仅参考图' }}{{ record.input.hasReference ? ' · 有参考图' : '' }}</span>
              <span v-else-if="column.key === 'createdAt'">{{ formatDateTime(text) }}</span>
              <span v-else>{{ text }}</span>
            </template>
          </Table>
        </div>
      </TabPane>
      <TabPane
        key="theme-settings"
        tab="换主题设置"
        class="h-full overflow-y-auto"
      >
        <ThemeSettingsPanel v-if="activeTab === 'theme-settings'" />
      </TabPane>
      <TabPane
        key="artwork-settings"
        tab="四向图设置"
        class="h-full overflow-y-auto"
      >
        <ArtworkSettingsPanel v-if="activeTab === 'artwork-settings'" />
      </TabPane>
    </Tabs>
    <ProviderFormModal
      ref="providerModalRef"
      :protocols="protocols"
      @reload="reload"
    />
    <ModelFormModal
      ref="modelModalRef"
      :protocols="protocols"
      @reload="reload"
    />
  </Page>
</template>

<style scoped>
.ai-model-tabs :deep(.ant-tabs-content) {
  height: 100%;
}
</style>
