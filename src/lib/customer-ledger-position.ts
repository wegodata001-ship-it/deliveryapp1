/**
 * יתרת כרטסת לפי תנועות — CURRENT בלי חתך, AS_OF_DATE עד סוף תאריך הסיום.
 * חוב הגבייה נשאר על הזמנות שבוצעו. הכרטסת סופרת הזמנות שמופיעות בה, כולל פתוחות.
 */
import { OS } from "@/lib/order-status-slugs";
import { isDebtWithdrawalOrderStatus } from "@/lib/debt-withdrawal-order";
import { normalizeExclusiveCustomerBooks } from "@/lib/customer-account-balances-shared";

export function ledgerOrderCountsTowardPosition(status: string | null | undefined): boolean {
  const value = (status ?? "").trim();
  if (!value || value === OS.CANCELLED) return false;
  if (isDebtWithdrawalOrderStatus(value)) return false;
  return true;
}

export function ledgerOrderActiveAtCutoff(input: {
  status?: string | null;
  cancelledAt?: Date | null;
  cutoffEnd?: Date | null;
}): boolean {
  const status = (input.status ?? "").trim();
  if (status !== OS.CANCELLED) return ledgerOrderCountsTowardPosition(status);
  if (!input.cancelledAt || !input.cutoffEnd) return false;
  return input.cancelledAt.getTime() > input.cutoffEnd.getTime();
}

export function ledgerPaymentCountsTowardPosition(input: {
  orderId?: string | null;
  orderStatus?: string | null;
  orderDeletedAt?: Date | string | null;
  businessType?: string | null;
  cancelledAt?: Date | null;
  cutoffEnd?: Date | null;
}): boolean {
  if ((input.businessType ?? "").trim() === "ADJUSTMENT_FEE") return false;
  if (input.orderDeletedAt) return false;
  const orderId = (input.orderId ?? "").trim();
  if (!orderId) return true;
  return ledgerOrderActiveAtCutoff({
    status: input.orderStatus,
    cancelledAt: input.cancelledAt,
    cutoffEnd: input.cutoffEnd,
  });
}

export function ledgerBooksFromSignedBalance(signedDebtMinusCreditUsd: number): {
  openDebtUsd: number;
  availableCreditUsd: number;
  balanceUsd: number;
} {
  const signed = Number.isFinite(signedDebtMinusCreditUsd) ? signedDebtMinusCreditUsd : 0;
  const books = normalizeExclusiveCustomerBooks({
    openDebtUsd: signed > 0 ? signed : 0,
    availableCreditUsd: signed < 0 ? -signed : 0,
  });
  return {
    openDebtUsd: books.openDebtUsd,
    availableCreditUsd: books.availableCreditUsd,
    balanceUsd: Number((books.openDebtUsd - books.availableCreditUsd).toFixed(2)),
  };
}
