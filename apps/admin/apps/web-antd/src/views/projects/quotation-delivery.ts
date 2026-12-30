import type { QuotationDeliveryStatus } from '#/api/core/projects';

const labels: Record<QuotationDeliveryStatus, string> = {
  pending: '邮件待发送',
  accepted: '邮件服务已受理',
  failed: '发送失败',
  manual: '人工已发送',
  unknown: '发送结果未确认',
};

export function deliveryLabel(
  status: null | QuotationDeliveryStatus,
  errorCode: null | string,
) {
  if (status === 'failed' && errorCode === 'QUOTATION_EXPIRED')
    return '过期未发送';
  return status ? labels[status] : '未发送';
}

export function deliveryFailureHint(errorCode: unknown) {
  return errorCode === 'QUOTATION_EXPIRED'
    ? '发送前报价已过期，请核对最新修订并重新报价'
    : '请核对最新修订、客户邮箱和邮件服务后重新发送';
}
