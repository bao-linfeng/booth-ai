<script setup lang="ts">
import { ArrowLeft, ImagePlus, Ruler, Sparkles } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import MainLayout from '@/layouts/MainLayout.vue'
import { Button } from '@/components/ui/button'

const { t } = useI18n()
</script>

<template>
  <MainLayout>
    <main id="main-content" class="fs62-page">
      <RouterLink class="fs62-back" to="/ai-workbench">
        <ArrowLeft class="size-4" aria-hidden="true" />
        {{ t('fs62Studio.back') }}
      </RouterLink>

      <header class="fs62-header">
        <div>
          <p class="fs62-kicker">FS62 STUDIO · BOOTH DESIGN</p>
          <h1>{{ t('fs62Studio.heading') }}</h1>
          <p class="fs62-intro">{{ t('fs62Studio.intro') }}</p>
        </div>
        <div class="fs62-stamp" aria-label="FS62 Studio">FS<span>62</span></div>
      </header>

      <section class="fs62-options" aria-label="选择设计起点">
        <article class="fs62-option fs62-option--reference">
          <div class="fs62-option__icon"><ImagePlus class="size-5" aria-hidden="true" /></div>
          <p class="fs62-option__eyebrow">{{ t('fs62Studio.referenceEyebrow') }}</p>
          <h2>{{ t('fs62Studio.referenceTitle') }}</h2>
          <p>{{ t('fs62Studio.referenceDescription') }}</p>
          <ul>
            <li>{{ t('fs62Studio.referenceFeatureOne') }}</li>
            <li>{{ t('fs62Studio.referenceFeatureTwo') }}</li>
          </ul>
          <Button class="fs62-option__button" disabled>
            {{ t('fs62Studio.referenceUnavailable') }}
            <Ruler class="size-4" aria-hidden="true" />
          </Button>
        </article>

        <article class="fs62-option fs62-option--concept">
          <div class="fs62-option__icon"><Sparkles class="size-5" aria-hidden="true" /></div>
          <p class="fs62-option__eyebrow">{{ t('fs62Studio.conceptEyebrow') }}</p>
          <h2>{{ t('fs62Studio.conceptTitle') }}</h2>
          <p>{{ t('fs62Studio.conceptDescription') }}</p>
          <ul>
            <li>{{ t('fs62Studio.conceptFeatureOne') }}</li>
            <li>{{ t('fs62Studio.conceptFeatureTwo') }}</li>
          </ul>
          <Button class="fs62-option__button" disabled>
            {{ t('fs62Studio.conceptUnavailable') }}
            <Sparkles class="size-4" aria-hidden="true" />
          </Button>
        </article>
      </section>

      <aside class="fs62-status" role="status">
        <span class="fs62-status__mark" aria-hidden="true">i</span>
        <p>{{ t('fs62Studio.status') }}</p>
      </aside>
    </main>
  </MainLayout>
</template>

<style scoped>
.fs62-page { width: min(100% - 2rem, 1120px); margin: 0 auto; padding: 2rem 0 4rem; }
.fs62-back { display: inline-flex; align-items: center; gap: .5rem; color: hsl(var(--muted-foreground)); font-size: .85rem; text-decoration: none; }
.fs62-back:hover { color: hsl(var(--foreground)); }
.fs62-header { display: flex; align-items: center; justify-content: space-between; gap: 2rem; margin: 3.25rem 0 2.5rem; }
.fs62-kicker { margin: 0 0 .8rem; color: hsl(var(--primary)); font-size: .7rem; font-weight: 700; letter-spacing: .18em; }
.fs62-header h1 { margin: 0; color: hsl(var(--foreground)); font-size: clamp(2.2rem, 5vw, 3.5rem); font-weight: 600; letter-spacing: -.05em; line-height: 1.08; }
.fs62-intro { max-width: 650px; margin: 1rem 0 0; color: hsl(var(--muted-foreground)); line-height: 1.8; }
.fs62-stamp { display: grid; width: 112px; height: 112px; flex: 0 0 auto; place-content: center; border: 1px solid hsl(var(--primary) / .3); border-radius: 50%; color: hsl(var(--primary)); font-size: 1.4rem; font-weight: 800; letter-spacing: -.08em; transform: rotate(-12deg); }
.fs62-stamp span { font-size: 2rem; line-height: .9; }
.fs62-options { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1rem; }
.fs62-option { display: flex; min-height: 380px; flex-direction: column; padding: clamp(1.4rem, 3vw, 2rem); border: 1px solid hsl(var(--border)); border-radius: 1rem; background: hsl(var(--card)); }
.fs62-option--reference { background: linear-gradient(145deg, hsl(var(--card)), hsl(var(--primary) / .06)); }
.fs62-option--concept { background: linear-gradient(145deg, hsl(var(--card)), hsl(var(--accent) / .44)); }
.fs62-option__icon { display: grid; width: 2.6rem; height: 2.6rem; place-items: center; border-radius: .75rem; background: hsl(var(--primary) / .1); color: hsl(var(--primary)); }
.fs62-option__eyebrow { margin: 1.8rem 0 .55rem; color: hsl(var(--muted-foreground)); font-size: .65rem; font-weight: 700; letter-spacing: .16em; }
.fs62-option h2 { margin: 0; color: hsl(var(--foreground)); font-size: 1.55rem; font-weight: 600; letter-spacing: -.035em; }
.fs62-option > p:not(.fs62-option__eyebrow) { margin: .75rem 0 0; color: hsl(var(--muted-foreground)); font-size: .9rem; line-height: 1.75; }
.fs62-option ul { display: grid; gap: .55rem; margin: 1.2rem 0 1.5rem; padding-inline-start: 1.1rem; color: hsl(var(--muted-foreground)); font-size: .82rem; }
.fs62-option__button { justify-content: space-between; width: 100%; margin-top: auto; }
.fs62-status { display: flex; align-items: flex-start; gap: .75rem; margin-top: 1.25rem; padding: 1rem 1.1rem; border: 1px solid hsl(var(--border)); border-radius: .75rem; color: hsl(var(--muted-foreground)); font-size: .8rem; line-height: 1.7; }
.fs62-status p { margin: 0; }
.fs62-status__mark { display: grid; width: 1.2rem; height: 1.2rem; flex: 0 0 auto; place-items: center; border: 1px solid currentColor; border-radius: 50%; font-size: .7rem; }
@media (max-width: 700px) { .fs62-options { grid-template-columns: 1fr; } .fs62-header { align-items: flex-start; } .fs62-stamp { width: 76px; height: 76px; font-size: 1rem; } .fs62-stamp span { font-size: 1.45rem; } .fs62-option { min-height: 340px; } }
</style>
