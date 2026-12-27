<script setup lang="ts">
import type {
  SchemeAssetWithImage as Asset,
  AssetType,
} from '#/api/core/assets';
import type { RenderReviews } from '#/api/core/reviews';
import type { SchemeRecord } from '#/api/core/schemes';

import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';

import { useAccess } from '@vben/access';

import {
  Alert,
  Button,
  Card,
  Image,
  InputNumber,
  message,
  Modal,
  Spin,
  Tag,
} from 'ant-design-vue';

import {
  deleteAssetApi,
  getAssetDownloadUrlApi,
  replaceAssetFileApi,
  updateAssetApi,
  uploadAssetApi,
} from '#/api/core/assets';
import { getRenderReviewsApi } from '#/api/core/reviews';

import ArtworkUpload from '../../assets/artworks/components/UploadModal.vue';
import Overlay from '../../assets/masks/components/MaskOverlayModal.vue';
import Pair from '../../assets/masks/components/PairModal.vue';
import MaskUpload from '../../assets/masks/components/UploadModal.vue';
import RenderingUpload from '../../assets/renderings/components/UploadModal.vue';
import {
  maskSizeError,
  pairedMaskWarning,
  readImageSize,
  versionImageSize,
} from '../../assets/shared/image-spec';
import { renderingDeletePlan } from '../../assets/shared/pairing';
import { createUploadKey } from '../../assets/shared/upload-key';
import DrawingUpload from '../../assets/venue-materials/components/UploadModal.vue';
import {
  formatViewCodes,
  readViewCodes,
  VIEW_CODE_OPTIONS,
} from '../../assets/venue-materials/drawing-views';
import DesignModelViewer from '../../design/model-jobs/components/DesignModelViewer.vue';
import RenderReviewModal from './RenderReviewModal.vue';
import { assetLabel } from './resource-checklist';
import { labels, resourceGroups } from './resource-groups';

const props = defineProps<{ scheme: SchemeRecord; assets: Asset[] }>();
const emit = defineEmits<{ refresh: []; checklist: [] }>();
const { hasAccessByCodes } = useAccess();
const can = (type: AssetType, action = 'read') =>
  hasAccessByCodes([`assets-${type}s.${action}`]);
const renderingUpload = ref<InstanceType<typeof RenderingUpload>>();
const maskUpload = ref<InstanceType<typeof MaskUpload>>();
const artworkUpload = ref<InstanceType<typeof ArtworkUpload>>();
const drawingUpload = ref<InstanceType<typeof DrawingUpload>>();
const overlay = ref<InstanceType<typeof Overlay>>();
const pair = ref<InstanceType<typeof Pair>>();
const modelKey = createUploadKey();
const modelPreview = ref<{ name: string; url: string }>();
const previewing = ref('');
const reviewModal = ref<InstanceType<typeof RenderReviewModal>>();
const reviews = ref<RenderReviews>();
const reviewError = ref(false);
const canReview = () => hasAccessByCodes(['schemes.review']);
const groups = computed(() => {
  const byId = new Map(
    reviews.value?.items.map((item) => [item.assetId, item]),
  );
  return resourceGroups(props.assets, can).map((group) => {
    const items = group.items.map((asset) => ({
      ...asset,
      review: byId.get(asset.id),
    }));
    if (
      group.type === 'drawing' &&
      items.some((item) => item.review?.generated)
    ) {
      const views = new Set(
        items.flatMap((item) => readViewCodes(item.metadata)),
      );
      for (const { value, label } of VIEW_CODE_OPTIONS)
        if (!views.has(value)) group.issues.push(`缺少${label}`);
    }
    return { ...group, items };
  });
});
watch(
  [() => props.scheme.code, () => props.assets],
  async ([code], _, onCleanup) => {
    reviews.value = undefined;
    reviewError.value = false;
    if (
      !hasAccessByCodes(['schemes.read']) ||
      (!(can('mask') && can('rendering')) && !can('drawing'))
    )
      return;
    let stale = false;
    onCleanup(() => {
      stale = true;
    });
    try {
      const result = await getRenderReviewsApi(code);
      if (stale || !result.enabled) return;
      const current = new Map(props.assets.map((item) => [item.id, item]));
      for (const row of result.items) {
        const asset = current.get(row.assetId);
        if (
          asset?.currentVersion?.id !== row.versionId ||
          asset.revision !== row.assetRevision ||
          (row.type === 'mask' &&
            can('rendering') &&
            (current.get(asset.relatedAssetId ?? '')?.currentVersion?.id ??
              null) !== row.renderingVersionId)
        ) {
          reviewError.value = true;
          return;
        }
      }
      reviews.value = result;
    } catch {
      if (!stale) reviewError.value = true;
    }
  },
  { immediate: true },
);

function modelLabel(asset: Asset) {
  if (asset.type !== 'model') return;
  const filename = asset.currentVersion?.originalFilename;
  if (filename?.endsWith('.glb'))
    return filename === 'structure.glb' ? '结构模型 · GLB' : '展台模型 · GLB';
}

async function previewModel(asset: Asset) {
  const name = modelLabel(asset);
  if (!name || previewing.value) return;
  previewing.value = asset.id;
  try {
    const { url } = await getAssetDownloadUrlApi(asset.schemeCode, asset.id);
    if (!disposed && props.scheme.code === asset.schemeCode)
      modelPreview.value = { name, url };
  } finally {
    previewing.value = '';
  }
}
const busy = ref(false);
const orders = reactive<Record<string, number | undefined>>({});
const links = {
  rendering: '/assets/renderings',
  mask: '/assets/masks',
  drawing: '/assets/venue-materials',
  artwork: '/assets/artworks',
};
let disposed = false;
onBeforeUnmount(() => {
  disposed = true;
});

function confirmChange(title: string, warning = '', danger = false) {
  const impact =
    props.scheme.publishStatus === 'published'
      ? '更改资源将使已发布方案下线，需重新审核并发布。'
      : '';
  if (!impact && !warning) return Promise.resolve(true);
  return new Promise<boolean>((resolve) =>
    Modal.confirm({
      title,
      content: warning + impact,
      okText: '确认',
      cancelText: '取消',
      okType: danger ? 'danger' : 'primary',
      onOk: () => resolve(true),
      onCancel: () => resolve(false),
    }),
  );
}

async function mutate(action: () => Promise<unknown>, success: string) {
  if (disposed || busy.value) return;
  busy.value = true;
  try {
    await action();
    message.success(success);
  } catch {
    // 请求拦截器已展示失败原因，修订冲突后也需要同步最新资源。
  } finally {
    busy.value = false;
    if (!disposed) emit('refresh');
  }
}

async function upload(type: AssetType, renderingId?: string) {
  if (type === 'model') return pickFile();
  if (!(await confirmChange(`上传${labels[type]}`)) || disposed) return;
  const code = props.scheme.code;
  if (type === 'rendering') renderingUpload.value?.open(code);
  if (type === 'mask') maskUpload.value?.open(code, renderingId);
  if (type === 'drawing') drawingUpload.value?.open(code);
  if (type === 'artwork') artworkUpload.value?.open(code);
}

function pickFile(asset?: Asset) {
  const input = document.createElement('input');
  input.type = 'file';
  if (asset) {
    input.accept =
      asset.type === 'drawing'
        ? '.pdf,.png,.jpg,.jpeg'
        : '.png,.jpg,.jpeg,.webp';
  } else {
    input.accept = '.skp';
  }
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file || disposed) return;
    if (!asset) {
      if (await confirmChange('上传模型'))
        await mutate(async () => {
          await uploadAssetApi(props.scheme.code, {
            type: 'model',
            file,
            name: file.name,
            idempotencyKey: modelKey.forFile(file),
          });
          modelKey.renew();
        }, '模型上传成功');
      return;
    }
    let warning: string | undefined;
    if (asset.type === 'rendering' || asset.type === 'mask') {
      try {
        const size = await readImageSize(file);
        if (asset.type === 'rendering') {
          warning = pairedMaskWarning(
            size,
            props.assets.find(
              (a) => a.type === 'mask' && a.relatedAssetId === asset.id,
            ),
          );
        } else if (asset.relatedAssetId && can('rendering')) {
          const rendering = props.assets.find(
            (a) => a.id === asset.relatedAssetId,
          );
          const error = maskSizeError(
            size,
            versionImageSize(rendering?.currentVersion),
          );
          if (error) return message.error(error);
        }
      } catch (error) {
        return message.error((error as Error).message);
      }
    }
    if (await confirmChange(`替换${asset.name}`, warning))
      await mutate(
        () =>
          replaceAssetFileApi(asset.schemeCode, asset.id, file, asset.revision),
        '替换成功',
      );
  });
  input.click();
}

async function remove(asset: Asset) {
  const plan = renderingDeletePlan(
    asset,
    asset.type === 'rendering'
      ? props.assets.filter((a) => a.type === 'mask')
      : [],
    can('mask', 'delete'),
  );
  if (plan.blocked)
    return Modal.warning({ title: plan.title, content: plan.content });
  if (await confirmChange(plan.title, plan.content, true))
    await mutate(
      () =>
        deleteAssetApi(asset.schemeCode, asset.id, asset.revision, {
          withPairedMasks: plan.withPairedMasks,
        }),
      '删除成功',
    );
}

async function changeOrder(asset: Asset) {
  const sortOrder = orders[asset.id];
  if (
    sortOrder === null ||
    sortOrder === undefined ||
    sortOrder === asset.sortOrder
  )
    return;
  if (await confirmChange('调整排序'))
    await mutate(
      () =>
        updateAssetApi(asset.schemeCode, asset.id, {
          sortOrder,
          expectedRevision: asset.revision,
        }),
      '排序已更新',
    );
  orders[asset.id] = undefined;
}

async function changePair(asset: Asset) {
  if (await confirmChange('调整蒙版配对')) await pair.value?.open(asset);
}

async function download(asset: Asset) {
  const { url } = await getAssetDownloadUrlApi(asset.schemeCode, asset.id);
  window.open(url, '_blank', 'noopener');
}
</script>

<template>
  <Spin :spinning="busy">
    <Modal
      v-if="modelPreview"
      open
      :title="modelPreview.name"
      :footer="null"
      width="80vw"
      @cancel="modelPreview = undefined"
    >
      <DesignModelViewer :src="modelPreview.url" />
    </Modal>
    <div class="flex flex-col gap-4">
      <div class="flex flex-wrap items-center gap-2">
        <template v-for="(path, type) in links" :key="type">
          <RouterLink
            v-if="can(type)"
            :to="{ path, query: { schemeCode: scheme.code } }"
          >
            {{ labels[type] }}管理
          </RouterLink>
        </template>
        <Button
          v-if="hasAccessByCodes(['scheme-boms.read'])"
          @click="emit('checklist')"
        >
          导入 / 核验物料清单
        </Button>
      </div>
      <Alert
        v-if="reviewError"
        type="warning"
        message="逐图复核状态加载失败或资源已变更，请重新加载。"
      >
        <template #action>
          <Button size="small" @click="emit('refresh')">重新加载</Button>
        </template>
      </Alert>
      <Alert
        v-if="reviews"
        type="info"
        show-icon
        message="自动补图需逐图复核。叠加检查蒙版，核对报馆底稿的视向、尺寸及内容，必要时替换为修订稿。文件或配对变化后请重新复核。"
      >
        <template #action>
          <Button
            v-if="canReview() && reviews.history.length"
            size="small"
            @click="reviewModal?.history()"
          >
            查看复核记录
          </Button>
        </template>
      </Alert>
      <Alert
        v-if="can('rendering') !== can('mask')"
        type="info"
        show-icon
        message="同时具有效果图和蒙版查看权限才能检查配对情况"
      />
      <template v-if="can('rendering') && can('mask')">
        <div class="flex flex-wrap items-center gap-2">
          <strong>效果图与蒙版</strong>
          <span class="text-muted-foreground">共需 3 组，排序和像素尺寸须一致</span>
          <Button
            v-if="can('rendering', 'upload')"
            @click="upload('rendering')"
          >
            上传效果图
          </Button>
          <Button v-if="can('mask', 'upload')" @click="upload('mask')">
            上传蒙版
          </Button>
        </div>
      </template>
      <Card v-for="group in groups" :key="group.title" size="small">
        <template #title>
          {{ group.title }}
          <Tag
            v-for="issue in group.issues"
            :key="issue"
            color="orange"
            class="ml-2"
          >
            {{ issue }}
          </Tag>
          <Tag v-if="!group.issues.length" color="green" class="ml-2">
            {{ group.type ? `${group.items.length} 个` : '已配对' }}
          </Tag>
        </template>
        <template #extra>
          <Button
            v-if="
              group.rendering &&
              group.mask &&
              can('mask', 'preview') &&
              can('rendering', 'preview')
            "
            @click="overlay?.open(group.mask, group.rendering)"
          >
            叠加检查
          </Button>
          <Button
            v-else-if="group.rendering && !group.mask && can('mask', 'upload')"
            @click="upload('mask', group.rendering.id)"
          >
            补充蒙版
          </Button>
          <Button
            v-if="
              group.type &&
              group.type !== 'checklist' &&
              can(group.type, 'upload')
            "
            @click="upload(group.type)"
          >
            上传{{ labels[group.type] }}
          </Button>
        </template>
        <div v-if="group.items.length" class="grid gap-4 lg:grid-cols-2">
          <div
            v-for="item in group.items"
            :key="item.id"
            class="flex flex-wrap items-center gap-3"
          >
            <Image
              v-if="item.thumbnailUrl"
              :src="item.thumbnailUrl"
              :alt="item.name"
              :preview="{ src: item.previewUrl ?? undefined }"
              :width="160"
              :height="100"
              class="object-contain"
            />
            <div class="min-w-0 flex-1">
              <div class="break-all">
                <Tag>
                  {{
                    item.type === 'drawing' && item.review?.generated
                      ? '报馆底稿'
                      : modelLabel(item) || labels[item.type]
                  }}
                </Tag>
                <Tag
                  v-if="
                    item.type === 'drawing' &&
                    formatViewCodes(item.metadata) !== '-'
                  "
                >
                  {{ formatViewCodes(item.metadata) }}
                </Tag>
                {{
                  ['mask', 'rendering'].includes(item.type)
                    ? assetLabel(item)
                    : item.name
                }}
              </div>
              <div class="text-muted-foreground break-all text-xs">
                {{ item.currentVersion?.originalFilename ?? '未上传文件' }}
              </div>
              <div
                v-if="item.review"
                class="mt-2 flex flex-wrap items-center gap-2"
              >
                <Tag
                  :color="
                    item.review.decision === 'pass'
                      ? 'success'
                      : item.review.decision === 'reject'
                        ? 'error'
                        : 'warning'
                  "
                >
                  {{
                    item.review.decision === 'pass'
                      ? '复核通过'
                      : item.review.decision === 'reject'
                        ? '复核驳回'
                        : '待复核'
                  }}
                </Tag>
                <span v-if="item.review.coverage !== null" class="text-xs">
                  蒙版覆盖率 {{ (item.review.coverage * 100).toFixed(2) }}%
                </span>
                <Button
                  v-if="
                    canReview() &&
                    scheme.publishStatus !== 'published' &&
                    (item.review.type === 'drawing'
                      ? can('drawing', 'download')
                      : can('mask', 'preview') &&
                        can('rendering') &&
                        can('rendering', 'preview'))
                  "
                  size="small"
                  @click="reviewModal?.open(item, item.review)"
                >
                  {{ item.review.decision ? '重新复核' : '复核' }}
                </Button>
                <span
                  v-if="item.review.notes"
                  class="basis-full break-all text-sm"
                  >{{ item.review.notes }}</span>
              </div>
              <div class="mt-2 flex flex-wrap items-center gap-2">
                <template
                  v-if="item.type === 'rendering' || item.type === 'mask'"
                >
                  排序
                  <template v-if="can(item.type, 'update')">
                    <InputNumber
                      size="small"
                      :value="
                        !(item.id in orders) ? item.sortOrder : orders[item.id]
                      "
                      :min="0"
                      :precision="0"
                      class="w-16"
                      @update:value="
                        orders[item.id] =
                          $event === null || $event === undefined
                            ? undefined
                            : Number($event)
                      "
                    />
                    <Button
                      v-if="
                        orders[item.id] !== null &&
                        orders[item.id] !== undefined &&
                        orders[item.id] !== item.sortOrder
                      "
                      size="small"
                      @click="changeOrder(item)"
                    >
                      保存排序
                    </Button>
                  </template>
                  <span v-else>{{ item.sortOrder }}</span>
                </template>
                <Button
                  v-if="
                    item.type === 'mask' &&
                    can('mask', 'update') &&
                    can('rendering')
                  "
                  size="small"
                  @click="changePair(item)"
                >
                  调整配对
                </Button>
                <Button
                  v-if="modelLabel(item) && can(item.type, 'download')"
                  size="small"
                  :loading="previewing === item.id"
                  @click="previewModel(item)"
                >
                  三维预览
                </Button>
                <Button
                  v-if="item.currentVersion && can(item.type, 'download')"
                  size="small"
                  @click="download(item)"
                >
                  下载
                </Button>
                <Button
                  v-if="item.type !== 'checklist' && can(item.type, 'replace')"
                  size="small"
                  @click="pickFile(item)"
                >
                  替换
                </Button>
                <Button
                  v-if="item.type !== 'checklist' && can(item.type, 'delete')"
                  size="small"
                  danger
                  @click="remove(item)"
                >
                  删除
                </Button>
              </div>
            </div>
          </div>
        </div>
      </Card>
    </div>
  </Spin>
  <RenderingUpload
    ref="renderingUpload"
    lock-scheme
    @reload="emit('refresh')"
  />
  <MaskUpload ref="maskUpload" lock-scheme @reload="emit('refresh')" />
  <DrawingUpload ref="drawingUpload" lock-scheme @reload="emit('refresh')" />
  <ArtworkUpload ref="artworkUpload" lock-scheme @reload="emit('refresh')" />
  <Overlay ref="overlay" />
  <RenderReviewModal
    v-if="reviews && canReview()"
    ref="reviewModal"
    :scheme-code="scheme.code"
    :assets="assets"
    :reviews="reviews"
    @refresh="emit('refresh')"
  />
  <Pair ref="pair" @reload="emit('refresh')" />
</template>
