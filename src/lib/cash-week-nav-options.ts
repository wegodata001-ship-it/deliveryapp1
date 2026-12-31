import { ACTIVE_WORK_WEEK_CODE } from "@/lib/active-work-week";
import { listAhWeekCodesAround } from "@/lib/weeks/ah-week";
import { parseAhWeekNumber } from "@/lib/weeks/ah-week-nav";
import { getAhWeekRange, normalizeAhWeekCode } from "@/lib/work-week";

export function resolveCashControlWeek(
  raw: string | null | undefined,
  fallback: string = ACTIVE_WORK_WEEK_CODE,
): string {
  return normalizeAhWeekCode(raw) ?? normalizeAhWeekCode(fallback) ?? ACTIVE_WORK_WEEK_CODE;
}

export function cashControlWeekFromSearch(
  weekRaw: string | string[] | undefined,
  fallback: string = ACTIVE_WORK_WEEK_CODE,
): string {
  const raw = Array.isArray(weekRaw) ? weekRaw[0] : weekRaw;
  return resolveCashControlWeek(raw, fallback);
}

/** Week list for cash-control arrows/select. Always includes the selected week and nearby future weeks. */
export function buildCashWeekNavOptions(
  selectedWeek: string,
  activeWeek: string = ACTIVE_WORK_WEEK_CODE,
): string[] {
  const selected = resolveCashControlWeek(selectedWeek, activeWeek);
  const active = resolveCashControlWeek(activeWeek, ACTIVE_WORK_WEEK_CODE);
  const merged = new Set<string>([
    ...listAhWeekCodesAround(active, 51, 12),
    ...listAhWeekCodesAround(selected, 12, 12),
    selected,
    active,
  ]);

  return [...merged]
    .filter((week) => Boolean(normalizeAhWeekCode(week) && getAhWeekRange(week)))
    .sort((a, b) => (parseAhWeekNumber(b) ?? 0) - (parseAhWeekNumber(a) ?? 0));
}
