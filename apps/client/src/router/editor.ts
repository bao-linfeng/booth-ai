import type { LocationQuery } from 'vue-router'

export function editorPath(id: string) {
  return `/editor/${encodeURIComponent(id)}`
}

// 保留返回来源，切换视图时清理只需使用一次的生成参数。
export function editorQuery(query: LocationQuery, view: string) {
  const { generated, generate, backgroundJobId, layoutView, ...rest } = query
  return { ...rest, view }
}
