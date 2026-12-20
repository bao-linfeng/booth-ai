<script setup lang="ts">
import type { PromptTemplate } from '#/api/core/prompt-templates';

import { onMounted, ref } from 'vue';

import { Page } from '@vben/common-ui';

import { Button, message, Tag, Tooltip } from 'ant-design-vue';

import { useVbenVxeGrid } from '#/adapter/vxe-table';
import { updatePromptTemplateApi } from '#/api/core/prompt-templates';
import { getSchemeOptionsApi } from '#/api/core/schemes';

import PromptTemplateFormModal from './components/PromptTemplateFormModal.vue';
import { createFormOptions, createGridOptions } from './options';

const formOptions = createFormOptions();
const gridOptions = createGridOptions();
const [Grid, gridApi] = useVbenVxeGrid({ formOptions, gridOptions });

const optionLabels = ref<Record<string, string>>({});

async function fetchOptions() {
  try {
    const res = await getSchemeOptionsApi();
    optionLabels.value = Object.fromEntries(
      [...(res.industry || []), ...(res.style || [])].map((o) => [
        o.id,
        o.label,
      ]),
    );
    gridApi.formApi.updateSchema([
      {
        fieldName: 'industryId',
        componentProps: {
          options: (res.industry || []).map((o) => ({
            label: o.label,
            value: o.id,
          })),
        },
      },
      {
        fieldName: 'styleId',
        componentProps: {
          options: (res.style || []).map((o) => ({
            label: o.label,
            value: o.id,
          })),
        },
      },
    ]);
  } catch (error) {
    console.error('Failed to load options', error);
  }
}

onMounted(() => {
  fetchOptions();
});

const formModalRef = ref<InstanceType<typeof PromptTemplateFormModal>>();

function handleCreate() {
  formModalRef.value?.open();
}

function handleEdit(row: PromptTemplate) {
  formModalRef.value?.open(row);
}

function handlePreview(row: PromptTemplate) {
  formModalRef.value?.open(row, 'preview');
}

function onReload() {
  gridApi.reload();
}

async function handleToggle(row: PromptTemplate) {
  try {
    await updatePromptTemplateApi(row.id, {
      enabled: !row.enabled,
      expectedRevision: row.revision,
    });
    message.success(row.enabled ? '已停用' : '已启用');
    gridApi.reload();
  } catch {
    message.error(
      '操作失败：请检查变量和适用范围；同一范围只能启用一份模板，版本冲突请刷新后重试',
    );
  }
}
</script>
<template>
  <Page auto-content-height>
    <Grid>
      <template #toolbar-actions>
        <Button
          v-access:code="['prompts.create']"
          type="primary"
          @click="handleCreate"
        >
          新建模板
        </Button>
      </template>

      <!-- 列插槽 -->
      <template #purpose="{ row }">
        <Tag
          class="!mr-0"
          :color="
            row.purpose === 'scheme_theme'
              ? 'blue'
              : row.purpose === 'match_parse'
                ? 'green'
                : row.purpose === 'design_concept' ||
                    row.purpose === 'design_layout'
                  ? 'purple'
                  : row.purpose === 'design_background'
                    ? 'cyan'
                    : 'orange'
          "
        >
          {{
            row.purpose === 'scheme_theme'
              ? 'AI 换主题'
              : row.purpose === 'match_parse'
                ? '方案匹配 · 需求解析'
                : row.purpose === 'design_concept'
                  ? '展台设计 · 概念图生成'
                  : row.purpose === 'design_layout'
                    ? '展台设计 · 参考图平面识图'
                    : row.purpose === 'design_background'
                      ? '展台设计 · 背景图'
                      : 'AI 四向图'
          }}
        </Tag>
      </template>

      <template #industryId="{ row }">
        <span v-if="row.industryId">{{
          optionLabels[row.industryId] ?? row.industryId
        }}</span>
        <span v-else class="text-muted-foreground">通用</span>
      </template>

      <template #styleId="{ row }">
        <span v-if="row.styleId">{{
          optionLabels[row.styleId] ?? row.styleId
        }}</span>
        <span v-else class="text-muted-foreground">通用</span>
      </template>

      <template #bodyPreview="{ row }">
        <span class="text-xs font-mono">
          {{ row.body?.slice(0, 60) }}{{ row.body?.length > 60 ? '...' : '' }}
        </span>
      </template>

      <template #enabled="{ row }">
        <Tag :color="row.enabled ? 'green' : 'default'">
          {{ row.enabled ? '启用' : '停用' }}
        </Tag>
      </template>

      <template #action="{ row }">
        <Tooltip title="预览">
          <Button
            aria-label="预览"
            v-access:code="['prompts.preview']"
            type="link"
            size="small"
            @click="handlePreview(row)"
          >
            <span class="icon-[lucide--eye]" aria-hidden="true"></span>
          </Button>
        </Tooltip>
        <Tooltip title="编辑">
          <Button
            v-access:code="['prompts.update']"
            aria-label="编辑"
            type="link"
            size="small"
            @click="handleEdit(row)"
          >
            <span aria-hidden="true" class="icon-[lucide--pencil]"></span>
          </Button>
        </Tooltip>
        <Tooltip title="启用" v-if="!row.enabled">
          <Button
            v-access:code="['prompts.enable']"
            aria-label="启用"
            type="link"
            size="small"
            @click="handleToggle(row)"
          >
            <span aria-hidden="true" class="icon-[lucide--toggle-left]"></span>
          </Button>
        </Tooltip>
        <Tooltip title="停用" v-else>
          <Button
            v-access:code="['prompts.disable']"
            aria-label="停用"
            type="link"
            danger
            size="small"
            @click="handleToggle(row)"
          >
            <span aria-hidden="true" class="icon-[lucide--toggle-right]"></span>
          </Button>
        </Tooltip>
      </template>
    </Grid>

    <PromptTemplateFormModal ref="formModalRef" @reload="onReload" />
  </Page>
</template>
