import { OS } from "@/lib/order-status-slugs";

/**
 * נעילת קריאה בלבד להזמנה שסומנה «הושלם».
 * המקור הוא שדה isCompleted הקיים — לא סטטוס «בוצע».
 */
export const ORDER_OPERATION_COMPLETED_READONLY_ERROR =
  "הזמנה מסומנת הושלם — צפייה בלבד. הסרת הסימון פותחת את ההזמנה לעריכה.";

export const ORDER_OPERATION_COMPLETED_STATUS_ERROR =
  "אפשר לסמן הושלם רק להזמנה בסטטוס בוצע או משיכה מחוב";

/** כפתור הושלם פעיל רק בסטטוס בוצע או משיכה מחוב. */
export function canToggleOrderOperationCompleted(status: string | null | undefined): boolean {
  const value = (status ?? "").trim();
  return value === OS.COMPLETED || value === OS.DEBT_WITHDRAWAL;
}

export function isOrderOperationCompleted(
  order: { isCompleted?: boolean | null } | null | undefined,
): boolean {
  return order?.isCompleted === true;
}

export function orderOperationCompletedLockError(
  order: { isCompleted?: boolean | null } | null | undefined,
): string | null {
  return isOrderOperationCompleted(order) ? ORDER_OPERATION_COMPLETED_READONLY_ERROR : null;
}
