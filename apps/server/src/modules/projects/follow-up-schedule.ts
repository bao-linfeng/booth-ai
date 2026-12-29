import { isQuotationEmailFollowUpSql } from './quotation-delivery.js';

export const followUpTimeZone = 'Asia/Shanghai';

/** 保持和系统发信不改变排期。历史人工跟进沿用原语义，无时间即取消，不能跳过取消记录。 */
export function nextFollowUpSql(projectAlias: string): string {
  return `(SELECT CASE WHEN e.payload->>'status' IN ('won','lost','closed') THEN NULL
                  ELSE (e.payload->>'nextFollowUpAt')::timestamptz END
    FROM project_events e
    WHERE e.project_id=${projectAlias}.id AND e.kind='follow-up'
      AND e.payload->>'nextFollowUpAction' IS DISTINCT FROM 'keep'
      AND NOT ${isQuotationEmailFollowUpSql('e')}
    ORDER BY e.created_at DESC,e.id DESC LIMIT 1)`;
}

/** 当天 0 点（按 followUpTimeZone） */
export const todayStartSql = `(date_trunc('day',now() AT TIME ZONE '${followUpTimeZone}') AT TIME ZONE '${followUpTimeZone}')`;

export const activeStatusesSql = `('pending','following','quoted')`;
