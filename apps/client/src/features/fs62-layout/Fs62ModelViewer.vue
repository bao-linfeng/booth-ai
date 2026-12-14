<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Box3, DirectionalLight, HemisphereLight, PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'

const props = withDefaults(defineProps<{ src: string; showControls?: boolean }>(), { showControls: true })
const canvas = ref<HTMLCanvasElement | null>(null)
const error = ref('')
let renderer: WebGLRenderer | null = null
let scene: Scene | null = null
let camera: PerspectiveCamera | null = null
let controls: OrbitControls | null = null
let model: import('three').Object3D | null = null
let observer: ResizeObserver | null = null
let request = 0

function disposeModel(object: import('three').Object3D) {
  object.traverse(child => {
    const mesh = child as import('three').Mesh
    mesh.geometry?.dispose()
    for (const material of [mesh.material].flat()) material?.dispose()
  })
}

function resize() {
  if (!canvas.value || !renderer || !camera) return
  const parent = canvas.value.parentElement
  if (!parent?.clientWidth || !parent.clientHeight) return
  camera.aspect = parent.clientWidth / parent.clientHeight
  camera.updateProjectionMatrix()
  renderer.setSize(parent.clientWidth, parent.clientHeight, false)
  if (scene) renderer.render(scene, camera)
}

function resetView() {
  if (!model || !camera || !controls) return
  const bounds = new Box3().setFromObject(model)
  const center = bounds.getCenter(new Vector3())
  const size = bounds.getSize(new Vector3()).length()
  controls.target.copy(center)
  camera.position.copy(center).add(new Vector3(size * 0.75, size * 0.65, size).normalize().multiplyScalar(size * 1.7))
  controls.minDistance = size * 0.15
  controls.maxDistance = size * 5
  controls.update()
}

async function loadModel(src: string) {
  const current = ++request
  error.value = ''
  try {
    const result = await new GLTFLoader().loadAsync(src)
    if (current !== request) {
      disposeModel(result.scene)
      return
    }
    if (model && scene) {
      scene.remove(model)
      disposeModel(model)
    }
    model = result.scene
    scene?.add(model)
    resetView()
    resize()
  } catch {
    if (current === request) error.value = '三维模型加载失败，请刷新后重试。'
  }
}

onMounted(() => {
  if (!canvas.value) return
  renderer = new WebGLRenderer({ canvas: canvas.value, antialias: true, alpha: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6))
  scene = new Scene()
  camera = new PerspectiveCamera(38, 1, 0.01, 1000)
  scene.add(new HemisphereLight(0xffffff, 0xa8b9b2, 2.1))
  const light = new DirectionalLight(0xffffff, 2)
  light.position.set(-3, 7, 4)
  scene.add(light)
  controls = new OrbitControls(camera, canvas.value)
  controls.enablePan = false
  controls.maxPolarAngle = Math.PI / 2 - 0.04
  controls.addEventListener('change', () => {
    if (scene && camera && renderer) renderer.render(scene, camera)
  })
  observer = new ResizeObserver(resize)
  observer.observe(canvas.value.parentElement!)
  void loadModel(props.src)
})

watch(() => props.src, src => void loadModel(src))
defineExpose({ resetView })
onBeforeUnmount(() => {
  request++
  observer?.disconnect()
  controls?.dispose()
  if (model) disposeModel(model)
  renderer?.dispose()
})
</script>

<template>
  <div class="fs62-model-viewer">
    <canvas ref="canvas" aria-label="可旋转查看的展台三维模型" />
    <div v-if="error" class="fs62-model-error" role="alert">{{ error }}</div>
    <button v-if="showControls" type="button" class="fs62-model-reset" @click="resetView">重置视角</button>
    <p v-if="showControls">拖动旋转 · 滚轮缩放</p>
  </div>
</template>

<style scoped>
.fs62-model-viewer { position: relative; min-height: 400px; height: 100%; background: hsl(var(--muted) / .2); }
canvas { display: block; width: 100%; height: 100%; min-height: 400px; touch-action: none; }
.fs62-model-reset { position: absolute; right: .75rem; top: .75rem; padding: .4rem .65rem; border: 1px solid hsl(var(--border)); border-radius: .4rem; background: hsl(var(--card)); color: hsl(var(--foreground)); }
.fs62-model-viewer p { position: absolute; left: .75rem; bottom: .25rem; color: hsl(var(--muted-foreground)); font-size: .75rem; }
.fs62-model-error { position: absolute; inset: 0; display: grid; place-items: center; color: hsl(var(--destructive)); background: hsl(var(--background) / .85); }
</style>
