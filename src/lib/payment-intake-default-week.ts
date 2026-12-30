import { resolvePaymentIntakeAccountingPeriod } from "@/lib/payment-intake-accounting-period";
import {
  DEFAULT_WEEK_CODE,
  getAhWeekRange,
  getBusinessWeekClosingDate,
  normalizeAhWeekCode,
  prevWeekCode,
} from "@/lib/work-week";

/**
 * ברירת מחדל לשבוע קליטת תשלום חדשה = השבוע הקודם לשבוע הגלובלי.
 *
 * דוגמאות: בית AH-155 → קליטה AH-154; בית AH-156 → קליטה AH-155.
 * מעבר שנים נשען על prevWeekCode / getPrevAhWeek — בלי חישוב ידני.
 *
 * paymentDate לא קובע שבוע. האתחול חל רק בפתיחת קליטה חדשה.
 */
export function defaultPaymentIntakeWeekCode(fromHomeWeek: string = DEFAULT_WEEK_CODE): string {
  const home = normalizeAhWeekCode(fromHomeWeek) ?? DEFAULT_WEEK_CODE;
  return prevWeekCode(home) ?? home;
}

/**
 * תאריך ביצוע קליטה חדשה נשאר שבת השבוע הקודם לשבוע הגלובלי.
 * שינוי שבוע ברירת המחדל של הקליטה לא מזיז את תאריך הביצוע.
 */
export function defaultPaymentIntakeDateYmdForNewCapture(
  fromHomeWeek: string = DEFAULT_WEEK_CODE,
): string {
  const home = normalizeAhWeekCode(fromHomeWeek) ?? DEFAULT_WEEK_CODE;
  return defaultPaymentIntakeDateYmd(home);
}

/** תאריך ביצוע קליטה = שבת השבוע הפיננסי (הקודם לשבוע הקליטה במסך). לא תאריך היום. */
export function defaultPaymentIntakeDateYmd(forWeekCode?: string): string {
  const week = forWeekCode?.trim() || DEFAULT_WEEK_CODE;
  const period = resolvePaymentIntakeAccountingPeriod(week);
  if (period) return period.businessDate;
  return getBusinessWeekClosingDate(week) || getAhWeekRange(DEFAULT_WEEK_CODE)?.to || "";
}
