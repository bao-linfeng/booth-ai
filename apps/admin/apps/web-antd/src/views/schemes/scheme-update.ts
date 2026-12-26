import type { UpdateSchemeInput } from '#/api/core/schemes';

import { cloneDeep, isEqual } from '@vben/utils';

import { message, Modal } from 'ant-design-vue';

// 面积由长宽推导，不单独参与变更判断
type EditableKey = Exclude<keyof UpdateSchemeInput, 'areaM2' | 'editRevision'>;
const editableKeys = [
  'name',
  'parentCode',
  'description',
  'lengthMm',
  'widthMm',
  'heightMm',
  'openingCount',
  'productSystemId',
  'styleId',
  'industryIds',
  'budgetTierId',
  'keywords',
  'notes',
  'zoneIds',
  'featureIds',
  'source',
] as const satisfies readonly EditableKey[];

/** 空字符串、空数组与未填写视为同一值，避免回填差异被误判为修改 */
function comparable(value: unknown): unknown {
  if (
    value === undefined ||
    value === '' ||
    (Array.isArray(value) && value.length === 0)
  )
    return null;
  return value;
}

export const arrayKeys = new Set<string>([
  'featureIds',
  'industryIds',
  'keywords',
  'zoneIds',
]);

type FormValues = Partial<Record<'areaM2' | EditableKey, unknown>>;

export function snapshot(values: FormValues) {
  return Object.fromEntries(
    editableKeys.map((key) => [key, cloneDeep(comparable(values[key]))]),
  );
}

export function changedFields(values: FormValues, saved: FormValues) {
  return editableKeys.filter(
    (key) => !isEqual(comparable(values[key]), comparable(saved[key])),
  );
}

export async function prepareSchemeUpdate(
  values: FormValues,
  saved: FormValues,
  editRevision: number,
  published: boolean,
): Promise<null | UpdateSchemeInput> {
  const changed = changedFields(values, saved);
  if (changed.length === 0) {
    message.info('没有需要保存的修改');
    return null;
  }
  const payload: UpdateSchemeInput = {
    ...Object.fromEntries(
      changed.map((key) => {
        const value = values[key];
        return [key, arrayKeys.has(key) ? (value ?? []) : comparable(value)];
      }),
    ),
    editRevision,
  };
  if (changed.includes('lengthMm') || changed.includes('widthMm')) {
    payload.areaM2 = null;
  }
  if (published && changed.some((key) => key !== 'notes')) {
    const confirmed = await new Promise<boolean>((resolve) => {
      Modal.confirm({
        title: '保存后方案将下线',
        content:
          '修改业务内容后，方案将退出客户端匹配，需重新整体审核并发布。仅修改备注不受影响。',
        okText: '保存并下线',
        okType: 'danger',
        cancelText: '取消',
        onOk: () => resolve(true),
        onCancel: () => resolve(false),
      });
    });
    if (!confirmed) return null;
  }
  return payload;
}
