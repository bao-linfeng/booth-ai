<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { activeDesignId } from '@/features/fs62-layout/design'
import { listDesigns } from '@/services/api/fs62-designs'
import { useAuthStore } from '@/stores/auth'
import { ArrowUpRight, Box, Image, Sparkles } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import MainLayout from '@/layouts/MainLayout.vue'
import { Button } from '@/components/ui/button'

const { t } = useI18n()
const auth = useAuthStore()
const localId = computed(() => activeDesignId(auth.currentUser?.id))
const page = ref(1)
function hasLocalDraft(key: string) {
  try { return Boolean(localStorage.getItem(key)) } catch { return false }
}
const designs = ref<Awaited<ReturnType<typeof listDesigns>>>()
const failed = ref(false)
const retry = ref(0)
watch([() => auth.currentUser?.id, page, retry], async ([owner], _, cleanup) => {
  let cancelled = false
  cleanup(() => { cancelled = true })
  designs.value = undefined
  failed.value = false
  if (!owner) return
  try {
    const result = await listDesigns(page.value)
    if (!cancelled) designs.value = result
  } catch { if (!cancelled) failed.value = true }
}, { immediate: true })

const workspaces = [
  {
    title: 'aiWorkbench.fs62Title',
    eyebrow: 'aiWorkbench.fs62Eyebrow',
    description: 'aiWorkbench.fs62Description',
    detail: 'aiWorkbench.fs62Detail',
    icon: Box,
    href: '/ai-workbench/fs62',
    accent: 'workbench-card--blue',
    action: 'aiWorkbench.fs62Action',
  },
  {
    title: 'aiWorkbench.selectionTitle',
    eyebrow: 'aiWorkbench.selectionEyebrow',
    description: 'aiWorkbench.selectionDescription',
    detail: 'aiWorkbench.selectionDetail',
    icon: Sparkles,
    href: '/ai-selection',
    accent: 'workbench-card--sand',
    action: 'aiWorkbench.selectionAction',
  },
  {
    title: 'aiWorkbench.visualTitle',
    eyebrow: 'aiWorkbench.visualEyebrow',
    description: 'aiWorkbench.visualDescription',
    detail: 'aiWorkbench.visualDetail',
    icon: Image,
    href: '/ai-workbench/fs62?mode=art',
    accent: 'workbench-card--green',
    action: 'aiWorkbench.visualAction',
  },
]
</script>

<template>
  <MainLayout>
    <main id="main-content" class="workbench-page">
      <section class="workbench-hero" aria-labelledby="workbench-title">
        <div class="workbench-hero__copy">
          <p class="workbench-kicker">{{ t('aiWorkbench.eyebrow') }}</p>
          <h1 id="workbench-title">{{ t('aiWorkbench.heading') }}</h1>
          <p class="workbench-lede">{{ t('aiWorkbench.intro') }}</p>
        </div>
        <div class="workbench-hero__mark" aria-hidden="true">
          <span>FS</span>
          <span>62</span>
          <i />
        </div>
        <div class="workbench-orbit workbench-orbit--one" aria-hidden="true" />
        <div class="workbench-orbit workbench-orbit--two" aria-hidden="true" />
      </section>

      <section class="workbench-section" :aria-label="t('aiWorkbench.myDesigns')">
        <div class="workbench-section__heading">
          <h2>{{ t('aiWorkbench.myDesigns') }}</h2>
          <Button as-child><RouterLink to="/ai-workbench/fs62/workbench?view=layout&fresh=1">{{ t('aiWorkbench.newDesign') }}</RouterLink></Button>
        </div>
        <div class="flex flex-wrap gap-3 text-sm text-muted-foreground">
          <RouterLink v-if="localId" :to="{ path: '/ai-workbench/fs62/workbench', query: { view: 'layout', designId: localId } }">{{ t('aiWorkbench.localDesign') }}</RouterLink>
          <RouterLink v-if="hasLocalDraft('fs62.layout.draft.v1')" to="/ai-workbench/fs62/workbench?view=layout&legacy=layout">{{ t('aiWorkbench.oldLayout') }}</RouterLink>
          <RouterLink v-if="hasLocalDraft('fs62.workbench.draft.v1')" to="/ai-workbench/fs62/workbench?view=art&legacy=workbench">{{ t('aiWorkbench.oldArtwork') }}</RouterLink>
        </div>
        <RouterLink v-if="!auth.currentUser" to="/auth/sign-in?redirect=/ai-workbench">{{ t('aiWorkbench.login') }}</RouterLink>
        <Button v-else-if="failed" variant="outline" @click="retry++">{{ t('aiWorkbench.retry') }}</Button>
        <template v-else-if="designs">
          <p v-if="!designs.items.length" class="text-muted-foreground">{{ t('aiWorkbench.empty') }}</p>
          <RouterLink v-for="design in designs.items" :key="design.designId" class="flex items-center justify-between gap-4 border-b py-3 hover:text-primary"
            :to="{ path: '/ai-workbench/fs62/workbench', query: { view: 'layout', designId: design.designId } }">
            <span class="truncate">{{ design.name }}</span>
            <span class="text-sm text-muted-foreground">{{ new Date(design.updatedAt).toLocaleString() }} · {{ t('aiWorkbench.edit') }}</span>
          </RouterLink>
          <div v-if="designs.total > 10" class="mt-3 flex justify-end gap-2">
            <Button variant="outline" :disabled="page === 1" @click="page--">{{ t('aiWorkbench.prev') }}</Button>
            <Button variant="outline" :disabled="page * 10 >= designs.total" @click="page++">{{ t('aiWorkbench.next') }}</Button>
          </div>
        </template>
        <p v-else>{{ t('aiWorkbench.loading') }}</p>
      </section>

      <section class="workbench-section" aria-labelledby="workbench-spaces-title">
        <div class="workbench-section__heading">
          <div>
            <p class="workbench-kicker">{{ t('aiWorkbench.sectionEyebrow') }}</p>
            <h2 id="workbench-spaces-title">{{ t('aiWorkbench.sectionHeading') }}</h2>
          </div>
          <span class="workbench-count">{{ t('aiWorkbench.count') }}</span>
        </div>

        <div class="workbench-grid">
          <article v-for="(workspace, index) in workspaces" :key="workspace.eyebrow" class="workbench-card" :class="workspace.accent">
            <div class="workbench-card__topline">
              <span class="workbench-card__index">0{{ index + 1 }}</span>
              <component :is="workspace.icon" class="size-5" aria-hidden="true" />
            </div>
            <p class="workbench-card__eyebrow">{{ t(workspace.eyebrow) }}</p>
            <h3>{{ t(workspace.title) }}</h3>
            <p class="workbench-card__description">{{ t(workspace.description) }}</p>
            <div class="workbench-card__footer">
              <span>{{ t(workspace.detail) }}</span>
              <Button as-child variant="ghost" class="workbench-card__action">
                <RouterLink :to="workspace.href">
                  {{ t(workspace.action) }}
                  <ArrowUpRight class="size-4" aria-hidden="true" />
                </RouterLink>
              </Button>
            </div>
          </article>
        </div>
      </section>

      <footer class="workbench-note">
        <span class="workbench-note__dot" aria-hidden="true" />
        <p>{{ t('aiWorkbench.disclaimer') }}</p>
      </footer>
    </main>
  </MainLayout>
</template>

<style scoped>
.workbench-page {
  --workbench-ink: hsl(var(--foreground));
  --workbench-muted: hsl(var(--muted-foreground));
  width: min(100% - 2rem, 1180px);
  margin: 0 auto;
  padding: clamp(2rem, 5vw, 4.5rem) 0 3rem;
}

.workbench-hero {
  position: relative;
  display: flex;
  min-height: 310px;
  align-items: center;
  overflow: hidden;
  padding: clamp(2rem, 6vw, 5rem);
  border: 1px solid hsl(var(--border));
  border-radius: 1.25rem;
  background: linear-gradient(112deg, hsl(var(--card)) 0%, hsl(var(--card)) 54%, hsl(var(--primary) / 0.08) 100%);
}

.workbench-hero__copy { position: relative; z-index: 1; max-width: 680px; }
.workbench-kicker { margin: 0 0 1rem; color: hsl(var(--primary)); font-size: .7rem; font-weight: 700; letter-spacing: .19em; }
.workbench-hero h1 { max-width: 640px; margin: 0; color: var(--workbench-ink); font-size: clamp(2rem, 4.7vw, 3.6rem); font-weight: 600; letter-spacing: -.045em; line-height: 1.1; }
.workbench-lede { max-width: 580px; margin: 1.25rem 0 0; color: var(--workbench-muted); font-size: 1rem; line-height: 1.8; }
.workbench-hero__mark { position: absolute; right: 10%; top: 50%; display: grid; color: hsl(var(--primary) / .10); font-size: clamp(4rem, 10vw, 8rem); font-weight: 800; letter-spacing: -.1em; line-height: .78; transform: translateY(-50%) rotate(-8deg); user-select: none; }
.workbench-hero__mark i { position: absolute; right: -1.4rem; top: 48%; width: 1.2rem; height: 1.2rem; border-radius: 50%; background: hsl(var(--primary) / .48); }
.workbench-orbit { position: absolute; border: 1px solid hsl(var(--primary) / .12); border-radius: 50%; pointer-events: none; }
.workbench-orbit--one { right: 5%; top: -42%; width: 400px; height: 400px; }
.workbench-orbit--two { right: -1%; bottom: -92%; width: 420px; height: 420px; }
.workbench-section { margin-top: clamp(2.5rem, 6vw, 4.5rem); }
.workbench-section__heading { display: flex; align-items: end; justify-content: space-between; margin-bottom: 1.25rem; }
.workbench-section__heading .workbench-kicker { margin-bottom: .55rem; }
.workbench-section h2 { margin: 0; color: var(--workbench-ink); font-size: 1.6rem; font-weight: 600; letter-spacing: -.03em; }
.workbench-count { color: var(--workbench-muted); font-size: .75rem; letter-spacing: .12em; }
.workbench-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 1rem; }
.workbench-card { display: flex; min-height: 300px; flex-direction: column; padding: 1.4rem; border: 1px solid hsl(var(--border)); border-radius: 1rem; background: hsl(var(--card)); transition: transform .2s ease, border-color .2s ease, box-shadow .2s ease; }
.workbench-card:hover { transform: translateY(-3px); border-color: hsl(var(--primary) / .35); box-shadow: 0 14px 35px hsl(var(--foreground) / .06); }
.workbench-card--blue { background: linear-gradient(150deg, hsl(var(--card)), hsl(var(--primary) / .055)); }
.workbench-card--sand { background: linear-gradient(150deg, hsl(var(--card)), hsl(var(--accent) / .42)); }
.workbench-card--green { background: linear-gradient(150deg, hsl(var(--card)), hsl(var(--secondary) / .5)); }
.workbench-card__topline { display: flex; align-items: center; justify-content: space-between; color: hsl(var(--primary)); }
.workbench-card__index { color: var(--workbench-muted); font-size: .75rem; font-variant-numeric: tabular-nums; }
.workbench-card__eyebrow { margin: 2rem 0 .55rem; color: var(--workbench-muted); font-size: .65rem; font-weight: 700; letter-spacing: .16em; }
.workbench-card h3 { margin: 0; color: var(--workbench-ink); font-size: 1.25rem; font-weight: 600; letter-spacing: -.025em; }
.workbench-card__description { margin: .75rem 0 1.5rem; color: var(--workbench-muted); font-size: .9rem; line-height: 1.75; }
.workbench-card__footer { display: flex; flex-direction: column; gap: .75rem; margin-top: auto; padding-top: 1rem; border-top: 1px solid hsl(var(--border) / .8); }
.workbench-card__footer > span { color: var(--workbench-muted); font-size: .7rem; }
.workbench-card__action { width: fit-content; height: auto; gap: .5rem; padding: .25rem 0; color: var(--workbench-ink); font-weight: 600; }
.workbench-card__action:hover { color: hsl(var(--primary)); background: transparent; }
.workbench-note { display: flex; align-items: center; gap: .7rem; margin-top: 1.5rem; color: var(--workbench-muted); font-size: .78rem; }
.workbench-note p { margin: 0; }
.workbench-note__dot { width: .45rem; height: .45rem; flex: 0 0 auto; border-radius: 50%; background: hsl(var(--primary)); }

@media (max-width: 850px) {
  .workbench-grid { grid-template-columns: 1fr; }
  .workbench-card { min-height: 250px; }
}

@media (max-width: 560px) {
  .workbench-page { width: min(100% - 1.25rem, 1180px); padding-top: 1rem; }
  .workbench-hero { min-height: 330px; align-items: flex-start; padding: 2rem 1.4rem; }
  .workbench-hero__mark { right: 8%; top: auto; bottom: 1.8rem; font-size: 4.5rem; transform: rotate(-8deg); }
  .workbench-orbit--one { right: -25%; top: -20%; width: 280px; height: 280px; }
}
</style>
