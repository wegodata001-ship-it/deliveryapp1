/**
 * Payment-intake commission reset button.
 * Shown only when the draft payment still leaves customer debt.
 * Balanced and credit outcomes stay hidden.
 */

export const PAYMENT_COMMISSION_RESET_EPS = 0.01;

export function shouldShowPaymentCommissionResetButton(input: {
  hasCustomer: boolean;
  loading: boolean;
  historical: boolean;
  cancelled: boolean;
  correctionRows: number;
  customerNetBalanceUsd: number;
  orderRemainderAfterPaymentUsd: number;
  orderOverpaymentAfterPaymentUsd: number;
}): boolean {
  if (!input.hasCustomer || input.loading || input.historical || input.cancelled) return false;
  if (input.correctionRows > 0) return false;
  if (!(input.customerNetBalanceUsd < -PAYMENT_COMMISSION_RESET_EPS)) return false;
  if (!(input.orderRemainderAfterPaymentUsd > PAYMENT_COMMISSION_RESET_EPS)) return false;
  if (input.orderOverpaymentAfterPaymentUsd > PAYMENT_COMMISSION_RESET_EPS) return false;
  return true;
}

export function paymentCommissionResetDebtUsd(orderRemainderAfterPaymentUsd: number): number {
  const amount = Number(orderRemainderAfterPaymentUsd);
  if (!Number.isFinite(amount) || amount <= PAYMENT_COMMISSION_RESET_EPS) return 0;
  return Math.round(amount * 100) / 100;
}
