import { apiFetch } from '@/lib/api-client'
import type { RequestFormPayload } from '@/features/quote-request/form'
import type { DesignBomLayout, DesignBomIssue, DesignBomRow } from './design/bom'
import type { ProjectReceipt } from './quote-requests'

export interface DesignQuoteSnapshot {
  designSnapshot: {
    designId: string
    revision: number
    title: string
    layout: DesignBomLayout | null
    bomRevision: number | null
    bomVersionId: string | null
    files: { kind: string; url: string; name: string }[]
    omissions: string[]
  }
  designBomItems: {
    id: string; productName: string; productModel: string; specificationMm: string; quantity: string
    pricingUnit: string; erpCode: string | null; sourceQuantity: number; sourceUnit: string
    measurementKind: 'count' | 'length' | 'area' | null; sources: DesignBomRow[]; sku: string
  }[]
}

export interface DesignQuoteContext extends DesignQuoteSnapshot {
  bomVersionId: string | null
  issues: Pick<DesignBomIssue, 'severity' | 'message'>[]
  confirmationToken: string | null
}

export interface DesignQuoteRequest extends RequestFormPayload {
  requestKey: string
  designId: string
  expectedRevision: number
  bomVersionId: string
  confirmationToken: string
  confirmed: true
}

export async function loadDesignQuote(designId: string, recalculateRevision?: number) {
  const path = '/api/v1/client/design/records/' + encodeURIComponent(designId) + '/quote-context'
  if (recalculateRevision === undefined) return (await apiFetch<{ data: DesignQuoteContext }>(path)).data
  return (await apiFetch<{ data: DesignQuoteContext }>(path + '/recalculate', {
    method: 'POST', retry: 0, body: { expectedRevision: recalculateRevision },
  })).data
}

export async function submitDesignQuote(body: DesignQuoteRequest) {
  return (await apiFetch<{ data: ProjectReceipt }>('/api/v1/client/design-quote-requests', { method: 'POST', retry: 0, body })).data
}
