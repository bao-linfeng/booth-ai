<script setup lang="ts">
import { ArrowUpRight, Box, Image, Sparkles } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import MainLayout from '@/layouts/MainLayout.vue'
import DesignCollection from '@/features/design/DesignCollection.vue'
import { Button } from '@/components/ui/button'

const { t } = useI18n()
const workspaces = [
  {
    title: 'aiWorkbench.selectionTitle',
    eyebrow: 'aiWorkbench.selectionEyebrow',
    description: 'aiWorkbench.selectionDescription',
    detail: 'aiWorkbench.selectionDetail',
    icon: Sparkles,
    href: '/match',
    accent: 'workbench-card--sand',
    action: 'aiWorkbench.selectionAction',
  },
  {
    title: 'aiWorkbench.designTitle',
    eyebrow: 'aiWorkbench.designEyebrow',
    description: 'aiWorkbench.designDescription',
    detail: 'aiWorkbench.designDetail',
    icon: Box,
    href: '/design',
    accent: 'workbench-card--blue',
    action: 'aiWorkbench.designAction',
  },
  {
    title: 'aiWorkbench.visualTitle',
    eyebrow: 'aiWorkbench.visualEyebrow',
    description: 'aiWorkbench.visualDescription',
    detail: 'aiWorkbench.visualDetail',
    icon: Image,
    href: '/background',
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
          <Box class="size-36" :stroke-width="1" />
        </div>
        <div class="workbench-orbit workbench-orbit--one" aria-hidden="true" />
        <div class="workbench-orbit workbench-orbit--two" aria-hidden="true" />
      </section>

      <section class="workbench-section" :aria-label="t('aiWorkbench.sectionHeading')">
        <div class="workbench-grid">
          <article v-for="workspace in workspaces" :key="workspace.eyebrow" class="workbench-card" :class="workspace.accent">
            <div class="workbench-card__topline">
              <span class="workbench-card__eyebrow">{{ t(workspace.eyebrow) }}</span>
              <component :is="workspace.icon" class="size-5" aria-hidden="true" />
            </div>
            <h2>{{ t(workspace.title) }}</h2>
            <p class="workbench-card__description">{{ t(workspace.description) }}</p>
            <div class="workbench-card__footer">
              <span>{{ t(workspace.detail) }}</span>
              <Button as-child variant="ghost" class="workbench-card__action">
                <RouterLink :to="workspace.href">
                  {{ t(workspace.action) }}
                  <ArrowUpRight class="size-4 rtl:-scale-x-100" aria-hidden="true" />
                </RouterLink>
              </Button>
            </div>
          </article>
        </div>
      </section>

      <section class="workbench-section" aria-labelledby="recent-designs">
        <div class="workbench-section__heading">
          <h2 id="recent-designs">{{ t('aiWorkbench.recent') }}</h2>
          <Button as-child variant="outline" size="sm">
            <RouterLink to="/history/designs">{{ t('aiWorkbench.allRecords') }}<ArrowUpRight class="ms-1 size-4 rtl:-scale-x-100" /></RouterLink>
          </Button>
        </div>
        <DesignCollection recent />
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
  padding: clamp(1.5rem, 3vw, 2.5rem) 0 3rem;
}

.workbench-hero {
  position: relative;
  display: flex;
  min-height: 210px;
  align-items: center;
  overflow: hidden;
  padding: clamp(1.5rem, 4vw, 3rem);
  border: 1px solid hsl(var(--border));
  border-radius: 1.25rem;
  background: linear-gradient(112deg, hsl(var(--card)) 0%, hsl(var(--card)) 54%, hsl(var(--primary) / 0.08) 100%);
}

.workbench-hero__copy { position: relative; z-index: 1; max-width: 680px; }
.workbench-kicker { margin: 0 0 1rem; color: hsl(var(--primary)); font-size: .7rem; font-weight: 700; letter-spacing: .19em; }
.workbench-hero h1 { max-width: 640px; margin: 0; color: var(--workbench-ink); font-size: clamp(2rem, 4.7vw, 3.6rem); font-weight: 600; letter-spacing: -.045em; line-height: 1.1; }
.workbench-lede { max-width: 580px; margin: 1.25rem 0 0; color: var(--workbench-muted); font-size: 1rem; line-height: 1.8; }
.workbench-hero__mark { position: absolute; inset-inline-end: 10%; top: 50%; display: grid; color: hsl(var(--primary) / .10); font-size: clamp(4rem, 10vw, 8rem); font-weight: 800; letter-spacing: -.1em; line-height: .78; transform: translateY(-50%) rotate(-8deg); user-select: none; }
.workbench-orbit { position: absolute; border: 1px solid hsl(var(--primary) / .12); border-radius: 50%; pointer-events: none; }
.workbench-orbit--one { inset-inline-end: 5%; top: -42%; width: 400px; height: 400px; }
.workbench-orbit--two { inset-inline-end: -1%; bottom: -92%; width: 420px; height: 420px; }
.workbench-section { margin-top: clamp(1.25rem, 3vw, 2rem); }
.workbench-section__heading { display: flex; align-items: center; gap: .75rem; flex-wrap: wrap; justify-content: space-between; margin-bottom: 1.25rem; }
.workbench-section h2 { margin: 0; color: var(--workbench-ink); font-size: 1.6rem; font-weight: 600; letter-spacing: -.03em; }
.workbench-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 1rem; }
.workbench-card { display: flex; min-height: 300px; flex-direction: column; padding: 1.4rem; border: 1px solid hsl(var(--border)); border-radius: 1rem; background: hsl(var(--card)); transition: transform .2s ease, border-color .2s ease, box-shadow .2s ease; }
.workbench-card:hover { transform: translateY(-3px); border-color: hsl(var(--primary) / .35); box-shadow: 0 14px 35px hsl(var(--foreground) / .06); }
.workbench-card--blue { background: linear-gradient(150deg, hsl(var(--card)), hsl(var(--primary) / .055)); }
.workbench-card--sand { background: linear-gradient(150deg, hsl(var(--card)), hsl(var(--accent) / .42)); }
.workbench-card--green { background: linear-gradient(150deg, hsl(var(--card)), hsl(var(--secondary) / .5)); }
.workbench-card__topline { display: flex; align-items: center; justify-content: space-between; margin-bottom: 1.25rem; color: hsl(var(--primary)); }
.workbench-card__eyebrow { margin: 0; color: var(--workbench-muted); font-size: .65rem; font-weight: 700; letter-spacing: .16em; }
.workbench-card h2 { margin: 0; color: var(--workbench-ink); font-size: 1.25rem; font-weight: 600; letter-spacing: -.025em; }
.workbench-card__description { margin: .75rem 0 1.5rem; color: var(--workbench-muted); font-size: .9rem; line-height: 1.75; }
.workbench-card__footer { display: flex; flex-direction: column; gap: .75rem; margin-top: auto; padding-top: 1rem; border-top: 1px solid hsl(var(--border) / .8); }
.workbench-card__footer > span { color: var(--workbench-muted); font-size: .7rem; }
.workbench-card__action { width: fit-content; height: auto; gap: .5rem; padding: .25rem 0; color: var(--workbench-ink); font-weight: 600; }
.workbench-card__action:hover { color: hsl(var(--primary)); background: transparent; }
.workbench-note { display: flex; align-items: center; gap: .7rem; margin-top: 1.5rem; color: var(--workbench-muted); font-size: .78rem; }
.workbench-note p { margin: 0; }
.workbench-note__dot { width: .45rem; height: .45rem; flex: 0 0 auto; border-radius: 50%; background: hsl(var(--primary)); }

.workbench-page:dir(rtl) :is(h1, h2, .workbench-kicker, .workbench-card__eyebrow) { letter-spacing: normal; line-height: 1.5; }

@media (max-width: 850px) {
  .workbench-grid { grid-template-columns: 1fr; }
  .workbench-card { min-height: 250px; }
}

@media (max-width: 560px) {
  .workbench-page { width: min(100% - 1.25rem, 1180px); padding-top: 1rem; }
  .workbench-hero { min-height: auto; align-items: flex-start; padding: 2rem 1.4rem; }
  .workbench-hero__mark { display: none; }
  .workbench-orbit--one { inset-inline-end: -25%; top: -20%; width: 280px; height: 280px; }
}
</style>
