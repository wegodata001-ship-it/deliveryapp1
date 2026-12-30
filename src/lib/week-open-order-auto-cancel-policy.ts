/**
 * מדיניות מחיקה מלאה של הזמנות פתוחות בסיום שבוע עסקי.
 * המקור הוא לוח AH בפועל — לא מעבר שבוע ידני בממשק.
 */
import {
  getAhWeekByDate,
  getCurrentAhWeek,
  getPrevAhWeek,
  normalizeAhWeekCode,
  parseAhWeekNumber,
} from "@/lib/weeks/ah-week";
import { OS } from "@/lib/order-status-slugs";

export const WEEK_END_AUTO_CANCEL_REASON = "ביטול אוטומטי בסיום שבוע";
export const WEEK_END_OPEN_ORDER_DELETE_REASON = "מחיקה אוטומטית של הזמנה פתוחה בסיום שבוע";
export const WEEK_END_OPEN_ORDER_DELETE_ACTION = "WEEK_END_OPEN_ORDER_HARD_DELETE";
export const WEEK_END_AUTO_CANCEL_REVIEW_REASON =
  "בדיקה לפני ביטול אוטומטי בסיום שבוע — קיימים תשלומים או תנועות פיננסיות";
export const WEEK_END_AUTO_CANCEL_REVIEW_KIND = "WEEK_END_AUTO_CANCEL_REVIEW";
export const WEEK_END_AUTO_CANCEL_ACTOR_NAME = "מערכת — מחיקת הזמנות פתוחות בסיום שבוע";

export type WeekEndOrderCandidate = {
  status: string | null | undefined;
  weekCode: string | null | undefined;
  orderDateYmd: string | null | undefined;
  deletedAt?: Date | string | null;
};

export type WeekEndFinancialActivity = {
  activePaymentCount: number;
  paymentCount: number;
  breakdownPaidUsd: number;
  debtWithdrawalUsd: number;
  adjustmentFeeCount: number;
};

const MONEY_EPS = 0.02;

/** השבוע העסקי האמיתי לפי תאריך היום ולוח AH — לא השבוע שנבחר בממשק */
export function resolveActualCurrentWeek(now: Date = new Date()): string {
  return getCurrentAhWeek(now).code;
}

export function resolveBusinessWeekCode(now: Date = new Date()): string {
  return resolveActualCurrentWeek(now);
}

/** שבועות שכבר הסתיימו ביחס לשבוע העסקי הנוכחי בלוח */
export function closedBusinessWeekCodes(currentWeekCode: string): string[] {
  const current = parseAhWeekNumber(currentWeekCode);
  if (current == null || current <= 1) return [];
  const closed: string[] = [];
  for (let n = 1; n < current; n++) closed.push(`AH-${n}`);
  return closed;
}

export function previousClosedBusinessWeek(currentWeekCode: string): string | null {
  return getPrevAhWeek(currentWeekCode)?.code ?? null;
}

export function orderWeekCodeForLifecycle(order: WeekEndOrderCandidate): string | null {
  const fromCode = normalizeAhWeekCode(order.weekCode ?? "");
  if (fromCode) return fromCode;
  const ymd = (order.orderDateYmd ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
  return getAhWeekByDate(new Date(`${ymd}T12:00:00`)).code;
}

export function orderBelongsToClosedWeek(
  order: WeekEndOrderCandidate,
  closedWeekCode: string,
): boolean {
  const closed = normalizeAhWeekCode(closedWeekCode);
  if (!closed) return false;
  const orderWeek = orderWeekCodeForLifecycle(order);
  return orderWeek === closed;
}

export function isOpenUnpaidWeekEndCancelCandidate(order: WeekEndOrderCandidate): boolean {
  if (order.deletedAt) return false;
  return (order.status ?? "").trim() === OS.OPEN;
}

export function orderHasFinancialActivity(activity: WeekEndFinancialActivity): boolean {
  if (activity.paymentCount > 0 || activity.activePaymentCount > 0) return true;
  if (activity.adjustmentFeeCount > 0) return true;
  if (activity.breakdownPaidUsd > MONEY_EPS) return true;
  if (activity.debtWithdrawalUsd > MONEY_EPS) return true;
  return false;
}

export function classifyWeekEndOpenOrder(input: {
  order: WeekEndOrderCandidate;
  closedWeekCode: string;
  currentWeekCode: string;
  activity: WeekEndFinancialActivity;
}): "delete" | "review" | "skip" {
  const current = parseAhWeekNumber(input.currentWeekCode);
  const closed = parseAhWeekNumber(input.closedWeekCode);
  if (current == null || closed == null || closed >= current) return "skip";
  if (!isOpenUnpaidWeekEndCancelCandidate(input.order)) return "skip";
  if (!orderBelongsToClosedWeek(input.order, input.closedWeekCode)) return "skip";
  if (orderHasFinancialActivity(input.activity)) return "review";
  return "delete";
}

export function isWeekEndAutoCancelReviewPayload(
  payload: unknown,
): payload is {
  kind: typeof WEEK_END_AUTO_CANCEL_REVIEW_KIND;
  orderId: string;
  closedWeekCode: string;
  countryCode: string;
} {
  if (!payload || typeof payload !== "object") return false;
  const row = payload as Record<string, unknown>;
  return (
    row.kind === WEEK_END_AUTO_CANCEL_REVIEW_KIND &&
    typeof row.orderId === "string" &&
    row.orderId.trim().length > 0 &&
    typeof row.closedWeekCode === "string" &&
    typeof row.countryCode === "string"
  );
}
