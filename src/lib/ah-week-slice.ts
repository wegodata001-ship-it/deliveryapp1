import { normalizeAhWeekCode } from "@/lib/work-week";

/** מספר שבוע AH להשוואת חתך. AH-99 קטן מ-AH-100. */
export function ahWeekIndex(code: string | null | undefined): number | null {
  const norm = normalizeAhWeekCode(code ?? "");
  if (!norm) return null;
  const match = /^AH-(\d+)$/i.exec(norm);
  if (!match) return null;
  const n = Number(match[1]);
  return Number.isFinite(n) ? n : null;
}

/**
 * רשומה עם weekCode שייכת לחתך השבוע הנבחר רק אם אינה משבוע מאוחר יותר.
 * רשומה בלי weekCode נשארת לפי חתך התאריך הקיים.
 */
export function recordWeekOnOrBeforeSelected(
  recordWeekCode: string | null | undefined,
  selectedWeekCode: string | null | undefined,
): boolean {
  const selected = ahWeekIndex(selectedWeekCode);
  if (selected == null) return true;
  const record = ahWeekIndex(recordWeekCode);
  if (record == null) return true;
  return record <= selected;
}
