<script setup lang="ts">
import type { BackgroundJobDetail } from '#/api/core/design/background-jobs';
import type { DesignBomVersion } from '#/api/core/design/bom';
import type { DesignConceptJobDetail } from '#/api/core/design/concept-jobs';
import type { DesignModelJob } from '#/api/core/design/model-jobs';
import type { DesignDetail } from '#/api/core/design/records';
import type { Project } from '#/api/core/projects';

import { computed, ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import { useAccess } from '@vben/access';
import { Page } from '@vben/common-ui';
import { formatDateTime } from '@vben/utils';

import {
  Alert,
  Button,
  Card,
  Descriptions,
  DescriptionsItem,
  Empty,
  Image,
  Pagination,
  Spin,
  TabPane,
  Tabs,
} from 'ant-design-vue';

import { getBackgroundJobAdminApi } from '#/api/core/design/background-jobs';
import { listDesignBomVersionsApi } from '#/api/core/design/bom';
import { getDesignConceptJobDetailApi } from '#/api/core/design/concept-jobs';
import {
  getDesignModelJobApi,
  listDesignModelJobsApi,
} from '#/api/core/design/model-jobs';
import { getDesign } from '#/api/core/design/records';
import {
  listProjectsApi,
  statusLabels as projectStatusLabels,
} from '#/api/core/projects';

import DesignBomDetailModal from '../bom/components/DesignBomDetailModal.vue';
import DesignModelViewer from '../model-jobs/components/DesignModelViewer.vue';
import ArtworkPreview from './ArtworkPreview.vue';
import DesignStatusTag from './DesignStatusTag.vue';
import LayoutPreview from './LayoutPreview.vue';
import PromoteDesign from './PromoteDesign.vue';

const { hasAccessByCodes } = useAccess();
const canReadBom = computed(() => hasAccessByCodes(['design-bom.read']));
const canViewConcept = computed(() =>
  hasAccessByCodes(['design-concepts.detail']),
);
const canViewBackground = computed(() =>
  hasAccessByCodes(['design-backgrounds.detail']),
);
const canReadModels = computed(() =>
  hasAccessByCodes(['design-model-jobs.read']),
);
const canViewModel = computed(() =>
  hasAccessByCodes(['design-model-jobs.detail']),
);
const route = useRoute();
const router = useRouter();
const canReadProjects = computed(() => hasAccessByCodes(['projects.read']));
const projects = shallowRef<Project[]>([]);
const design = shallowRef<DesignDetail>();
const loading = ref(false);
const tab = ref('info');
const page = ref(1);
const total = ref(0);
const pageSize = 10;
const concept = shallowRef<DesignConceptJobDetail>();
const artwork = shallowRef<BackgroundJobDetail>();
const versions = shallowRef<DesignBomVersion[]>([]);
const models = shallowRef<DesignModelJob[]>([]);
const model = shallowRef<DesignModelJob>();
const selected = ref('');
const bomModal = ref<InstanceType<typeof DesignBomDetailModal>>();
const busy = ref(false);
const failed = ref(false);
const previewBusy = ref(false);
const previewFailed = ref(false);
const refresh = ref(0);
const statusLabels: Record<string, string> = {
  pending: '待处理',
  queued: '排队中',
  running: '生成中',
  succeeded: '成功',
  failed: '失败',
};
watch(
  [() => route.params.designId, refresh],
  async ([id], _, cleanup) => {
    let current = true;
    cleanup(() => {
      current = false;
    });
    design.value = undefined;
    tab.value = 'info';
    if (typeof id !== 'string') return;
    loading.value = true;
    try {
      const value = await getDesign(id);
      if (current) design.value = value;
    } catch {
      // 请求层已提示，保留重试入口。
    } finally {
      if (current) loading.value = false;
    }
  },
  { immediate: true },
);
watch(
  tab,
  () => {
    page.value = 1;
  },
  { flush: 'sync' },
);
watch(
  [
    design,
    tab,
    page,
    canReadBom,
    canReadProjects,
    canViewConcept,
    canViewBackground,
    canReadModels,
    canViewModel,
  ],
  async ([record, key, num, allowed], _, cleanup) => {
    let current = true;
    cleanup(() => {
      current = false;
    });
    busy.value = false;
    failed.value = false;
    total.value = 0;
    selected.value = '';
    models.value = [];
    versions.value = [];
    projects.value = [];
    concept.value = undefined;
    artwork.value = undefined;
    if (!record) return;
    const params = { designId: record.designId, page: num, pageSize };
    busy.value = true;
    try {
      if (key === 'concept' && canViewConcept.value && record.conceptJobId) {
        const result = await getDesignConceptJobDetailApi(record.conceptJobId);
        if (current) concept.value = result;
      } else if (
        key === 'artwork' &&
        canViewBackground.value &&
        record.backgroundJobId &&
        record.artwork?.source !== 'official'
      ) {
        const result = await getBackgroundJobAdminApi(record.backgroundJobId);
        if (current) artwork.value = result;
      } else if (key === 'projects' && canReadProjects.value) {
        const result = await listProjectsApi({
          ...params,
          sourceType: 'design_quote',
        });
        if (current) {
          projects.value = result.items;
          total.value = result.total;
        }
      } else if (key === 'bom' && allowed) {
        const result = await listDesignBomVersionsApi(params);
        if (current) {
          versions.value = result.items;
          total.value = result.total;
        }
      } else if (
        canReadModels.value &&
        (key === 'structure' || key === 'model')
      ) {
        const result = await listDesignModelJobsApi({
          ...params,
          modelType: key === 'structure' ? 'structure' : 'full',
        });
        if (current) {
          models.value = result.items;
          total.value = result.total;
          if (canViewModel.value) {
            selected.value =
              result.items.find((item) => item.status === 'succeeded')?.id ??
              '';
          }
        }
      }
    } catch {
      if (current) failed.value = true;
    } finally {
      if (current) busy.value = false;
    }
  },
);
watch(selected, async (id, _, cleanup) => {
  let current = true;
  cleanup(() => {
    current = false;
  });
  model.value = undefined;
  previewFailed.value = false;
  previewBusy.value = !!id;
  if (!id) return;
  try {
    const result = await getDesignModelJobApi(id);
    if (current) model.value = result;
  } catch {
    if (current) previewFailed.value = true;
  } finally {
    if (current) previewBusy.value = false;
  }
});
</script>
<template>
  <Page>
    <Card>
      <template #title>{{ design?.name || '设计详情' }}</template>
      <template #extra>
        <PromoteDesign
          v-if="
            design?.status === 'saved' &&
            hasAccessByCodes(['schemes.promote-from-design'])
          "
          :key="design.designId"
          :design-id="design.designId"
        />
        <Button @click="refresh++">重新加载</Button>
      </template>
      <Spin v-if="loading" />
      <template v-else>
        <Empty v-if="!design" description="设计不存在或加载失败" />
        <template v-if="design">
          <Tabs v-model:active-key="tab">
            <TabPane key="info" tab="基本信息" />
            <TabPane key="concept" tab="概念图" :disabled="!canViewConcept" />
            <TabPane key="layout" tab="平面布局" />
            <TabPane key="artwork" tab="画面稿" />
            <TabPane
              key="structure"
              tab="结构预览"
              :disabled="!canReadModels"
            />
            <TabPane key="model" tab="效果图 / 3D 模型" />
            <TabPane v-if="canReadProjects" key="projects" tab="关联项目" />
            <TabPane key="bom" tab="设计清单" :disabled="!canReadBom" />
          </Tabs>
          <Descriptions v-if="tab === 'info'" bordered :column="2">
            <DescriptionsItem label="设计 ID">
              {{ design.designId }}
            </DescriptionsItem>
            <DescriptionsItem label="设计状态">
              <DesignStatusTag :status="design.status" />
            </DescriptionsItem>
            <DescriptionsItem label="用户名">
              {{ design.username }}
            </DescriptionsItem>
            <DescriptionsItem label="产品体系">
              {{ design.productSystemLabel }}
            </DescriptionsItem>
            <DescriptionsItem label="创建时间">
              {{ formatDateTime(design.createdAt) }}
            </DescriptionsItem>
            <DescriptionsItem label="更新时间">
              {{ formatDateTime(design.updatedAt) }}
            </DescriptionsItem>
            <DescriptionsItem label="概念图任务">
              {{ design.conceptJobId || '—' }}
            </DescriptionsItem>
            <DescriptionsItem label="背景图任务">
              {{ design.backgroundJobId || '—' }}
            </DescriptionsItem>
            <DescriptionsItem label="模型任务">
              {{ design.modelJobCount }}
            </DescriptionsItem>
            <DescriptionsItem v-if="canReadBom" label="清单版本数">
              {{ design.bomVersionCount }}
            </DescriptionsItem>
            <DescriptionsItem
              v-if="
                design.promotedSchemeCodes?.length &&
                hasAccessByCodes(['schemes.read']) &&
                router.hasRoute('SchemeDetail')
              "
              label="已转正方案"
              :span="2"
            >
              <div class="flex flex-wrap gap-3">
                <RouterLink
                  v-for="code in design.promotedSchemeCodes"
                  :key="code"
                  :to="{
                    name: 'SchemeDetail',
                    params: { code },
                    query: { tab: 'template' },
                  }"
                >
                  {{ code }}
                </RouterLink>
              </div>
            </DescriptionsItem>
          </Descriptions>
          <LayoutPreview v-if="tab === 'layout'" :layout="design.layout" />
          <div v-if="tab === 'model'" class="mb-4 flex flex-wrap gap-3">
            <template v-if="design.renderingImages">
              <Image
                v-for="(url, side) in design.renderingImages"
                :key="side"
                :src="url"
                :alt="side"
                :width="260"
              />
            </template>
            <Image
              v-else-if="design.renderingUrl"
              :src="design.renderingUrl"
              :width="300"
            />
          </div>
          <Spin v-if="busy" />
          <template v-else>
            <Alert
              v-if="failed"
              type="error"
              message="关联记录加载失败，请重新加载"
            />
            <template v-else>
              <template v-if="tab === 'concept'">
                <Empty
                  v-if="!concept?.results.length"
                  description="暂无概念图"
                />
                <div v-else class="flex flex-wrap gap-4">
                  <figure v-for="item in concept.results" :key="item.index">
                    <Image :src="item.imageUrl" :width="300" />
                    <figcaption>
                      {{ item.theme }}
                      {{
                        concept.selected?.index === item.index
                          ? '（已选择）'
                          : ''
                      }}
                    </figcaption>
                  </figure>
                </div>
              </template>
              <template v-if="tab === 'artwork'">
                <ArtworkPreview
                  v-if="design.artwork"
                  :config="design.artwork"
                  :job="artwork"
                />
                <Empty
                  v-if="!design.artwork && !artwork?.directions.length"
                  description="暂无画面稿"
                />
                <div
                  v-if="artwork?.directions.length"
                  class="mt-4 flex flex-wrap gap-4"
                >
                  <div class="w-full">AI 生成任务 · {{ artwork.jobId }}</div>
                  <figure
                    v-for="item in artwork.directions"
                    :key="item.direction"
                  >
                    <Image
                      v-if="item.previewUrl"
                      :src="item.previewUrl"
                      :width="250"
                    />
                    <figcaption>
                      {{
                        {
                          front: '正面',
                          back: '背面',
                          left: '左侧',
                          right: '右侧',
                        }[item.direction]
                      }}
                      · {{ statusLabels[item.status] || item.status }}
                    </figcaption>
                  </figure>
                </div>
              </template>
              <template
                v-if="canReadModels && (tab === 'structure' || tab === 'model')"
              >
                <Empty v-if="!models.length" description="暂无模型任务" />
                <div class="mb-4 flex flex-wrap gap-2">
                  <Button
                    v-for="job in models"
                    :key="job.id"
                    :disabled="!canViewModel"
                    :type="selected === job.id ? 'primary' : 'default'"
                    @click="selected = job.id"
                  >
                    {{ formatDateTime(job.createdAt) }} ·
                    {{ statusLabels[job.status] }}
                  </Button>
                </div>
                <Spin v-if="previewBusy" />
                <template v-else>
                  <Alert
                    v-if="previewFailed"
                    message="模型加载失败"
                    type="error"
                  />
                  <template v-if="model">
                    <p>
                      {{ model.id }} {{ model.errorCode }}
                      {{ model.errorMessage }}
                    </p>
                    <template v-if="model.modelUrl">
                      <Button
                        class="mb-2"
                        :href="model.modelUrl"
                        target="_blank"
                      >
                        下载 GLB
                      </Button>
                      <DesignModelViewer
                        :key="model.id"
                        :src="model.modelUrl"
                      />
                    </template>
                    <div class="mt-4 flex flex-wrap gap-3">
                      <Image
                        v-for="(url, side) in model.previews"
                        :key="side"
                        :src="url"
                        :width="220"
                      />
                    </div>
                  </template>
                </template>
              </template>
              <template v-if="tab === 'bom' && canReadBom">
                <Empty v-if="!versions.length" description="暂无清单版本" />
                <div
                  v-for="v in versions"
                  :key="v.id"
                  class="mb-3 flex flex-wrap items-center gap-4"
                >
                  <strong>v{{ v.revision }}</strong>
                  <span>{{ formatDateTime(v.createdAt) }}</span>
                  <span v-if="v.frames !== null">
                    · {{ v.frames }} 片实体框
                  </span>
                  <span v-if="v.fixtures !== null">
                    · {{ v.fixtures }} 件展具
                  </span>
                  <span v-if="v.area !== null">· {{ v.area }} m²</span>
                  <Button @click="bomModal?.open(v.id)">查看清单</Button>
                </div>
              </template>
              <template v-if="tab === 'projects' && canReadProjects">
                <Empty v-if="!projects.length" description="暂无关联项目" />
                <div
                  v-for="project in projects"
                  :key="project.projectId"
                  class="mb-3 flex flex-wrap items-center gap-4"
                >
                  <Button
                    type="link"
                    @click="
                      router.push({
                        name: 'ProjectDetail',
                        params: { projectId: project.projectId },
                      })
                    "
                  >
                    {{ project.projectNo }}
                  </Button>
                  <span>{{ project.request.exhibition?.name }}</span>
                  <span>{{ projectStatusLabels[project.status] }}</span>
                  <span>{{ formatDateTime(project.createdAt) }}</span>
                </div>
              </template>
              <Pagination
                v-if="total > pageSize"
                v-model:current="page"
                class="mt-4"
                :page-size="pageSize"
                :total="total"
                :show-size-changer="false"
              />
            </template>
          </template>
        </template>
      </template>
    </Card>
    <DesignBomDetailModal v-if="canReadBom" ref="bomModal" />
  </Page>
</template>
