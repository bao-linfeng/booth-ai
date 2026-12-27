import type { RouteLocationNormalizedLoaded, RouteLocationRaw } from 'vue-router'

interface Breadcrumb {
  titleKey: string
  to?: RouteLocationRaw
}

export interface BreadcrumbContext {
  image?: string
  themeJobId?: string
}

export function breadcrumbs(route: RouteLocationNormalizedLoaded, context: BreadcrumbContext = {}): Breadcrumb[] {
  const { section, titleKey } = route.meta
  if (typeof titleKey !== 'string') return []
  const current = { titleKey }

  if (section === 'history' && route.name !== 'HistoryDesigns') {
    return [{ titleKey: 'titles.workbenchHistory', to: '/history' }, current]
  }
  if (section === 'projects' && route.name !== 'Projects') {
    return [{ titleKey: 'titles.myProjects', to: '/projects' }, current]
  }
  if (section !== 'design' || route.name === 'Home') return []

  const { from, projectId } = route.query
  if ((route.name === 'Artwork' || route.name === 'SchemeArtwork') && typeof projectId === 'string' && projectId) {
    return [
      { titleKey: 'titles.myProjects', to: '/projects' },
      { titleKey: 'titles.projectDetail', to: { name: 'ProjectDetail', params: { projectId } } },
      current,
    ]
  }
  if (from === 'designs') return [{ titleKey: 'titles.workbenchHistory', to: '/history/designs' }, current]
  if (from === 'matches' || from === 'concepts' || from === 'backgrounds') {
    const categories = {
      matches: 'titles.mySearches',
      concepts: 'aiWorkbench.concepts', backgrounds: 'aiWorkbench.backgrounds',
    }
    return [
      { titleKey: 'titles.workbenchHistory', to: '/history' },
      { titleKey: categories[from], to: '/history/' + from },
      current,
    ]
  }

  const parents: Breadcrumb[] = [{ titleKey: 'titles.aiWorkbench', to: '/' }]
  const schemeCode = route.name === 'Editor' && typeof route.query.schemeCode === 'string'
    ? route.query.schemeCode : route.params.code
  if (route.name === 'Editor' && !schemeCode) {
    parents.push({ titleKey: 'titles.designStudio', to: '/design' })
  }
  if (schemeCode || ['CustomRequest', 'Theme', 'Artwork'].includes(String(route.name))) {
    parents.push({ titleKey: 'titles.aiSelection', to: '/match' })
  }
  if (schemeCode && route.name !== 'SchemeDetail') {
    const { matchId, image } = route.query
    parents.push({
      titleKey: 'titles.schemeDetail',
      to: { name: 'SchemeDetail', params: { code: schemeCode }, query: { matchId, image: context.image || image } },
    })
  }
  if (context.themeJobId) {
    parents.push({ titleKey: 'titles.themeJob', to: { name: 'Theme', params: { jobId: context.themeJobId } } })
  }
  return [...parents, current]
}
