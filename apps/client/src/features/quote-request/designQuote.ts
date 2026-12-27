const enabled = import.meta.env.VITE_DESIGN_QUOTE_ENABLED
export const designQuoteEnabled = enabled === 'true' || (enabled === undefined && import.meta.env.DEV)

export function designQuoteLink({ designId, revision }: { designId: string; revision: number }) {
  return { path: '/design/' + encodeURIComponent(designId) + '/quote', query: { revision, from: 'designs' } }
}
