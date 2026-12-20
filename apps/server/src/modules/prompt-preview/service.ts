import type pg from 'pg';
import { buildSelectionMessages, extractionInstruction, SELECTION_FIXED_INSTRUCTIONS } from '../match/requirements/prompt.js';
import { loadCatalog } from '../match/records/repository.js';
import { buildThemePrompt, DEFAULT_THEME_BODY, THEME_FIXED_INSTRUCTIONS } from '../generation/theme/prompt.js';
import { normalizeThemeInput } from '../generation/theme/domain.js';
import { ARTWORK_FIXED_INSTRUCTIONS, buildArtworkPrompts, DEFAULT_ARTWORK_BODY } from '../generation/artwork/prompt.js';
import { BOOTH_CONCEPT_DIRECTIONS, DEFAULT_BOOTH_CONCEPT_BODY, DEFAULT_BOOTH_PLAN_BODY } from '../design/concepts/prompt.js';
import { inspectPrompt, PROMPT_DEFAULT_VERSION, renderPrompt, type PromptPurpose } from '../prompts/template.js';

const brandVariables = [
  {
    name: 'industryLabel',
    label: '行业名称',
    source: '用户选择的行业字典项；四向图继承所选主题任务',
    example: '医疗器械',
    fallback: '换主题必填；四向图以参考图为准',
  },
  {
    name: 'styleLabel',
    label: '风格名称',
    source: '用户选择的风格字典项；四向图继承所选主题任务',
    example: '现代简约',
    fallback: '换主题必填；四向图以参考图为准',
  },
  {
    name: 'brandColors',
    label: '品牌色',
    source: '用户填写的品牌色，按主色、辅助色顺序',
    example: '#2563EB, #FFFFFF',
    fallback: '换主题：未指定；四向图：沿用参考图已有配色',
  },
  {
    name: 'brandKeywords',
    label: '品牌及补充要求',
    source: '用户填写的品牌关键词、标语与补充要求',
    example: '灵通医疗，突出精准与关怀，不要红色',
    fallback: '换主题：未填写；四向图：沿用参考图已有品牌与主题',
  },
];

export function promptDefinitions() {
  return [
    {
      purpose: 'match_parse' as const,
      label: 'AI 智选 · 需求解析',
      defaultBody: extractionInstruction,
      defaultVersion: PROMPT_DEFAULT_VERSION,
      fixedInstructions: SELECTION_FIXED_INSTRUCTIONS,
      variables: [],
      scope: '仅全局通用；解析前不按行业或风格选择模板。',
      inputs: [
        'text：本次用户原文，独立放入 user 消息。',
        'dictionaries：服务端实时筛选字典与展位空间。',
        '当前表单值由服务端与解析结果合并，未提及字段保留。',
      ],
    },
    {
      purpose: 'scheme_theme' as const,
      label: 'AI 换主题',
      defaultBody: DEFAULT_THEME_BODY,
      defaultVersion: PROMPT_DEFAULT_VERSION,
      fixedInstructions: THEME_FIXED_INSTRUCTIONS,
      variables: brandVariables,
      scope: '行业+风格 → 行业 → 风格 → 通用 → 内置默认。',
      inputs: ['行业、风格、品牌色和补充要求总会注入，不依赖正文是否引用变量。', '原始效果图和可用蒙版由任务资产绑定，经图像接口发送。'],
    },
    {
      purpose: 'scheme_artwork' as const,
      label: 'AI 四向图',
      defaultBody: DEFAULT_ARTWORK_BODY,
      defaultVersion: PROMPT_DEFAULT_VERSION,
      fixedInstructions: ARTWORK_FIXED_INSTRUCTIONS,
      variables: [
        ...brandVariables,
        {
          name: 'directionLabel',
          label: '目标方向',
          source: '服务端分别展开为正面、背面、左侧、右侧',
          example: '左侧',
          fallback: '系统必定注入',
        },
      ],
      scope: '沿用所选主题任务的行业和风格匹配；行业+风格 → 行业 → 风格 → 通用 → 内置默认。',
      inputs: [
        '参考图为用户最终选中的主题效果图版本。',
        '行业、风格、品牌色和关键词继承该主题任务。',
        '每个方向的相机和遮挡约束由系统自动注入。',
      ],
    },
    {
      purpose: 'design_concept' as const,
      label: 'FS62 Studio · 概念方案生图',
      defaultBody: DEFAULT_BOOTH_CONCEPT_BODY,
      defaultVersion: PROMPT_DEFAULT_VERSION,
      fixedInstructions:
        '系统固定生成三张不同方向的方案图。用户需求作为内容，不可改变展台面积、尺寸、限高和安全边界；仅在用户上传参考图时自动注入参考图视觉匹配指令。',
      variables: [
        { name: 'area', label: '展台面积', source: '用户输入面积', example: '18', fallback: '必填' },
        { name: 'width', label: '正面宽', source: '用户输入或按面积推算', example: '6', fallback: '按面积估算' },
        { name: 'depth', label: '进深', source: '用户输入或按面积推算', example: '3', fallback: '按面积估算' },
        { name: 'height', label: '场馆限高', source: '用户输入', example: '2.5', fallback: '2.5 m' },
        {
          name: 'description',
          label: '设计需求',
          source: '用户填写的展台描述',
          example: '耳机新品发布，深海蓝',
          fallback: '未填写且有参考图时默认参考附图',
        },
        {
          name: 'directionDescription',
          label: '方案方向描述',
          source: '系统固定的三种布局方向',
          example: BOOTH_CONCEPT_DIRECTIONS[0].description,
          fallback: '系统必定注入',
        },
        {
          name: 'directionLabel',
          label: '方案方向名称',
          source: '系统固定的三种布局方向',
          example: BOOTH_CONCEPT_DIRECTIONS[0].label,
          fallback: '系统必定注入',
        },
      ],
      scope: '仅全局通用；按三种固定方向分别生成一张。',
      inputs: [
        '展台面积、正面宽、进深和限高均自动注入。',
        '三张图片分别使用不同的固定结构方向，用户需求不会覆盖尺寸约束。',
        '上传参考图时作为图像编辑接口输入并注入参考图视觉指引；未上传时走纯文生图，不附带参考图指引。',
      ],
    },
    {
      purpose: 'design_layout' as const,
      label: 'FS62 Studio · 参考图平面识图',
      defaultBody: DEFAULT_BOOTH_PLAN_BODY,
      defaultVersion: PROMPT_DEFAULT_VERSION,
      fixedInstructions: '必须将用户上传的展台图片作为视觉输入，输出符合结构化平面数据格式的 JSON。',
      variables: [
        { name: 'width', label: '正面宽', source: '用户输入尺寸', example: '6', fallback: '由图片估算' },
        { name: 'depth', label: '进深', source: '用户输入尺寸', example: '3', fallback: '由图片估算' },
        { name: 'height', label: '场馆限高', source: '用户输入限高', example: '2.5', fallback: '2.5 m' },
        { name: 'storageCorner', label: '储藏间位置', source: '用户选择或识图', example: 'rear-left', fallback: '由图片识别' },
      ],
      scope: '仅全局通用；调用管理员分配的 design_layout 视觉文本模型。',
      inputs: ['1 至 6 张用户上传的 JPG、PNG 或 WebP 参考图。', '平面坐标按地台尺寸归一化为 0–1000。'],
    },
    {
      purpose: 'design_background' as const,
      label: 'FS62 Studio · 画面背景生成',
      defaultBody: '为展台{{directionLabel}}生成画面背景底图。\n{{prompt}}\n底图须干净、留白合理，风格统一，方便后续品牌文字叠加。',
      defaultVersion: PROMPT_DEFAULT_VERSION,
      fixedInstructions: '生成纯背景底图，不含品牌文字、logo 或商品图；品牌元素由后续步骤叠加。',
      variables: [
        {
          name: 'prompt',
          label: '用户描述',
          source: '用户在工作台填写的画面生成提示词',
          example: '医药展，蓝白配色，细胞显微纹理，干净且有留白',
          fallback: '通用简洁背景',
        },
        {
          name: 'directionLabel',
          label: '目标方向',
          source: '服务端分别展开为正面、背面、左侧、右侧',
          example: '正面',
          fallback: '系统必定注入',
        },
      ],
      scope: '仅全局通用；不按行业或风格选择模板。',
      inputs: ['用户的文字描述提示词。', '每个方向分别生成一张底图。'],
    },
  ];
}

export interface PreviewInput {
  purpose: PromptPurpose;
  body: string;
  sample?: { text?: string; industryId?: string; styleId?: string; brandColors?: string[]; brandKeywords?: string };
}

export function previewBoothConceptPrompt(body: string) {
  const validation = inspectPrompt('design_concept', body);
  const sample = {
    area: '18',
    width: '6',
    depth: '3',
    height: '2.5',
    description: '耳机新品发布，喜欢深海蓝，设置两个独立产品体验台。',
    directionDescription: BOOTH_CONCEPT_DIRECTIONS[0].description,
    directionLabel: BOOTH_CONCEPT_DIRECTIONS[0].label,
  };
  return {
    ...validation,
    messages: validation.issues.length
      ? []
      : BOOTH_CONCEPT_DIRECTIONS.map((direction, index) => ({
          role: `方案方向 ${index + 1} · ${direction.label}`,
          content: renderConceptPreview(body, { ...sample, directionDescription: direction.description, directionLabel: direction.label }),
        })),
    directionPrompts: null,
    attachments: ['真实执行：用户上传的 FS62 参考图片（可选）'],
  };
}

function renderConceptPreview(body: string, values: Record<string, string>) {
  return renderPrompt('design_concept', body, values);
}

export async function previewPrompt(pool: pg.Pool, input: PreviewInput) {
  if (input.purpose === 'design_background') return previewCanvasArtworkPrompt(input.body);
  if (input.purpose === 'design_concept') return previewBoothConceptPrompt(input.body);
  if (input.purpose === 'design_layout') {
    const validation = inspectPrompt('design_layout', input.body);
    return {
      ...validation,
      messages: validation.issues.length
        ? []
        : [
            {
              role: 'system',
              content: renderPrompt('design_layout', input.body, { width: '6', depth: '3', height: '2.5', storageCorner: '由图片识别' }),
            },
          ],
      directionPrompts: null,
      attachments: ['真实执行：客户端上传的 1–6 张展台参考图作为视觉输入'],
    };
  }
  const validation = inspectPrompt(input.purpose, input.body);
  if (validation.issues.length) return { ...validation, messages: [], directionPrompts: null, attachments: [] };
  const sample = input.sample ?? {};
  if (input.purpose === 'match_parse') {
    const catalog = await loadCatalog(pool);
    return {
      ...validation,
      messages: buildSelectionMessages(sample.text ?? '长六米，宽3米，限高四米，希望有洽谈区，不要储藏间。', catalog, input.body),
      directionPrompts: null,
      attachments: [],
      dictionaryVersion: catalog.dictionaryVersion,
    };
  }
  const labels =
    sample.industryId || sample.styleId
      ? (
          await pool.query<{ id: string; label: string; code: string }>(
            `SELECT i.id::text AS id, i.item_label AS label, d.code FROM dictionary_items i JOIN dictionaries d ON d.id=i.dictionary_id
     WHERE i.id=ANY($1::uuid[]) AND i.enabled AND d.enabled`,
            [[sample.industryId, sample.styleId].filter(Boolean)],
          )
        ).rows
      : [];
  const industryLabel = labels.find(row => row.id === sample.industryId && row.code === 'industry')?.label;
  const styleLabel = labels.find(row => row.id === sample.styleId && row.code === 'style')?.label;
  if ((sample.industryId && !industryLabel) || (sample.styleId && !styleLabel)) {
    return {
      ...validation,
      issues: [{ code: 'INVALID_SAMPLE_SCOPE', message: '示例行业或风格已不可用，请重新选择。' }],
      messages: [],
      directionPrompts: null,
      attachments: [],
    };
  }
  const brief = normalizeThemeInput({
    industryId: sample.industryId ?? '',
    styleId: sample.styleId ?? '',
    brandColors: sample.brandColors ?? [],
    brandKeywords: sample.brandKeywords ?? '',
  });
  if (input.purpose === 'scheme_theme')
    return {
      ...validation,
      messages: [{ role: 'prompt', content: buildThemePrompt(brief, industryLabel ?? '示例行业', styleLabel ?? '示例风格', input.body) }],
      directionPrompts: null,
      attachments: ['真实执行：当前方案的原始效果图', '真实执行：该效果图的可用蒙版（如有）'],
    };
  const { directionPrompts } = buildArtworkPrompts(brief, industryLabel ?? '示例行业', styleLabel ?? '示例风格', input.body);
  return { ...validation, messages: [], directionPrompts, attachments: ['真实执行：用户选中的主题效果图资产版本，四个方向使用同一参考图'] };
}

function previewCanvasArtworkPrompt(body: string) {
  const validation = inspectPrompt('design_background', body);
  const DIRECTION_LABELS_CN: Record<string, string> = { front: '正面', back: '背面', left: '左侧', right: '右侧' };
  return {
    ...validation,
    messages: [],
    directionPrompts: validation.issues.length
      ? null
      : (Object.fromEntries(
          ['front', 'back', 'left', 'right'].map(d => [
            d,
            renderPrompt('design_background', body, {
              prompt: '示例提示词：蓝白配色，细胞显微纹理，干净留白',
              directionLabel: DIRECTION_LABELS_CN[d]!,
            }),
          ]),
        ) as Record<'front' | 'back' | 'left' | 'right', string>),
    attachments: ['真实执行：用户在工作台填写的文字提示词'],
  };
}
