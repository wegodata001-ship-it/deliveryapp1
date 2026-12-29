import { OS } from "@/lib/order-status-slugs";

/**
 * חוב לקוח נספר רק אחרי ביצוע.
 * פתוחה / ממתינה / מבוטלת אינן חוב. משיכה מחוב נשארת במנגנון המשיכות.
 */
export const CUSTOMER_DEBT_ORDER_STATUSES = [OS.COMPLETED, OS.DEBT_WITHDRAWAL] as const;

export function orderStatusCountsTowardCustomerDebt(status: string | null | undefined): boolean {
  const value = (status ?? "").trim();
  return value === OS.COMPLETED || value === OS.DEBT_WITHDRAWAL;
}

export function resolveCustomerDebtOrderStatuses(filter?: string[] | null): string[] {
  if (!filter?.length) return [...CUSTOMER_DEBT_ORDER_STATUSES];
  return filter.filter((status) => orderStatusCountsTowardCustomerDebt(status));
}

export function paymentCountsTowardCustomerDebt(input: {
  orderId?: string | null;
  orderStatus?: string | null;
  orderDeletedAt?: Date | string | null;
  allowedStatuses: readonly string[];
}): boolean {
  const orderId = (input.orderId ?? "").trim();
  if (!orderId) return input.allowedStatuses.length > 0;
  if (input.orderDeletedAt) return false;
  const status = (input.orderStatus ?? "").trim();
  return input.allowedStatuses.includes(status);
}
