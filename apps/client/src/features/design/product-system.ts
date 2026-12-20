// 当前编辑器支持的产品体系。服务端按设计记录校验实际体系。
export * from './product-systems/fs62/arch-geometry'
export * from './product-systems/fs62/bom-layout'
export * from './product-systems/fs62/modules'

export function productSystemError(error: unknown) {
  const response = error as { data?: { error?: { reason?: string } } } | null
  if (response?.data?.error?.reason === 'DESIGN_PRODUCT_SYSTEM_UNSUPPORTED') {
    return '此设计的产品体系暂不支持建模或清单算量。'
  }
}
