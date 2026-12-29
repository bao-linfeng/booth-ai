import type {
  Asset,
  ContactMethod,
  MatchingSummary,
  Project,
  ProjectDetail,
  ProjectEvent,
  ProjectStatus,
  QuotationItem,
} from '#/api/core/projects';

import { formatDateTime } from '@vben/utils';

import {
  poolReasonLabels,
  projectEventLabels,
  statusLabels,
} from '#/api/core/projects';
import { REASON_MESSAGES } from '#/api/reason-messages';

export interface SummaryItem {
  label: string;
  value: string;
}

export const terminalStatuses: ProjectStatus[] = ['won', 'lost', 'closed'];

const endActionLabels: Partial<Record<ProjectStatus, string>> = {
  won: '标记成交',
  lost: '标记未成交',
  closed: '关闭项目',
};

/** 项目可结束到的终态；已结束的项目没有（重开不算结束） */
export function endStatuses(
  project: Pick<ProjectDetail, 'status' | 'statusTransitions'>,
): ProjectStatus[] {
  if (terminalStatuses.includes(project.status)) return [];
  return project.statusTransitions.filter((status) =>
    terminalStatuses.includes(status),
  );
}

/** 「结束项目」入口文案：只有一种结束方式时直接用该动作命名，如待跟进只能「关闭项目」 */
export function endActionLabel(statuses: ProjectStatus[]) {
  const [only] = statuses;
  return (statuses.length === 1 && only && endActionLabels[only]) || '结束项目';
}

/** 状态标签颜色（Ant Design Tag color） */
export const statusColors: Record<ProjectStatus, string> = {
  pending: 'default',
  following: 'blue',
  quoted: 'orange',
  won: 'green',
  lost: 'red',
  closed: 'red',
};

const followUpTimeZone = 'Asia/Shanghai';
const shanghaiDate = (value: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: followUpTimeZone }).format(
    value,
  );

/**
 * 未结束项目的下次跟进是否逾期 / 今天到期（今天按上海时区，与工作台和列表筛选口径一致）。
 */
export function followUpUrgency(
  project: { nextFollowUpAt: null | string; status: ProjectStatus },
  now = new Date(),
): 'overdue' | 'today' | undefined {
  if (!project.nextFollowUpAt || terminalStatuses.includes(project.status))
    return undefined;
  const next = new Date(project.nextFollowUpAt);
  if (next < now) return 'overdue';
  return shanghaiDate(next) === shanghaiDate(now) ? 'today' : undefined;
}

/** 联系类型，也用作报价发送渠道；历史事件中的自由文本渠道按原文显示 */
export const contactMethodLabels: Record<ContactMethod, string> = {
  phone: '电话',
  email: '邮件',
  customer_service: '客服',
  meeting: '会议',
  other: '其他',
};

/** 进入终态时 outcome 字段在不同目标状态下的含义 */
export const outcomeLabels: Partial<Record<ProjectStatus, string>> = {
  won: '成交结果',
  lost: '未成交原因',
  closed: '关闭原因',
};

export const matchTypeLabels: Record<MatchingSummary['matchType'], string> = {
  direct: '直接匹配',
  reference: '参考方案（存在差异）',
  random: '随机推荐',
  unmatched: '不满足确认条件',
};

export const entryPointLabels: Record<string, string> = {
  design: '展台设计',
  design_editor: '设计编辑器',
  design_history: '设计历史',
  scheme_detail: '方案详情',
  bill_of_materials: '物料清单',
  theme_result: 'AI 换主题结果',
  matching_results: '方案匹配结果',
  su: 'SU 设计',
};

export const scopeLabels: Record<string, string> = {
  materials: '材料采购',
  graphics: '品牌画面',
  transport: '运输',
  installation: '搭建',
  other: '其他',
};

const kindByScope: Record<string, QuotationItem['kind']> = {
  materials: 'material',
  graphics: 'graphic',
  transport: 'transport',
  installation: 'installation',
  other: 'other',
};

export function quotationGaps(project: Project, lines: QuotationItem[]) {
  const bom = project.materials.bom?.items ?? [];
  const codes =
    project.request.scopeCodes ?? (bom.length > 0 ? ['materials'] : []);
  const missing = codes
    .filter(
      (code) =>
        (code !== 'materials' || bom.length === 0) &&
        !lines.some((line) => line.kind === kindByScope[code]),
    )
    .map((code) => `未报价：${scopeLabels[code] ?? code}`);
  if (codes.includes('materials')) {
    const imported = new Set(lines.map((line) => line.bomItemId));
    for (const item of bom) {
      if (!imported.has(item.id))
        missing.push(`清单第 ${item.ordinal} 行「${item.productName}」未导入`);
    }
  }
  return missing;
}

export const materialStatusLabels: Record<string, string> = {
  available: '已就绪',
  confirmed: '已确认',
  pending: '待生成',
  missing: '缺失',
};

const imageExtension = /\.(?:avif|bmp|gif|jpe?g|png|svg|webp)$/i;

/** 历史快照可能缺少 mimeType，此时按文件扩展名判断。 */
export function isImageAsset(asset: Asset): boolean {
  return asset.mimeType
    ? asset.mimeType.startsWith('image/')
    : imageExtension.test(asset.filename);
}

const optionFields: [string, string][] = [
  ['productSystemId', '产品体系'],
  ['styleIds', '风格'],
  ['industryIds', '行业'],
  ['budgetTierId', '预算档位'],
  ['zoneIds', '功能区'],
  ['requiredZoneIds', '必须包含的功能区'],
  ['excludedZoneIds', '排除的功能区'],
  ['featureIds', '功能特征'],
  ['requiredFeatureIds', '必须包含的特征'],
  ['excludedFeatureIds', '排除的特征'],
];

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

function positive(value: unknown): number | undefined {
  return typeof value === 'number' && value > 0 ? value : undefined;
}

function strings(value: unknown): string[] {
  const list = Array.isArray(value) ? value : [value];
  return list.filter((item): item is string => typeof item === 'string');
}

const metres = (mm: number) => `${mm / 1000} m`;

/** 把确认条件转成销售可读的条目，未设置的条件不展示。 */
export function requirementSummary(
  requirement: Record<string, unknown> | undefined,
  optionLabels: Record<string, string>,
): SummaryItem[] {
  if (!requirement) return [];
  const items: SummaryItem[] = [];
  const length = positive(requirement.lengthMm);
  const width = positive(requirement.widthMm);
  if (length && width)
    items.push({
      label: '展位尺寸',
      value: `${length / 1000} × ${width / 1000} m`,
    });
  else if (length) items.push({ label: '展位长度', value: metres(length) });
  else if (width) items.push({ label: '展位宽度', value: metres(width) });
  const boothSpace = text(requirement.boothSpaceId);
  if (!length && !width && boothSpace)
    items.push({
      label: '展位规格',
      value: optionLabels[boothSpace] ?? '已删除的选项',
    });
  const height = positive(requirement.maxHeightMm);
  if (height) items.push({ label: '限高', value: metres(height) });
  const area = positive(requirement.areaM2);
  if (area) items.push({ label: '面积', value: `${area} ㎡` });
  const openings = positive(requirement.openingCount);
  if (openings) items.push({ label: '开口', value: `${openings} 面开口` });
  for (const [field, label] of optionFields) {
    const ids = strings(requirement[field]);
    if (ids.length > 0)
      items.push({
        label,
        value: ids.map((id) => optionLabels[id] ?? '已删除的选项').join('、'),
      });
  }
  const keywords = strings(requirement.keywords);
  if (keywords.length > 0)
    items.push({ label: '关键词', value: keywords.join('、') });
  return items;
}

function quoteEvidence(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const evidence = value as Record<string, unknown>;
  const channel = text(evidence.channel) ?? '';
  const sent = `${formatDateTime(String(evidence.sentAt))} 通过${contactMethodLabels[channel as ContactMethod] ?? channel}发送`;
  return evidence.type === 'platform'
    ? `平台报价 r${String(evidence.quotationRevision)}，${sent}`
    : `外部报价「${text(evidence.reference) ?? '未填写'}」，${sent}`;
}

function followUpSchedule(payload: ProjectEvent['payload']) {
  if (payload.nextFollowUpAction === 'cancel') return '已取消预约';
  if (payload.nextFollowUpAction === 'keep') return '保持不变';
  const next = text(payload.nextFollowUpAt);
  return next && formatDateTime(next);
}

function compact(items: [string, string | undefined][]): SummaryItem[] {
  return items
    .filter((item): item is [string, string] => !!item[1])
    .map(([label, value]) => ({ label, value }));
}

/** 把事件 payload 转成时间线标题与明细，未知事件回退为原始数据。 */
export function eventSummary(event: ProjectEvent): {
  lines: SummaryItem[];
  title: string;
} {
  const payload = event.payload;
  switch (event.kind) {
    case 'accepted': {
      if (payload.assigneeAdminId === null) {
        const reason = poolReasonLabels[String(payload.poolReason)];
        return {
          title: `受理项目，进入待分配${reason ? `（原因：${reason}）` : ''}`,
          lines: [],
        };
      }
      return {
        title: `受理项目，分配给 ${event.assigneeName ?? '承接人'}`,
        lines: [],
      };
    }
    case 'assignment': {
      if (payload.selfClaimed === true)
        return {
          title: `${event.assigneeName ?? event.actorName ?? '承接人'} 领取项目`,
          lines: [],
        };
      return {
        title:
          payload.fromAdminId === null
            ? `分配承接人：→ ${event.assigneeName ?? '新承接人'}`
            : `改派承接人：${event.fromAssigneeName ?? '原承接人'} → ${event.assigneeName ?? '新承接人'}`,
        lines: compact([['原因', text(payload.reason)]]),
      };
    }
    case 'claimed': {
      return { title: '客户登录后认领项目', lines: [] };
    }
    case 'follow-up': {
      const from = payload.fromStatus as ProjectStatus | undefined;
      const to = payload.status as ProjectStatus | undefined;
      const method = String(payload.contactMethod ?? '');
      const changed =
        from && to && from !== to
          ? `，状态 ${statusLabels[from]} → ${statusLabels[to]}`
          : '';
      if (payload.source === 'quotation_email')
        return {
          title: `报价邮件 r${String(payload.quotationRevision)} 已入队${changed}`,
          lines: [],
        };
      return {
        title: `${contactMethodLabels[method as ContactMethod] ?? method}跟进${changed}`,
        lines: compact([
          [
            '联系时间',
            text(payload.contactedAt) &&
              formatDateTime(String(payload.contactedAt)),
          ],
          ['跟进内容', text(payload.content)],
          [(to && outcomeLabels[to]) ?? '结果说明', text(payload.outcome)],
          ['重开原因', text(payload.reopenReason)],
          ['报价依据', quoteEvidence(payload.quoteEvidence)],
          ['客户可见结果', text(payload.publicResult)],
          ['下次跟进', followUpSchedule(payload)],
        ]),
      };
    }
    case 'legacy_import': {
      return {
        title: '历史定制需求迁入',
        lines: compact([
          ['迁入说明', text(payload.reason)],
          ['历史跟进', text(payload.content)],
        ]),
      };
    }
    case 'public-result': {
      return {
        title: '更新客户说明',
        lines: [
          {
            label: '客户可见内容',
            value: text(payload.publicResult) ?? '（已撤下）',
          },
        ],
      };
    }
    case 'quotation': {
      return {
        title: `保存报价修订 r${String(payload.quotationRevision)}`,
        lines: compact([['修改原因', text(payload.changeReason)]]),
      };
    }
    case 'quotation-email': {
      const delivered = payload.status === 'delivered';
      const reason =
        payload.errorCode === 'QUOTATION_EXPIRED'
          ? '发送前报价已过期'
          : String(payload.errorCode ?? '未知');
      return {
        title: `报价邮件 r${String(payload.quotationRevision)} ${delivered ? '邮件服务已接受' : '发送失败'}`,
        lines: compact([
          ['收件邮箱', text(payload.recipient)],
          ['失败原因', delivered ? undefined : reason],
        ]),
      };
    }
    case 'scheme': {
      return {
        title: text(payload.fromSchemeCode)
          ? `重新关联方案 ${String(payload.fromSchemeCode)} → ${String(payload.schemeCode)}`
          : `确认关联方案 ${String(payload.schemeCode)}`,
        lines: compact([['客户确认依据', text(payload.confirmationNote)]]),
      };
    }
    default: {
      return {
        title: projectEventLabels[event.kind] ?? event.kind,
        lines: [{ label: '记录', value: JSON.stringify(payload) }],
      };
    }
  }
}

type FailureResponse = null | {
  response?: { data?: { error?: { details?: unknown; reason?: string } } };
};

/**
 * 报价待补项的中文说明，含历史修订的校验项。
 */
export const validationIssueLabels: Record<string, string> = {
  DESIGN_BOM_MISSING: '没有可用的冻结清单',
  DESIGN_BOM_INVALID: '工程清单无效，存在算量错误或缺少版本',
  DESIGN_BOM_REVIEW_REQUIRED: '工程警告待复核放行',
  EMPTY_ITEMS: '没有报价行',
  INCLUSIONS_REQUIRED: '未填写包含范围',
  EXCLUSIONS_REQUIRED: '未填写不包含范围',
  TAX_TERMS_REQUIRED: '不含税报价需填写税费说明',
};

/** 待补项转中文；缺价项定位到具体行（按当前列表的行号） */
export function validationIssueText(
  issue: string,
  items: { clientLineId: string; name: string }[],
  bom: { id: string; productName: string; ordinal: number }[] = [],
): string {
  const [code = '', lineId] = issue.split(':');
  const rowIssues: Record<string, string> = {
    COUNT_INVALID: '件数必须为整数',
    ERP_MISSING: '缺 ERP 编码',
    MEASUREMENT_UNCONFIRMED: '未确认计量',
  };
  if (rowIssues[code]) {
    const index = items.findIndex((item) => item.clientLineId === lineId);
    return (
      (index === -1
        ? '有报价行'
        : `第 ${index + 1} 行「${items[index]?.name}」`) + rowIssues[code]
    );
  }
  if (code === 'BOM_MISSING' || code === 'BOM_DUPLICATE') {
    const item = bom.find((row) => row.id === lineId);
    return `清单第 ${item?.ordinal ?? '—'} 行「${item?.productName ?? lineId}」${code === 'BOM_MISSING' ? '未导入' : '重复导入'}`;
  }
  if (code === 'SCOPE_MISSING' && lineId)
    return `未报价：${scopeLabels[lineId] ?? lineId}`;
  if (code === 'PRICE_MISSING') {
    const index = items.findIndex((item) => item.clientLineId === lineId);
    return index === -1
      ? '有报价行缺单价'
      : `第 ${index + 1} 行「${items[index]?.name || '未命名'}」缺单价`;
  }
  return validationIssueLabels[code] ?? issue;
}

export function failureReason(error: unknown): string | undefined {
  return (error as FailureResponse)?.response?.data?.error?.reason;
}

/** 与 reason 对应的补充数据（如 PROJECT_ALREADY_ASSIGNED 的 assigneeName） */
export function failureDetails(error: unknown): Record<string, unknown> {
  const details = (error as FailureResponse)?.response?.data?.error?.details;
  return details && typeof details === 'object'
    ? (details as Record<string, unknown>)
    : {};
}

/** 项目操作失败时在弹窗内保留的说明；草稿始终保留，便于修正后重试。 */
export function operationFailureMessage(error: unknown): string {
  const reason = failureReason(error);
  if (reason === 'PROJECT_REVISION_CHANGED')
    return '项目已被他人更新。请载入最新修订，核对状态与报价后再提交；已填写内容会保留。';
  if (reason && REASON_MESSAGES[reason]) return REASON_MESSAGES[reason];
  if (reason === 'INVALID_INPUT')
    return '提交内容不完整或时间不合理：联系时间不能晚于当前时间，下次跟进需晚于联系时间。';
  if (reason === 'RESOURCE_NOT_FOUND')
    return '所填报价修订不存在，请核对修订号。';
  if (reason === 'ACCESS_DENIED') return '没有执行该操作的权限。';
  return '保存未确认，已填写内容已保留。请检查网络后重试，或刷新项目确认是否已保存。';
}
