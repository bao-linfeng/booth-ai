<script setup lang="ts">
import type { ArtworkJobDetail } from '#/api/core/artwork-jobs';
import type { BoothConceptJobDetail } from '#/api/core/booth-concept-jobs';
import type { Fs62BomVersion } from '#/api/core/fs62-bom';
import type { DesignDetail } from '#/api/core/fs62-designs';
import type { Fs62ModelJob } from '#/api/core/fs62-model-jobs';

import { computed, ref, shallowRef, watch } from 'vue';
import { useRoute } from 'vue-router';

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

import { getArtworkJobAdminApi } from '#/api/core/artwork-jobs';
import { getBoothConceptJobDetailApi } from '#/api/core/booth-concept-jobs';
import { listFs62BomVersionsApi } from '#/api/core/fs62-bom';
import { getDesign } from '#/api/core/fs62-designs';
import {
  getFs62ModelJobApi,
  listFs62ModelJobsApi,
} from '#/api/core/fs62-model-jobs';

import Fs62BomDetailModal from '../fs62-bom/components/Fs62BomDetailModal.vue';
import Fs62ModelViewer from '../fs62-model-jobs/components/Fs62ModelViewer.vue';
import ArtworkPreview from './ArtworkPreview.vue';
import { wallTransform } from './layout';

const { hasAccessByCodes } = useAccess();
const canReadBom = computed(() => hasAccessByCodes(['fs62-bom.read']));
const route = useRoute();
const design = shallowRef<DesignDetail>();
const layout = computed(() => design.value?.layout);
const loading = ref(false);
const tab = ref('info');
const page = ref(1);
const total = ref(0);
const pageSize = 10;
const concept = shallowRef<BoothConceptJobDetail>();
const artwork = shallowRef<ArtworkJobDetail>();
const versions = shallowRef<Fs62BomVersion[]>([]);
const models = shallowRef<Fs62ModelJob[]>([]);
const model = shallowRef<Fs62ModelJob>();
const selected = ref('');
const bomModal = ref<InstanceType<typeof Fs62BomDetailModal>>();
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
  [design, tab, page, canReadBom],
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
    concept.value = undefined;
    artwork.value = undefined;
    if (!record) return;
    const params = { designId: record.designId, page: num, pageSize };
    busy.value = true;
    try {
      if (key === 'concept' && record.conceptJobId) {
        const result = await getBoothConceptJobDetailApi(record.conceptJobId);
        if (current) concept.value = result;
      } else if (
        key === 'artwork' &&
        record.artworkJobId &&
        record.artwork?.source !== 'official'
      ) {
        const result = await getArtworkJobAdminApi(record.artworkJobId);
        if (current) artwork.value = result;
      } else if (key === 'bom' && allowed) {
        const result = await listFs62BomVersionsApi(params);
        if (current) {
          versions.value = result.items;
          total.value = result.total;
        }
      } else if (key === 'structure' || key === 'model') {
        const result = await listFs62ModelJobsApi({
          ...params,
          structureOnly: key === 'structure',
        });
        if (current) {
          models.value = result.items;
          total.value = result.total;
          selected.value =
            result.items.find((item) => item.status === 'succeeded')?.id ?? '';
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
    const result = await getFs62ModelJobApi(id);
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
      <template #title>{{ design?.name || 'AI 方案详情' }}</template>
      <template #extra><Button @click="refresh++">重新加载</Button></template>
      <Spin v-if="loading" />
      <template v-else>
        <Empty v-if="!design" description="方案不存在或加载失败" />
        <template v-if="design">
          <Tabs v-model:active-key="tab">
            <TabPane key="info" tab="基本信息" />
            <TabPane key="concept" tab="概念图" />
            <TabPane key="layout" tab="平面布局" />
            <TabPane key="artwork" tab="画面稿" />
            <TabPane key="structure" tab="框架图" />
            <TabPane key="model" tab="效果图 / 3D 模型" />
            <TabPane key="bom" tab="方案清单" :disabled="!canReadBom" />
          </Tabs>
          <Descriptions v-if="tab === 'info'" bordered :column="2">
            <DescriptionsItem label="方案 ID">
              {{ design.designId }}
            </DescriptionsItem>
            <DescriptionsItem label="用户名">
              {{ design.username }}
            </DescriptionsItem>
            <DescriptionsItem label="创建时间">
              {{ formatDateTime(design.createdAt) }}
            </DescriptionsItem>
            <DescriptionsItem label="更新时间">
              {{ formatDateTime(design.updatedAt) }}
            </DescriptionsItem>
            <DescriptionsItem label="概念任务">
              {{ design.conceptJobId || '—' }}
            </DescriptionsItem>
            <DescriptionsItem label="画稿任务">
              {{ design.artworkJobId || '—' }}
            </DescriptionsItem>
            <DescriptionsItem label="模型任务">
              {{ design.modelCount }}
            </DescriptionsItem>
            <DescriptionsItem v-if="canReadBom" label="清单版本数">
              {{ design.versionCount }}
            </DescriptionsItem>
          </Descriptions>
          <template v-if="tab === 'layout'">
            <template v-if="layout">
              <p>
                {{ layout.width }} × {{ layout.depth }} × {{ layout.height }} mm
                · 墙体 {{ layout.walls.length }} · 展具
                {{ layout.fixtures.length }} · 门 {{ layout.doors.length }} · 柱
                {{ layout.columns.length }}
              </p>
              <p v-if="layout.brief">
                {{ layout.brief.theme }} {{ layout.brief.decor }}
              </p>
              <svg
                class="mx-auto h-[50vh] w-full"
                :viewBox="`-100 -100 ${layout.width + 200} ${layout.depth + 200}`"
                aria-label="展台平面示意图"
              >
                <rect
                  :width="layout.width"
                  :height="layout.depth"
                  fill="#f1f5f9"
                  stroke="#94a3b8"
                  stroke-width="12"
                />
                <rect
                  v-for="(w, i) in layout.walls"
                  :key="`w${i}`"
                  :transform="wallTransform(w)"
                  :width="w.length"
                  :height="w.thickness"
                  fill="#334155"
                >
                  <title>{{ w.name }}</title>
                </rect>
                <rect
                  v-for="(f, i) in layout.fixtures"
                  :key="`f${i}`"
                  :x="f.x"
                  :y="f.y"
                  :width="f.width"
                  :height="f.depth"
                  fill="#60a5fa"
                >
                  <title>{{ f.name }}</title>
                </rect>
                <circle
                  v-for="(p, i) in layout.columns"
                  :key="`p${i}`"
                  :cx="p.x"
                  :cy="p.y"
                  r="70"
                  fill="#64748b"
                >
                  <title>{{ p.name }}</title>
                </circle>
                <circle
                  v-for="(d, i) in layout.doors"
                  :key="`d${i}`"
                  :cx="d.x"
                  :cy="d.y"
                  r="90"
                  fill="#f59e0b"
                >
                  <title>{{ d.name }}</title>
                </circle>
              </svg>
              <p class="text-center text-sm">
                平面示意 · 深灰为墙体，蓝色为展具，灰点为柱，橙点为门
              </p>
            </template>
            <Empty v-else description="暂无布局" />
          </template>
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
              <template v-if="tab === 'structure' || tab === 'model'">
                <Empty v-if="!models.length" description="暂无模型任务" />
                <div class="mb-4 flex flex-wrap gap-2">
                  <Button
                    v-for="job in models"
                    :key="job.id"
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
                      <Fs62ModelViewer :key="model.id" :src="model.modelUrl" />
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
                  <strong>v{{ v.revision }}</strong>{{ formatDateTime(v.createdAt) }} · {{ v.frames }} 片实体框 ·
                  {{ v.fixtures }} 件展具 · {{ v.area }} m²
                  <Button @click="bomModal?.open(v.id)">查看清单</Button>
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
    <Fs62BomDetailModal v-if="canReadBom" ref="bomModal" />
  </Page>
</template>
