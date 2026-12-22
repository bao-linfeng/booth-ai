<script setup lang="ts">
defineProps<{ tone: string }>()
</script>

<template>
  <svg :data-plan-tone="tone" viewBox="0 0 64 48" fill="currentColor" fill-opacity=".16"
    stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true">
    <g v-if="tone === 'meeting'">
      <path d="M12 17v14l9 4v-9l-9-4m40-5v14l-9 4v-9l9-4M32 24v13m-7 0h14" />
      <ellipse cx="32" cy="19" rx="16" ry="8" fill-opacity=".5" />
    </g>
    <path v-else-if="tone === 'other'" d="M14 23V12Q32 4 50 12V23L56 25V38H8V25ZM14 23H50V32H14ZM12 38V42M52 38V42" />
    <g v-else-if="tone === 'display' || tone === 'counter'">
      <path d="M9 15L24 8L55 14V34L40 42L9 35ZM9 15L40 22L55 14M40 22V42" />
      <path v-if="tone === 'display'" d="M9 25L40 32L55 24M24 8V21L9 28" />
      <path v-else d="M7 14L24 6L57 13L40 22Z" fill-opacity=".55" />
    </g>
    <path v-else-if="tone === 'column'" d="M27 8L32 5L37 8V40L32 43L27 40ZM27 8L32 11L37 8M32 11V43" />
    <g v-else>
      <path d="M11 15L46 5V32L11 43Z" :fill-opacity="tone === 'bare' ? 0 : .28" />
      <path v-if="tone === 'bare'" d="M28 10V38M11 28L46 18" />
      <path v-else :d="tone === 'thick' ? 'M46 5L56 10V37L21 47L11 43M46 32L56 37' : 'M46 5L50 7V34L15 45L11 43M46 32L50 34'" fill-opacity=".48" />
    </g>
  </svg>
</template>

<style scoped>
svg[data-plan-tone] { width: 3rem; height: 2.25rem; color: hsl(var(--plan-color)); }
</style>
