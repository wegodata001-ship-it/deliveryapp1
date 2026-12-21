/**
 * שיוך קליטת תשלום לשבוע בקרת תזרים.
 *
 * בקרת תזרים נפתחת על שבוע העבודה / שבוע הקליטה (Payment.weekCode).
 * Payment.intakeDate נשאר תאריך העסקה לבקרת קופה, ואינו מזיז את הקליטה
 * לשבוע הפיננסי הקודם במסך התזרים.
 *
 * רשומות ישנות בלי weekCode עדיין משויכות לפי intakeDate.
 */

import type { Prisma } from "@prisma/client";
import { addDaysYmd, getAhWeekRange } from "@/lib/weeks/ah-week";
import { parseLocalDate } from "@/lib/work-week";

export type CashflowWeekRange = { code: string; gte: number; lt: number };

export type CashflowWeekPaymentRef = {
  weekCode?: string | null;
  intakeDate?: Date | null;
};

export function rangesFor(codes: string[]): CashflowWeekRange[] {
  const ranges: CashflowWeekRange[] = [];
  for (const code of codes) {
    const range = getAhWeekRange(code);
    if (!range) continue;
    ranges.push({
      code,
      gte: parseLocalDate(range.from).getTime(),
      lt: parseLocalDate(addDaysYmd(range.to, 1)).getTime(),
    });
  }
  ranges.sort((a, b) => a.gte - b.gte);
  return ranges;
}

export function assignPaymentWeek(
  row: CashflowWeekPaymentRef,
  ranges: CashflowWeekRange[],
  codes: Set<string>,
): string | null {
  const code = row.weekCode?.trim() ?? "";
  if (code) return codes.has(code) ? code : null;
  if (row.intakeDate) {
    const time = row.intakeDate.getTime();
    const hit = ranges.find((range) => time >= range.gte && time < range.lt);
    return hit?.code ?? null;
  }
  return null;
}

export function cashflowWeekPaymentsWhere(
  codes: string[],
  spanStart: Date | null,
  spanEnd: Date | null,
): Prisma.PaymentWhereInput {
  const weekCodes = [...new Set(codes.map((code) => code.trim()).filter(Boolean))];
  const legacy: Prisma.PaymentWhereInput[] = [];
  if (spanStart && spanEnd) {
    legacy.push({
      AND: [
        { OR: [{ weekCode: null }, { weekCode: "" }] },
        { intakeDate: { gte: spanStart, lt: spanEnd } },
      ],
    });
  }
  return {
    OR: [{ weekCode: { in: weekCodes } }, ...legacy],
  };
}
