<script setup lang="ts">
import type { SchemeAssetWithImage } from '#/api/core/assets';
import type { SchemeListRow, SchemeOptionsResult } from '#/api/core/schemes';

import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import { useAccess } from '@vben/access';

import { Alert, Button, Card, TabPane, Tabs } from 'ant-design-vue';

import { listSchemeAssetsApi } from '#/api/core/assets';
import { getSchemeDetailApi, getSchemeOptionsApi } from '#/api/core/schemes';

import { readCode, resources } from '../list/progress';
import Basic from './Basic.vue';
import Checklist from './Checklist.vue';
import Header from './Header.vue';
import History from './History.vue';
import Overview from './Overview.vue';
import Publish from './Publish.vue';
import Resources from './Resources.vue';

const route = useRoute();
const router = useRouter();
const { hasAccessByCodes } = useAccess();
const code = computed(() =>
  route.name === 'SchemeDetail' ? String(route.params.code ?? '') : '',
);
const scheme = ref<SchemeListRow>();
const assets = ref<SchemeAssetWithImage[]>([]);
const options = ref<SchemeOptionsResult>({});
const busy = ref(false);
const dirty = ref(false);
const failed = ref(false);
const active = ref('overview');
let sequence = 0;
let loadedAt = 0;
function allowed(tab: string) {
  switch (tab) {
    case 'assets': {
      return hasAccessByCodes(resources.map((resource) => readCode(resource)));
    }
    case 'checklist': {
      return hasAccessByCodes(['scheme-boms.read']);
    }
    case 'publish': {
      return hasAccessByCodes(['schemes.readiness']);
    }
    default: {
      return ['basic', 'history', 'overview'].includes(tab);
    }
  }
}
function go(tab: string) {
  active.value = allowed(tab) ? tab : 'overview';
}
async function refresh() {
  const id = ++sequence;
  const requested = code.value;
  busy.value = true;
  failed.value = false;
  try {
    const [detail, files] = await Promise.allSettled([
      getSchemeDetailApi(requested),
      allowed('assets') ? listSchemeAssetsApi(requested) : Promise.resolve([]),
    ]);
    if (id !== sequence || requested !== code.value) return;
    if (detail.status === 'fulfilled') scheme.value = detail.value;
    if (files.status === 'fulfilled') {
      assets.value = files.value;
      loadedAt = Date.now();
    }
    failed.value = files.status === 'rejected' || detail.status === 'rejected';
  } finally {
    if (id === sequence) busy.value = false;
  }
}
watch(
  code,
  (value) => {
    if (!value) return;
    scheme.value = undefined;
    assets.value = [];
    dirty.value = false;
    refresh();
  },
  { immediate: true },
);
watch(
  () => [code.value, route.query.tab],
  () => {
    const tab = String(route.query.tab ?? 'overview');
    let resolved = tab;
    if (tab === 'model') resolved = 'assets';
    else if (tab === 'tags') resolved = 'basic';
    go(resolved);
  },
  { immediate: true },
);
watch(active, (tab) => {
  if (
    ['assets', 'overview'].includes(tab) &&
    code.value &&
    !busy.value &&
    Date.now() - loadedAt > 300_000
  )
    refresh();
});
onMounted(async () => {
  options.value = await getSchemeOptionsApi();
});
function back() {
  if (
    window.history.state?.back?.split('?')[0] ===
    router.resolve({ name: 'SchemeList' }).fullPath
  )
    router.back();
  else router.push({ name: 'SchemeList' });
}
</script>
<template>
  <div v-loading="busy" class="flex flex-col gap-4 p-4">
    <Alert
      v-if="failed"
      type="error"
      message="数据刷新失败，当前信息可能已过期"
    >
      <template #action>
        <Button @click="refresh">重试</Button>
      </template>
    </Alert>
    <Card v-if="scheme?.archived">
      <Button class="mb-3" @click="back">返回方案库</Button>
      <Alert
        type="info"
        :message="`${scheme.name}（${scheme.code}）已归档，请在方案库恢复后维护。`"
      />
      <History :scheme="scheme" />
    </Card>
    <template v-else-if="scheme">
      <Card>
        <Header
          :scheme="scheme"
          :options="options"
          :allowed="allowed"
          @go="go"
          @back="back"
        />
      </Card>
      <Card>
        <Tabs :key="scheme.code" v-model:active-key="active">
          <TabPane key="overview" tab="方案概览">
            <Overview
              :scheme="scheme"
              :options="options"
              :assets="assets"
              :allowed="allowed"
              @go="go"
            />
          </TabPane>
          <TabPane key="basic" tab="基础信息">
            <Basic
              :scheme="scheme"
              @dirty="dirty = $event"
              @refresh="refresh"
            />
          </TabPane>
          <TabPane v-if="allowed('assets')" key="assets" tab="方案资源">
            <Resources
              :scheme="scheme"
              :assets="assets"
              @refresh="refresh"
              @checklist="go('checklist')"
            />
          </TabPane>
          <TabPane v-if="allowed('checklist')" key="checklist" tab="物料清单">
            <Checklist :scheme="scheme" @refresh="refresh" />
          </TabPane>
          <TabPane key="publish" tab="审核发布">
            <Publish
              v-if="allowed('publish') && scheme.blockers != null"
              :scheme="scheme"
              :allowed="allowed"
              :dirty="dirty"
              :busy="busy || failed"
              @refresh="refresh"
              @go="go"
            /><Alert v-else type="info" message="当前账号无发布检查权限" />
          </TabPane>
          <TabPane key="history" tab="操作记录">
            <History :scheme="scheme" />
          </TabPane>
        </Tabs>
      </Card>
    </template>
  </div>
</template>
