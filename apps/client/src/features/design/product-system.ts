// 当前编辑器支持的产品体系。服务端按设计记录校验实际体系。
export * from './product-systems/fs62/arch-geometry'
export * from './product-systems/fs62/bom-layout'
export * from './product-systems/fs62/modules'
export * from './product-systems/fs62/generated-structure'

export function productSystemError(error: unknown) {
  const response = error as {
    data?: { error?: { reason?: string; details?: { errors?: { message?: string }[] } } }
  } | null
  const reason = response?.data?.error?.reason
  if (reason === 'DESIGN_BOM_RULES_UNINITIALIZED') return '该产品体系的算量规则尚未初始化，请联系管理员。'
  if (reason === 'DESIGN_BOM_RULES_INVALID') {
    const messages = response?.data?.error?.details?.errors
      ?.map(issue => issue.message)
      .filter((message): message is string => Boolean(message))
    return messages?.length ? messages.join('；') : '当前布局或规则无法完整算量，请核对设计规格或联系管理员。'
  }
  if (reason === 'DESIGN_PRODUCT_SYSTEM_CONFLICT') return '产品体系配置存在冲突，请联系管理员。'
  if (reason === 'DESIGN_PRODUCT_SYSTEM_UNSUPPORTED') {
    return '此设计的产品体系暂不支持建模或清单算量。'
  }
}
