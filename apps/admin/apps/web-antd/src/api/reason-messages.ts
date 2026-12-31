/** 服务端 `error.reason` 的中文提示；未列出的原因回退到通用错误信息。 */
export const REASON_MESSAGES: Record<string, string> = {
  BASE_URL_INVALID:
    '接口地址无效：必须是 https 公网地址，不能包含账号、参数或指向内网',
  CREDENTIAL_REQUIRED: '需要先填写 API Key 才能启用或拉取模型',
  CREDITS_INVALID: '图像用途需填写每单位积分，文本用途不计积分',
  DISCOVERY_AUTH_FAILED: '拉取模型失败：API Key 无效或无权限',
  DISCOVERY_BAD_RESPONSE:
    '拉取模型失败：请确认 Base URL 包含正确的 API 路径，且供应商支持模型列表接口',
  DISCOVERY_ENDPOINT_INVALID: '拉取模型失败：接口地址指向内网或不可用',
  DISCOVERY_TIMEOUT:
    '拉取模型超时（60 秒）：请检查 API 服务所在服务器到供应商的网络或代理配置后重试',
  DISCOVERY_UNREACHABLE:
    '拉取模型失败：API 服务器无法连接供应商，请检查 Base URL、服务器网络及代理配置',
  KIND_UNSUPPORTED: '该协议不支持此模型类型',
  MODEL_IN_USE: '模型仍被用途分配使用，请先在「用途分配」中移除',
  MODEL_TAKEN: '该供应商下已添加过这个模型',
  NAME_TAKEN: '名称已存在',
  PARAMS_INVALID: '模型参数不合法',
  PROVIDER_IN_USE: '供应商下仍有模型，请先删除模型',
  PURPOSE_UNSUPPORTED: '所选模型不能用于该用途',
  REVISION_CONFLICT: '配置已被他人修改，请刷新后重试',
  BOM_MATERIAL_INVALID:
    '物料已停用、产品体系变化或计量不匹配，请重新选料或解除关联',
  DESIGN_BOM_RULES_INVALID: '物料计算规则无效，请检查规格、物料和待核事项',
  DESIGN_PROMOTION_BOM_INVALID: '清单与当前设计不匹配，请重新算量并保存',
  DESIGN_PROMOTION_MODEL_INVALID: '模型与当前设计不匹配，请重新生成模型',
  DESIGN_PROMOTION_REVIEW_REQUIRED: '请先在设计清单中确认工程警告',
  DESIGN_PROMOTION_RENDER_FAILED: '转正资源渲染失败，请重试',
  DESIGN_PROMOTION_RENDER_ASSETS_MISSING:
    '缺少渲染文件，请在「展台设计 → 渲染资源」补齐后重试',
  DESIGN_PROMOTION_RENDERER_UNAVAILABLE:
    '渲染服务未启用或配置异常，请联系运维人员检查 Blender 渲染配置后重试',
  SCHEME_RENDER_REVIEW_STALE: '资源版本或方案状态已变化，请刷新后重新复核',
  SCHEME_RENDER_REVIEW_INVALID: '请检查图片配对、蒙版有效区域及驳回原因',
  DESIGN_PROMOTION_CONFLICT: '转正内容或设计版本已变化，请刷新设计后重试',
  MATERIAL_FIELDS_INVALID: '请核对物料必填字段及文本长度',
  MATERIAL_PRICE_INVALID:
    '请核对参考价、默认计价单位、币种和含税口径，单价最多 12 位整数和 6 位小数',
  MATERIAL_SKU_EXISTS: '该体系已有同名 SKU，请刷新后编辑',
  MATERIAL_REFERENCED: '物料已被引用，无法删除，可选择停用',
  MATERIAL_WORKBOOK_INVALID: '请使用物料档案模板并填写 1 至 1000 行数据',
  MATERIAL_PREVIEW_CHANGED: '档案或文件已变化，请重新预览后导入',
  DESIGN_PROMOTION_UNIT_INVALID:
    '请核对物料档案中的来源单位、计量方式、换算系数和计价单位',
  DESIGN_PROMOTION_ASSET_INVALID:
    '转正资产缺失或校验失败，请检查模型和配套图片',
  DESIGN_PROMOTION_BUSY: '转正任务处理中，请稍后重试',
  DESIGN_TEMPLATE_UNAVAILABLE:
    '设计模板不可用或版本已变化，请刷新后核对方案和模板',
  DESIGN_PROMOTION_AUTH_REQUIRED: '请核实转正授权依据及素材公开和再编辑范围',
  DESIGN_BOM_RULES_UNINITIALIZED: '当前产品体系尚未初始化算量规则',
  DESIGN_PRODUCT_SYSTEM_CONFLICT:
    '产品体系字典存在重复映射，请检查体系编码和别名',
  DESIGN_PRODUCT_SYSTEM_UNSUPPORTED: '当前产品体系暂不支持三维建模和清单算量',
  FS62_RENDERER_UNAVAILABLE: '三维模型生成服务暂不可用，请稍后重试',
  FS62_RENDER_INTERRUPTED: '三维模型生成中断，请重新提交任务',
  IDEMPOTENCY_CONFLICT:
    '重复提交且内容与上次不一致：上次提交可能已生效，请刷新后确认',
  // 项目跟进与报价
  ASSIGNMENT_CONFIG_CHANGED: '默认承接人配置已被他人修改，请刷新后重试',
  ASSIGNEE_REQUIRED:
    '项目尚未分配承接人，请先分配或领取后再跟进、报价或关联方案',
  INVALID_ASSIGNEE: '所选人员不能承接项目：账号已停用或缺少项目查看/跟进权限',
  INVALID_STATUS_TRANSITION:
    '当前项目状态不允许该操作或目标状态，项目可能已被他人更新，请刷新后重新选择',
  OUTCOME_REQUIRED: '变更为已成交、未成交或已关闭时需填写结果或原因',
  PROJECT_ALREADY_ASSIGNED: '项目已被他人领取，请刷新后查看',
  PROJECT_REVISION_CHANGED: '项目已被他人更新，请刷新项目后重新提交',
  QUOTATION_REVISION_CHANGED: '报价已有更新的修订，请刷新比较后再保存',
  QUOTATION_INCOMPLETE: '报价不完整，请检查物料、计量、单价及工程复核状态',
  DESIGN_QUOTE_NOT_READY: '设计快照暂不可用，请刷新项目后重试',
  QUOTATION_RULE_INVALID: '请核对报价名称、数量、计价单位、币种及有效期',
  INVALID_BOM_REFERENCE: '报价行与冻结物料不匹配，请重新导入清单后核对',
  DESIGN_QUOTE_REVIEW_REQUIRED: '自主设计询价需要已核价的完整平台报价修订',
  DIFFERENCE_REASON_REQUIRED: '请填写新增材料或变更清单行的差异原因',
  QUOTATION_EXPIRED: '报价已过有效期，请调整有效期后再发送',
  CUSTOMER_EMAIL_MISSING: '客户未留联系邮箱，无法发送报价邮件',
  QUOTE_EVIDENCE_INVALID:
    '该平台报价修订不能作为发送依据：需为完整修订，发送时间不早于修订创建时间且在报价有效期内',
  QUOTE_EVIDENCE_REQUIRED:
    '变更为已报价需填写发送依据：发送时间、发送渠道，外部报价还需填写编号或说明',
  SCHEME_DELETE_BLOCKED:
    '方案已发布、曾发布或存在关联记录，无法删除，请刷新后查看删除影响。',
  SCHEME_RELINK_BLOCKED:
    '只有未结束、还没有报价修订的定制需求可以重新关联方案，请刷新后查看',
  SCHEME_UNAVAILABLE: '方案不存在或尚未就绪（需已发布、清单已核验且资产齐全）',
  // 文件上传
  FILE_REQUIRED: '请选择要上传的文件',
  UNSUPPORTED_FILE_TYPE: '仅支持 .xlsx 文件',
  FILE_TOO_LARGE:
    '文件超过大小上限：方案与清单导入不超过 20MB，方案资源不超过 50MB',
  // 方案导入
  IMPORT_ALREADY_COMMITTED: '该预览已按其他选项提交过，请重新上传文件预览',
  IMPORT_FILE_INVALID: '文件无法解析，请确认是有效的 .xlsx 工作簿',
  IMPORT_EMPTY_WORKBOOK:
    '没有可导入的方案，请从第 2 行起填写方案编号和方案名称后重新上传',
  IMPORT_PREVIEW_EXPIRED: '预览已过期（有效期 1 小时），请重新预览后再导入',
  IMPORT_PREVIEW_INVALID: '预览数据无效，请重新上传文件预览',
  IMPORT_TEMPLATE_MISMATCH:
    '工作表表头与标准模板不一致，请下载最新模板并按列填写',
  IMPORT_TOO_MANY_ROWS:
    '数据行超过上限：单次最多 2000 行（含空行），请删除多余内容或拆分文件',
  IMPORT_TOO_MANY_SHEETS:
    '数据工作表超过上限：单次最多 10 个（名称含“说明”“选项”的不计入）',
  // 通用
  RESOURCE_NOT_FOUND: '数据不存在或已被删除，请刷新后重试',
  // 权限
  ACCESS_DENIED: '没有执行此操作的权限，请联系管理员授权',
  // 方案资源
  ASSET_FIELD_INVALID: '资源信息不完整或格式不正确，请检查后重试',
  ASSET_FILE_MISSING: '该资源尚未上传文件',
  ASSET_METADATA_INVALID: '资源附加信息格式不正确，请检查后重试',
  ASSET_NO_CHANGES: '没有需要保存的修改',
  ASSET_REVISION_CONFLICT: '资源已被他人修改，请刷新后重试',
  MASK_RENDERING_REQUIRED: '上传蒙版需先选择配对的效果图',
  RELATED_ASSET_INVALID: '配对资源需为同一方案下的效果图',
  RENDERING_ALREADY_PAIRED:
    '该效果图已配对其他蒙版，请选择其他效果图，或先将原蒙版改配',
  TOO_MANY_FILES: '一次只能上传一个文件',
  IMAGE_INVALID: '图片无法识别，或文件格式与扩展名不符（支持 png、jpg、webp）',
  MASK_SIZE_MISMATCH: '蒙版像素尺寸需与配对效果图完全一致',
  RENDERING_ASPECT_INVALID: '效果图需为严格 16:9（如 1600×900、1920×1080）',
  RENDERING_FILE_MISSING: '配对效果图尚未上传文件，无法上传蒙版',
  RENDERING_HAS_PAIRED_MASK:
    '该效果图已配对蒙版，请确认一并删除，或先在蒙版管理中将蒙版改配其他效果图',
  UPLOAD_KEY_CONFLICT:
    '该上传此前已处理（可能上次提交已成功），请刷新列表确认；如需再次上传，请关闭弹窗后重新操作',
  // 在线客服
  AGENT_UNAVAILABLE: '目标坐席已不可用（账号停用或无回复权限）',
  CONVERSATION_ALREADY_CLAIMED: '已被其他坐席接入',
  CONVERSATION_CLOSED: '会话已结束',
  CONVERSATION_NOT_ACTIVE: '会话已在队列中，无需退回',
  CONVERSATION_NOT_FOUND: '会话不存在或无权查看',
  MESSAGE_INVALID: '消息不能为空、超过 2000 字或包含控制字符',
  NOT_CONVERSATION_AGENT: '仅当前接待坐席可执行此操作',
  TRANSFER_REASON_REQUIRED: '请填写改派原因（最多 500 字）',
  CONTACT_EMAIL_INVALID: '邮箱格式不正确',
  TOO_MANY_EMAILS: '离线通知邮箱最多 20 个',
  // 提示词模板
  INVALID_PROMPT_TEMPLATE: '提示词模板校验失败，请检查正文与变量',
};

const ASSET_FIELD_LABELS: Record<string, string> = {
  expectedRevision: '资源版本',
  idempotencyKey: '上传标识',
  name: '资源名称',
  relatedAssetId: '配对效果图',
  sortOrder: '排序',
  type: '资源类型',
};

const ASSET_METADATA_LABELS: Record<string, string> = {
  applicability: '适用范围',
  dimensionEvidence: '尺寸依据',
  dimensionUnit: '尺寸单位',
  exportSpecVersion: '导出规范版本',
  modelAssetVersionId: '关联模型版本',
  physicalHeight: '物理高度',
  physicalWidth: '物理宽度',
  purpose: '用途',
  viewCodes: '视向',
  wallPosition: '墙面位置',
};

function assetFieldLabel(labels: Record<string, string>, details: unknown) {
  const field = (details as null | { field?: string })?.field;
  return field ? labels[field] : undefined;
}

/** 附带 details 时可生成更具体提示的原因；返回 undefined 时回退到 REASON_MESSAGES。 */
export const REASON_DETAIL_MESSAGES: Record<
  string,
  (details: unknown) => string | undefined
> = {
  ASSET_FIELD_INVALID: (details) => {
    const label = assetFieldLabel(ASSET_FIELD_LABELS, details);
    return label ? `「${label}」缺失或格式不正确，请检查后重试` : undefined;
  },
  ASSET_METADATA_INVALID: (details) => {
    const label = assetFieldLabel(ASSET_METADATA_LABELS, details);
    if (!label) return undefined;
    switch ((details as { rule?: string }).rule) {
      case 'positive_number': {
        return `${label}需为大于 0 的数字`;
      }
      case 'unit': {
        return `${label}只能是 mm、cm 或 m`;
      }
      case 'view_code': {
        return `${label}只能是正视图、左视图或俯视图`;
      }
      default: {
        return `${label}格式不正确`;
      }
    }
  },
  PROJECT_ALREADY_ASSIGNED: (details) => {
    const name = (details as null | { assigneeName?: unknown })?.assigneeName;
    return typeof name === 'string' && name ? `已被 ${name} 领取` : undefined;
  },
  INVALID_PROMPT_TEMPLATE: (details) => {
    const issues = (details as null | { issues?: { message?: string }[] })
      ?.issues;
    const messages = issues
      ?.map((issue) => issue.message)
      .filter((message): message is string => !!message);
    return messages?.length ? messages.join('；') : undefined;
  },
  DESIGN_BOM_RULES_INVALID: (details) => {
    const errors = (details as null | { errors?: { message?: string }[] })
      ?.errors;
    const messages = errors
      ?.map((issue) => issue.message)
      .filter((message): message is string => !!message);
    return messages?.length ? messages.join('；') : undefined;
  },
  DESIGN_PROMOTION_RENDER_ASSETS_MISSING: (details) => {
    const missing = (details as null | { missingAssets?: unknown })
      ?.missingAssets;
    if (!Array.isArray(missing)) return;
    const labels = [
      missing.includes('scene') && '默认场景',
      missing.includes('parts-library') && '实体零件库',
    ].filter(Boolean);
    if (labels.length > 0)
      return `缺少${labels.join('、')}，请在「展台设计 → 渲染资源」上传对应的 .blend 文件后重试`;
  },
  IMPORT_TEMPLATE_MISMATCH: (details) => {
    const mismatch = details as null | {
      actual?: string;
      column?: string;
      expected?: string;
      sheetName?: string;
    };
    if (!mismatch?.sheetName || !mismatch.column || !mismatch.expected) {
      return undefined;
    }
    const actual = mismatch.actual ? `“${mismatch.actual}”` : '空';
    return `工作表「${mismatch.sheetName}」第 ${mismatch.column} 列表头应为“${mismatch.expected}”，实际为${actual}。请下载最新模板并按列填写`;
  },
};

/** 按服务端 error.reason（及 details）生成中文提示，未登记的原因返回 undefined。 */
export function reasonMessage(
  reason: string | undefined,
  details?: unknown,
): string | undefined {
  if (!reason) return undefined;
  return REASON_DETAIL_MESSAGES[reason]?.(details) ?? REASON_MESSAGES[reason];
}
