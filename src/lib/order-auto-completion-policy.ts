import { OS } from "@/lib/order-status-slugs";
import { ORDER_DEBT_EPS } from "@/lib/order-remaining-debt";

export const ORDER_AUTO_COMPLETION_ACTION = "ORDER_AUTO_COMPLETED_AFTER_FULL_PAYMENT";
export const ORDER_AUTO_REOPEN_ACTION = "ORDER_AUTO_REOPENED_AFTER_PAYMENT_REVERSAL";

export function isFullyPaidRemainingUsd(remainingUsd: number, eps = ORDER_DEBT_EPS): boolean {
  return Number.isFinite(remainingUsd) && remainingUsd <= eps;
}

export function canAutoCompleteOrderStatus(status: string | null | undefined): boolean {
  const value = (status ?? "").trim();
  return value.length > 0 && value !== OS.CANCELLED;
}

export function shouldAutoCompleteFullyPaidOrder(input: {
  status: string | null | undefined;
  isCompleted?: boolean | null;
  deletedAt?: Date | string | null;
  remainingUsd: number;
  paidUsd: number;
}): boolean {
  if (input.deletedAt) return false;
  if (input.isCompleted === true) return false;
  if ((input.status ?? "").trim() === OS.CANCELLED) return false;
  if (!canAutoCompleteOrderStatus(input.status)) return false;
  if (!isFullyPaidRemainingUsd(input.remainingUsd)) return false;
  if ((input.status ?? "").trim() === OS.DEBT_WITHDRAWAL) return true;
  return Number(input.paidUsd) > ORDER_DEBT_EPS;
}

/** «הושלם» נשאר «הושלם» גם כשביטול תשלום מחזיר חוב. החוב נקבע מהנתונים הכספיים. */
export function shouldReopenCompletedOrderAfterDebtReturn(input: {
  isCompleted?: boolean | null;
  remainingUsd: number;
}): boolean {
  void input;
  return false;
}
