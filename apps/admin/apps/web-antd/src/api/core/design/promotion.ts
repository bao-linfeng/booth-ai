import { requestClient } from '#/api/request';

export interface PromotionOptions {
  revision: number;
  fullModelJobId: null | string;
  structureModelJobId: null | string;
  bomVersionId: null | string;
}

export interface PromotionInput {
  requestKey: string;
  expectedRevision: number;
  mode: 'full' | 'structure';
  supplements?: boolean;
  fullModelJobId?: string;
  structureModelJobId?: string;
  bomVersionId: string;
  authorizationBasis: string;
  authorizedScope?: string;
}

const record = (id: string) =>
  `/v1/admin/design/records/${encodeURIComponent(id)}`;

export function getPromotionOptions(id: string) {
  return requestClient.get<PromotionOptions>(`${record(id)}/promotion-options`);
}

export function promoteDesign(id: string, input: PromotionInput) {
  return requestClient.post<
    | { status: 'completed'; schemeCode: string; fullModelJobId: string }
    | { status: 'rendering'; fullModelJobId: string }
  >(`${record(id)}/promote`, input, { timeout: 120_000 });
}

export interface MaterialMapping {
  sku: string;
  erpCode: string;
  productModel: string;
  sourceUnit?: string;
  measurementKind?: 'area' | 'count' | 'length';
  factor?: number;
  productName?: string;
  enabled?: boolean;
  defaultUnit?: null | string;
  referencePrice?: null | string;
  referenceCurrency?: null | string;
  referencePriceBasis?: null | string;
  remark?: null | string;
}

export interface PendingMaterial {
  sku: string;
  sourceUnit: string;
  productName: string;
}

const mappings = '/v1/admin/design/material-mappings';

export function listMaterialMappings(productSystemId: string) {
  return requestClient.get<{
    items: MaterialMapping[];
    pending: PendingMaterial[];
    references: { sku: string; label: string }[];
  }>(mappings, { params: { productSystemId } });
}

export function saveMaterialMapping(
  productSystemId: string,
  input: MaterialMapping & { createOnly?: boolean },
) {
  return requestClient.put<{ success: true }>(mappings, {
    productSystemId,
    ...input,
  });
}

export function deleteMaterialMapping(productSystemId: string, sku: string) {
  return requestClient.delete<{ success: true }>(mappings, {
    params: { productSystemId, sku },
  });
}

export function listSelectableMaterials(
  productSystemId: string,
  includeDisabled = false,
) {
  return requestClient.get<MaterialMapping[]>(`${mappings}/options`, {
    params: { productSystemId, includeDisabled },
  });
}
export function downloadCatalog(productSystemId: string, template: boolean) {
  return requestClient.get<Blob>(`${mappings}/workbook`, {
    params: { productSystemId, template },
    responseType: 'blob',
    responseReturn: 'body',
  });
}
export interface CatalogPreview {
  hash: string;
  valid: boolean;
  committed: boolean;
  results: {
    row: number;
    item: MaterialMapping;
    action: string;
    message: string;
  }[];
}
export function importCatalog(
  productSystemId: string,
  file: File,
  previewHash?: string,
) {
  const form = new FormData();
  form.append('file', file);
  return requestClient.post<CatalogPreview>(`${mappings}/import`, form, {
    params: { productSystemId, previewHash },
  });
}
