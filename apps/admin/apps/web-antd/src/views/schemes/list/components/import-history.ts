import type { ImportCommitResult } from '#/api/core/schemes';

import { requestClient } from '#/api/request';

export interface Batch {
  id: string;
  filename: string;
  operator: string;
  createdAt: string;
  committedAt: null | string;
  status: 'committed' | 'expired' | 'pending';
  created: number;
  updated: number;
  failed: number;
  retryOf: null | string;
}
export interface Detail {
  codes: null | string[];
  failed: ImportCommitResult['failed'];
  status: string;
}
const url = '/v1/admin/scheme-imports';
export const batches = (page: number) =>
  requestClient.get<Batch[]>(url, { params: { page } });
export const details = (id: string) =>
  requestClient.get<Detail>(`${url}/${id}`);

export function failureReport(rows: Detail['failed']) {
  return [
    '工作表\t行号\t方案编号\t失败原因',
    ...rows.map((row) =>
      [row.sheetName, row.rowNumber, row.code, row.reason]
        .map((value) =>
          String(value)
            .replaceAll(/[\t\r\n]/g, ' ')
            .replace(/^\s*[=+@-]/, "'$&"),
        )
        .join('\t'),
    ),
  ].join('\n');
}
