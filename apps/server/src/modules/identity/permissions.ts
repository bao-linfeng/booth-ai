export const assetPermissionGroups = {
  rendering: 'assets-renderings',
  mask: 'assets-masks',
  drawing: 'assets-drawings',
  artwork: 'assets-artworks',
  model: 'assets-models',
  checklist: 'assets-checklists',
} as const;

export const permissionGroups = [
  { key: 'dashboard', label: '分析页', routes: ['Analytics'], actions: [['read', '查看分析页']] },
  { key: 'workspace', label: '工作台', routes: ['Workspace'], actions: [['read', '查看工作台']] },
  {
    key: 'users',
    label: '用户列表',
    routes: ['UserList'],
    actions: [
      ['read', '查看用户列表'],
      ['detail', '查看用户详情'],
    ],
  },
  { key: 'admins', label: '管理员列表', routes: ['AdminList'], actions: [['read', '查看管理员列表']] },
  {
    key: 'roles',
    label: '用户角色',
    routes: ['UserRoles'],
    actions: [
      ['read', '查看角色与权限'],
      ['write', '配置权限'],
    ],
  },
  {
    key: 'credits',
    label: '积分流水',
    routes: ['CreditList'],
    actions: [
      ['read', '查看流水与余额'],
      ['recharge', '充值积分'],
      ['sign_in_config', '配置签到奖励'],
    ],
  },
  {
    key: 'match-records',
    label: '匹配记录',
    routes: ['MatchRecords'],
    actions: [
      ['read', '查看匹配记录'],
      ['detail', '查看匹配详情'],
    ],
  },
  { key: 'match-analytics', label: '匹配统计', routes: ['MatchAnalytics'], actions: [['read', '查看匹配统计']] },
  {
    key: 'schemes',
    label: '方案库',
    routes: ['SchemeList', 'SchemeDetail'],
    actions: [
      ['read', '查看方案与详情'],
      ['readiness', '检查发布条件'],
      ['create', '新建方案'],
      ['promote-from-design', '从展台设计转正'],
      ['update', '编辑方案'],
      ['delete', '删除方案'],
      ['import', '批量导入方案'],
      ['review', '提交审核'],
      ['publish', '发布方案'],
      ['unpublish', '下架方案'],
    ],
  },
  {
    key: 'assets-renderings',
    label: '效果图',
    routes: ['AssetsRenderings'],
    actions: [
      ['read', '查看效果图'],
      ['upload', '上传效果图'],
      ['replace', '替换文件'],
      ['update', '修改排序'],
      ['preview', '预览效果图'],
      ['delete', '删除效果图'],
    ],
  },
  {
    key: 'assets-masks',
    label: '蒙版',
    routes: ['AssetsMasks'],
    actions: [
      ['read', '查看蒙版'],
      ['upload', '上传蒙版'],
      ['replace', '替换文件'],
      ['update', '修改排序与配对'],
      ['preview', '叠加预览'],
      ['download', '下载蒙版'],
      ['delete', '删除蒙版'],
    ],
  },
  {
    key: 'assets-drawings',
    label: '报馆图',
    routes: ['AssetsVenueMaterials'],
    actions: [
      ['read', '查看报馆图'],
      ['upload', '上传报馆图'],
      ['replace', '替换文件'],
      ['update', '修改名称与视向'],
      ['download', '下载报馆图'],
      ['delete', '删除报馆图'],
    ],
  },
  {
    key: 'assets-artworks',
    label: '平面素材',
    routes: ['AssetsArtworks'],
    actions: [
      ['read', '查看平面素材'],
      ['upload', '上传平面素材'],
      ['replace', '替换文件'],
      ['update', '修改墙面与尺寸'],
      ['download', '下载平面素材'],
      ['delete', '删除平面素材'],
    ],
  },
  {
    key: 'assets-models',
    label: '方案模型',
    routes: ['SchemeList', 'SchemeDetail'],
    actions: [
      ['read', '查看模型'],
      ['upload', '上传模型'],
      ['download', '下载模型'],
    ],
  },
  {
    key: 'assets-checklists',
    label: '历史清单文件',
    routes: [],
    actions: [
      ['read', '查看历史清单文件'],
      ['upload', '上传文件'],
      ['replace', '替换文件'],
      ['update', '编辑文件信息'],
      ['download', '下载文件'],
      ['delete', '删除文件'],
    ],
  },
  {
    key: 'scheme-boms',
    label: '清单管理',
    routes: ['BillOfMaterialsManagement'],
    actions: [
      ['read', '查看清单与详情'],
      ['import', '导入 / 替换 Excel'],
      ['update', '编辑清单条目'],
      ['delete-item', '删除清单条目'],
      ['delete', '删除整份清单'],
      ['verify', '提交核验'],
      ['download', '导出客户清单'],
    ],
  },
  {
    key: 'projects',
    label: '项目管理',
    routes: ['ProjectList', 'ProjectDetail'],
    actions: [
      ['read', '查看项目与报价历史及接单状态'],
      ['assign', '改派承接人 / 配置默认接单人'],
      ['follow-up', '追加跟进与状态记录'],
      ['link-scheme', '确认关联方案'],
      ['quotation', '编辑并保存报价修订'],
      ['quotation-download', '导出报价修订'],
      ['asset-download', '下载固定资料'],
    ],
  },
  {
    key: 'scheme-generation-jobs',
    label: '方案生成任务',
    routes: ['GenerationJobs'],
    actions: [
      ['read', '查看方案生成任务列表'],
      ['detail', '查看方案生成任务详情'],
    ],
  },
  {
    key: 'design-records',
    label: '设计记录',
    routes: ['DesignRecords', 'DesignLayouts'],
    actions: [
      ['read', '查看设计记录列表'],
      ['detail', '查看设计记录详情'],
    ],
  },
  {
    key: 'design-concepts',
    label: '概念图',
    routes: ['DesignConcepts'],
    actions: [
      ['read', '查看概念图列表'],
      ['detail', '查看概念图详情'],
    ],
  },
  {
    key: 'design-backgrounds',
    label: '背景图',
    routes: ['DesignBackgrounds'],
    actions: [
      ['read', '查看背景图列表'],
      ['detail', '查看背景图详情'],
    ],
  },
  {
    key: 'design-model-jobs',
    label: '三维模型任务',
    routes: ['DesignStructures', 'DesignModelJobs'],
    actions: [
      ['read', '查看三维模型任务列表'],
      ['detail', '查看三维模型任务详情'],
    ],
  },
  {
    key: 'notifications',
    label: '消息通知',
    routes: ['ProjectNotifications'],
    actions: [
      ['read', '查看消息与详情'],
      ['mark-read', '标记消息已读'],
      ['mark-all-read', '全部已读'],
    ],
  },
  {
    key: 'customer-service',
    label: '在线客服',
    routes: ['CustomerServiceWorkbench', 'CustomerServiceSettings'],
    actions: [
      ['read', '进入工作台、查看会话与设置'],
      ['reply', '抢接、回复、备注、释放、结束会话与在线状态'],
      ['supervise', '查看他人进行中会话与改派'],
      ['settings', '修改客服设置'],
    ],
  },
  {
    key: 'dictionaries',
    label: '字典管理',
    routes: ['DictionaryList'],
    actions: [
      ['read', '查看字典与字典项'],
      ['create', '新建字典'],
      ['update', '编辑字典'],
      ['delete', '删除字典'],
      ['item-create', '新增字典项'],
      ['item-update', '编辑字典项'],
      ['item-delete', '删除字典项'],
    ],
  },
  {
    key: 'ai-models',
    label: 'AI 模型配置',
    routes: ['AiModels'],
    actions: [
      ['read', '查看供应商、模型、用途与生图设置'],
      ['provider-create', '新建供应商'],
      ['provider-update', '编辑供应商'],
      ['provider-delete', '删除供应商'],
      ['discover', '测试连接 / 刷新模型目录'],
      ['model-create', '添加模型'],
      ['model-update', '编辑模型'],
      ['model-delete', '删除模型'],
      ['assign', '配置用途、主备顺序、积分与生图设置'],
    ],
  },
  {
    key: 'prompts',
    label: '提示词模板',
    routes: ['PromptTemplates'],
    actions: [
      ['read', '查看模板'],
      ['create', '新建模板'],
      ['update', '编辑模板'],
      ['enable', '启用模板'],
      ['disable', '停用模板'],
      ['preview', '渲染预览'],
    ],
  },
  {
    key: 'design-canvas-templates',
    label: '官方画面模板',
    routes: ['DesignCanvasTemplates'],
    actions: [
      ['read', '查看官方画面模板'],
      ['create', '新建模板'],
      ['update', '编辑模板'],
      ['enable', '启用模板'],
      ['disable', '停用模板'],
    ],
  },
  {
    key: 'design-material-mappings',
    label: '物料档案',
    routes: ['DesignMaterialMappings'],
    actions: [
      ['read', '查看物料档案'],
      ['update', '维护物料档案'],
    ],
  },
  { key: 'design-bom', label: '设计清单', routes: ['DesignBom'], actions: [['read', '查看与下载设计清单']] },
  {
    key: 'design-bom-rules',
    label: '物料计算规则',
    routes: ['DesignBomRules'],
    actions: [
      ['read', '查看物料计算规则'],
      ['write', '编辑和保存草稿'],
      ['simulate', '规则试算'],
      ['publish', '发布和恢复规则'],
    ],
  },
  {
    key: 'design-fixtures',
    label: '展具资源',
    routes: ['DesignFixtures'],
    actions: [
      ['read', '查看展具型号列表'],
      ['create', '新建展具型号'],
      ['update', '编辑型号信息'],
      ['upload-thumbnail', '上传缩略图'],
      ['upload-blend', '上传 .blend 模型'],
      ['delete', '删除展具型号'],
    ],
  },
  {
    key: 'design-renderer-assets',
    label: '渲染资源',
    routes: ['DesignRendererAssets'],
    actions: [
      ['read', '查看渲染资源'],
      ['upload', '上传或替换渲染资源'],
      ['delete', '删除渲染资源'],
    ],
  },
  { key: 'audit', label: '审计日志', routes: [], actions: [['read', '查看审计日志']] },
] as const;

type PermissionGroup = (typeof permissionGroups)[number];
/** 权限目录中的全部权限码，路由声明使用它，拼写错误会编译失败 */
export type PermissionCode = PermissionGroup extends infer G
  ? G extends { key: infer K extends string; actions: readonly (readonly [infer A extends string, string])[] }
    ? `${K}.${A}`
    : never
  : never;

const moduleDependencies: Record<string, string[]> = {
  'design-material-mappings': ['dictionaries.read'],
  'scheme-boms': ['schemes.read', 'dictionaries.read'],
  credits: ['users.read'],
  'match-records': ['users.read', 'schemes.read'],
  prompts: ['schemes.read'],
};
const actionDependencies: Record<string, string[]> = {
  'assets-masks.upload': ['assets-renderings.read'],
  'assets-masks.preview': ['assets-renderings.read', 'assets-renderings.preview'],
  'prompts.create': ['prompts.preview'],
  'prompts.update': ['prompts.preview'],
  'schemes.promote-from-design': [
    'design-records.detail',
    'schemes.create',
    'assets-models.upload',
    'assets-renderings.upload',
    'scheme-boms.import',
    'design-model-jobs.read',
    'design-bom.read',
  ],
  'schemes.review': ['schemes.readiness'],
  'schemes.publish': ['schemes.readiness'],
  'customer-service.supervise': ['customer-service.reply'],
};

export const permissionCatalog = permissionGroups.flatMap(group =>
  group.actions.map(([action, label]) => ({
    code: `${group.key}.${action}`,
    label,
    group: group.label,
    groupKey: group.key,
    routes: [...group.routes],
    kind: action === 'read' ? ('route' as const) : ('action' as const),
    requires:
      action === 'read'
        ? group.key.startsWith('assets-')
          ? ['schemes.read']
          : (moduleDependencies[group.key] ?? [])
        : [`${group.key}.read`, ...(actionDependencies[`${group.key}.${action}`] ?? [])],
  })),
);
export const allPermissionCodes = permissionCatalog.map(item => item.code);

export function assetPermissionCode(type: keyof typeof assetPermissionGroups, action: string): PermissionCode {
  // 某些类型没有该操作（如效果图没有 download）时返回目录外的码，hasAdminPermission 对其一律判为未授予
  return `${assetPermissionGroups[type]}.${action}` as PermissionCode;
}

export function accessSummary(permissions: string[]) {
  const granted = new Set(permissions);
  const routeNames = new Set(['Profile']);
  for (const item of permissionCatalog) {
    if (item.kind === 'route' && granted.has(item.code)) item.routes.forEach(route => routeNames.add(route));
  }
  if (granted.has('schemes.read') && granted.has('schemes.create')) routeNames.add('SchemeCreate');
  if (granted.has('design-records.read') && granted.has('design-records.detail')) routeNames.add('DesignDetail');
  const homePath = granted.has('dashboard.read')
    ? '/dashboard/analytics'
    : granted.has('workspace.read')
      ? '/dashboard/workspace'
      : granted.has('customer-service.read')
        ? '/customer-service/workbench'
        : '/profile';
  return { permissions, routeNames: [...routeNames], homePath };
}

export function validatePermissionCodes(codes: string[]): string[] {
  if (codes.some(code => !allPermissionCodes.includes(code))) {
    throw Object.assign(new Error('包含未知权限'), { statusCode: 400 });
  }
  const result = [...new Set(codes)];
  for (const definition of permissionCatalog) {
    if (result.includes(definition.code) && definition.requires.some(code => !result.includes(code))) {
      throw Object.assign(new Error('请先授予对应页面及依赖操作的权限'), { statusCode: 400 });
    }
  }
  return result.sort();
}
