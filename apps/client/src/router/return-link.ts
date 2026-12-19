import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'

// 仅识别站内来源标识，直接访问详情页时使用该页面的默认上级。
export function useReturnLink(fallback: string) {
  const route = useRoute()
  const { t } = useI18n()
  return computed(() => {
    const { from, projectId } = route.query
    if ((route.name === 'ArtworkJob' || route.name === 'ArtworkGeneration') && typeof projectId === 'string' && projectId) {
      return { to: '/projects/' + encodeURIComponent(projectId), label: t('nav.backToProject') }
    }
    if (from === 'matches') return { to: '/history/matches', label: t('nav.backToMatches') }
    if (from === 'designs' || from === 'concepts' || from === 'backgrounds') {
      return { to: '/history/' + from, label: t('nav.backToHistory') }
    }
    return { to: fallback, label: '' }
  })
}
