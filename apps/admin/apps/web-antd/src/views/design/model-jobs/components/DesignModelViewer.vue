<script setup lang="ts">
import type { Mesh, Object3D } from 'three';

import { onBeforeUnmount, onMounted, ref, watch } from 'vue';

import { Button, Image, Spin } from 'ant-design-vue';
import {
  Box3,
  DirectionalLight,
  HemisphereLight,
  PerspectiveCamera,
  Scene,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

import { wallTextures } from './wall-textures';

const props = defineProps<{ src: string; showArtwork?: boolean }>();
const artwork = ref<{ name: string; url: string }[]>([]);

function clearArtwork() {
  for (const item of artwork.value) URL.revokeObjectURL(item.url);
  artwork.value = [];
}

const canvas = ref<HTMLCanvasElement | null>(null);
const loading = ref(false);
const error = ref('');

let renderer: null | WebGLRenderer = null;
let scene: null | Scene = null;
let camera: null | PerspectiveCamera = null;
let controls: null | OrbitControls = null;
let model: null | Object3D = null;
let observer: null | ResizeObserver = null;
let requestId = 0;

function disposeModel(object: Object3D) {
  object.traverse((child) => {
    const mesh = child as Mesh;
    mesh.geometry?.dispose();
    const materials = Array.isArray(mesh.material)
      ? mesh.material
      : [mesh.material];
    for (const material of materials) {
      material?.dispose();
    }
  });
}

function resize() {
  if (!canvas.value || !renderer || !camera) return;
  const parent = canvas.value.parentElement;
  if (!parent?.clientWidth || !parent.clientHeight) return;
  camera.aspect = parent.clientWidth / parent.clientHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(parent.clientWidth, parent.clientHeight, false);
  if (scene) renderer.render(scene, camera);
}

function resetView() {
  if (!model || !camera || !controls) return;
  const bounds = new Box3().setFromObject(model);
  if (bounds.isEmpty()) return;
  const center = bounds.getCenter(new Vector3());
  const size = bounds.getSize(new Vector3()).length();
  if (size <= 0) return;
  controls.target.copy(center);
  camera.position
    .copy(center)
    .add(
      new Vector3(size * 0.75, size * 0.65, size)
        .normalize()
        .multiplyScalar(size * 1.7),
    );
  controls.minDistance = size * 0.15;
  controls.maxDistance = size * 5;
  controls.update();
}

async function loadModel(src: string) {
  const current = ++requestId;
  clearArtwork();
  error.value = '';
  if (!src) {
    loading.value = false;
    return;
  }
  loading.value = true;
  try {
    const result = await new GLTFLoader().loadAsync(src);
    if (current !== requestId) {
      disposeModel(result.scene);
      return;
    }
    if (model && scene) {
      scene.remove(model);
      disposeModel(model);
    }
    model = result.scene;
    scene?.add(model);
    resetView();
    resize();
    if (props.showArtwork) {
      const images = await wallTextures(result.parser);
      if (current === requestId)
        artwork.value = images.map(({ name, blob }) => ({
          name,
          url: URL.createObjectURL(blob),
        }));
    }
  } catch {
    if (current === requestId) {
      error.value = '三维模型加载失败，请稍后重试或下载 GLB 查看。';
    }
  } finally {
    if (current === requestId) {
      loading.value = false;
    }
  }
}

onMounted(() => {
  if (!canvas.value) return;
  renderer = new WebGLRenderer({
    antialias: true,
    alpha: true,
    canvas: canvas.value,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6));
  scene = new Scene();
  camera = new PerspectiveCamera(38, 1, 0.01, 1000);
  scene.add(new HemisphereLight('#ffffff', '#a8b9b2', 2.1));
  const light = new DirectionalLight('#ffffff', 2);
  light.position.set(-3, 7, 4);
  scene.add(light);
  controls = new OrbitControls(camera, canvas.value);
  controls.enablePan = false;
  controls.maxPolarAngle = Math.PI / 2 - 0.04;
  controls.addEventListener('change', () => {
    if (scene && camera && renderer) renderer.render(scene, camera);
  });
  observer = new ResizeObserver(resize);
  if (canvas.value.parentElement) {
    observer.observe(canvas.value.parentElement);
  }
  void loadModel(props.src);
});

watch(
  () => props.src,
  (src) => {
    void loadModel(src);
  },
);

defineExpose({ resetView });

onBeforeUnmount(() => {
  requestId++;
  clearArtwork();
  observer?.disconnect();
  controls?.dispose();
  if (model) disposeModel(model);
  renderer?.dispose();
});
</script>

<template>
  <div
    class="border-border bg-muted/20 relative h-[380px] w-full overflow-hidden rounded-md border"
  >
    <canvas
      ref="canvas"
      aria-label="可旋转查看的展台三维模型"
      class="block size-full touch-none"
    ></canvas>
    <div
      v-if="loading"
      class="bg-background/60 absolute inset-0 flex items-center justify-center"
    >
      <Spin tip="三维模型加载中…" />
    </div>
    <div
      v-else-if="error"
      class="bg-background/85 text-destructive absolute inset-0 flex items-center justify-center px-4 text-center text-xs"
      role="alert"
    >
      {{ error }}
    </div>
    <Button
      v-if="!error"
      class="absolute! right-3 top-3"
      size="small"
      @click="resetView"
    >
      重置视角
    </Button>
    <span
      class="text-muted-foreground pointer-events-none absolute bottom-2 left-3 text-xs"
    >
      拖动旋转 · 滚轮缩放
    </span>
  </div>
  <div v-if="artwork.length" class="space-y-2 pt-2">
    <h3 class="text-sm font-medium">画面贴图</h3>
    <div class="grid grid-cols-2 gap-3">
      <figure v-for="item in artwork" :key="item.url" class="text-center">
        <Image
          :src="item.url"
          :alt="item.name"
          class="max-h-40 object-contain"
        />
        <figcaption class="text-muted-foreground text-xs">
          {{ item.name }}
        </figcaption>
      </figure>
    </div>
  </div>
</template>
