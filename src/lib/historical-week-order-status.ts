import { OS } from "@/lib/order-status-slugs";
import { getCurrentAhWeek, normalizeAhWeekCode, parseAhWeekNumber } from "@/lib/weeks/ah-week";

export const HISTORICAL_OPEN_ORDER_NOT_SAVED_MESSAGE =
  "הזמנה פתוחה בשבוע שהסתיים אינה נשמרת. ניתן לבחור בסטטוס ממתין לביצוע.";

export const HISTORICAL_OPEN_ORDER_FINANCE_BLOCKED_MESSAGE =
  "לא ניתן למחוק הזמנה עם פעילות פיננסית קיימת.";

export const HISTORICAL_OPEN_ORDER_DELETED_NOTICE =
  "הזמנה פתוחה בשבוע שהסתיים נמחקה מהמערכת.";

export function currentBusinessWeekCode(now: Date = new Date()): string {
  return getCurrentAhWeek(now).code;
}

export function isClosedBusinessWeek(
  orderWeekCode: string | null | undefined,
  currentWeekCode: string | null | undefined = currentBusinessWeekCode(),
): boolean {
  const orderWeek = parseAhWeekNumber(normalizeAhWeekCode(orderWeekCode ?? "") ?? orderWeekCode);
  const currentWeek = parseAhWeekNumber(normalizeAhWeekCode(currentWeekCode ?? "") ?? currentWeekCode);
  if (orderWeek == null || currentWeek == null) return false;
  return orderWeek < currentWeek;
}

export function isOpenStatus(status: string | null | undefined): boolean {
  return (status ?? "").trim() === OS.OPEN;
}

export function shouldRejectNewOpenOrderInClosedWeek(input: {
  status: string | null | undefined;
  orderWeekCode: string | null | undefined;
  currentWeekCode?: string | null;
}): boolean {
  return isOpenStatus(input.status) && isClosedBusinessWeek(input.orderWeekCode, input.currentWeekCode);
}

export function shouldHardDeleteExistingOpenOrderInClosedWeek(input: {
  nextStatus: string | null | undefined;
  orderWeekCode: string | null | undefined;
  currentWeekCode?: string | null;
}): boolean {
  return shouldRejectNewOpenOrderInClosedWeek({
    status: input.nextStatus,
    orderWeekCode: input.orderWeekCode,
    currentWeekCode: input.currentWeekCode,
  });
}
