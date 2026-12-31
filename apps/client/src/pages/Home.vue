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
    <main id="main-content" class="studio-page workbench-page">
      <section class="workbench-hero" aria-labelledby="workbench-title">
        <div class="workbench-hero__copy">
          <p class="workbench-kicker">{{ t('aiWorkbench.eyebrow') }}</p>
          <h1 class="studio-hero-title" id="workbench-title">{{ t('aiWorkbench.heading') }}</h1>
          <p class="workbench-lede">{{ t('aiWorkbench.intro') }}</p>
        </div>
        <div class="workbench-hero__mark" aria-hidden="true">
          <Box class="size-36" :stroke-width="1" />
        </div>
        <div class="workbench-orbit workbench-orbit--one" aria-hidden="true" />
        <div class="workbench-orbit workbench-orbit--two" aria-hidden="true" />
      </section>

      <section class="workbench-section" :aria-label="t('aiWorkbench.sectionHeading')">
        <div class="studio-grid">
          <article v-for="workspace in workspaces" :key="workspace.eyebrow" class="workbench-card studio-panel hover:ring-primary/50 focus-within:ring-primary flex min-w-0 flex-col p-4 md:p-6" :class="workspace.accent">
            <div class="workbench-card__topline">
              <span class="workbench-card__eyebrow">{{ t(workspace.eyebrow) }}</span>
              <component :is="workspace.icon" class="size-5" aria-hidden="true" />
            </div>
            <h2 class="studio-card-title">{{ t(workspace.title) }}</h2>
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
        <div class="workbench-section__heading lg:pe-14 min-[1400px]:pe-0">
          <h2 class="studio-section-title" id="recent-designs">{{ t('aiWorkbench.recent') }}</h2>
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
}

.workbench-hero {
  position: relative;
  display: flex;
  min-height: 210px;
  align-items: center;
  overflow: hidden;
  padding: clamp(1.5rem, 4vw, 3rem);
  border: 1px solid hsl(var(--border));
  border-radius: var(--radius);
  background: linear-gradient(112deg, hsl(var(--card)) 0%, hsl(var(--card)) 54%, hsl(var(--primary) / 0.08) 100%);
}

.workbench-hero__copy { position: relative; z-index: 1; max-width: 680px; }
.workbench-kicker { margin: 0 0 1rem; color: hsl(var(--primary)); font-size: .75rem; font-weight: 700; letter-spacing: .19em; }
.workbench-hero h1 { max-width: 640px; }
.workbench-lede { max-width: 580px; margin: 1.25rem 0 0; color: var(--workbench-muted); font-size: 1rem; line-height: 1.75; }
.workbench-hero__mark { position: absolute; inset-inline-end: 10%; top: 50%; display: grid; color: hsl(var(--primary) / .10); font-size: clamp(4rem, 10vw, 8rem); font-weight: 800; letter-spacing: -.1em; line-height: .78; transform: translateY(-50%) rotate(-8deg); user-select: none; }
.workbench-orbit { position: absolute; border: 1px solid hsl(var(--primary) / .12); border-radius: 50%; pointer-events: none; }
.workbench-orbit--one { inset-inline-end: 5%; top: -42%; width: 400px; height: 400px; }
.workbench-orbit--two { inset-inline-end: -1%; bottom: -92%; width: 420px; height: 420px; }
.workbench-section__heading { display: flex; align-items: center; gap: .75rem; flex-wrap: wrap; justify-content: space-between; margin-bottom: 1.25rem; }
.workbench-card { transition: box-shadow 150ms; }
.workbench-card--blue { background: linear-gradient(150deg, hsl(var(--card)), hsl(var(--primary) / .055)); }
.workbench-card--sand { background: linear-gradient(150deg, hsl(var(--card)), hsl(var(--accent) / .42)); }
.workbench-card--green { background: linear-gradient(150deg, hsl(var(--card)), hsl(var(--secondary) / .5)); }
.workbench-card__topline { display: flex; align-items: center; justify-content: space-between; margin-bottom: 1.25rem; color: hsl(var(--primary)); }
.workbench-card__eyebrow { margin: 0; color: var(--workbench-muted); font-size: .75rem; font-weight: 500; letter-spacing: .16em; }
.workbench-card__description { margin: .75rem 0 1.5rem; color: var(--workbench-muted); font-size: .875rem; line-height: 1.5rem; }
.workbench-card__footer { display: flex; flex-direction: column; gap: .75rem; margin-top: auto; padding-top: 1rem; border-top: 1px solid hsl(var(--border) / .8); }
.workbench-card__footer > span { color: var(--workbench-muted); font-size: .75rem; }
.workbench-card__action { width: fit-content; max-width: 100%; min-height: 2.75rem; height: auto; white-space: normal; padding: .5rem 0; color: var(--workbench-ink); font-weight: 600; }
.workbench-card__action:hover { color: hsl(var(--primary)); background: transparent; }
.workbench-note { display: flex; align-items: center; gap: .75rem; color: var(--workbench-muted); font-size: .75rem; }
.workbench-note p { margin: 0; }
.workbench-note__dot { width: .45rem; height: .45rem; flex: 0 0 auto; border-radius: 50%; background: hsl(var(--primary)); }

.workbench-page:dir(rtl) :is(h1, h2, .workbench-kicker, .workbench-card__eyebrow) { letter-spacing: normal; line-height: 1.5; }

@media (max-width: 560px) {
  .workbench-hero { min-height: auto; align-items: flex-start; padding: 2rem 1rem; }
  .workbench-hero__mark { display: none; }
  .workbench-orbit--one { inset-inline-end: -25%; top: -20%; width: 280px; height: 280px; }
}
</style>
