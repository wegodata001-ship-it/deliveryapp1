import type { Prisma } from "@prisma/client";
import { endOfLocalDay, getAhWeekRange, normalizeAhWeekCode } from "@/lib/work-week";

/**
 * תנאי Prisma לקליטת תשלום: הזמנות עם orderDate עד סוף שבוע מקור AH (שבת כולל),
 * כולל שבועות קודמים. weekCodeRaw = שבוע מקור ההזמנות (לא שבוע הקליטה).
 */
export function paymentIntakeAhWeekEndDate(
  weekCodeRaw: string | null | undefined,
): Date | null {
  if (weekCodeRaw == null) return null;
  const t = String(weekCodeRaw).trim();
  if (!t) return null;
  const c = normalizeAhWeekCode(t);
  if (!c) return null;
  const rng = getAhWeekRange(c);
  if (!rng?.to) return null;
  return endOfLocalDay(rng.to);
}

export function paymentIntakeOrderDateThroughAhWeekEnd(
  weekCodeRaw: string | null | undefined,
): Prisma.OrderWhereInput | null {
  const end = paymentIntakeAhWeekEndDate(weekCodeRaw);
  if (!end) return null;
  return {
    OR: [{ orderDate: null }, { orderDate: { lte: end } }],
  };
}
