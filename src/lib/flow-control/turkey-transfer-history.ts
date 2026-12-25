/**
 * היסטוריית העברות לטורקיה — קריאה בלבד מרשומות המקור.
 * לא ממציאה העברות מסיכום שבועי, ולא סופרת IL בתוך PS.
 */

import { turkeyBookSource, roundMoney } from "@/lib/flow-control/simple-cash-flow";
import { formatHmJerusalem, formatYmdJerusalem, getAhWeekRange } from "@/lib/weeks/ah-week";
import { parseAhWeekNumber } from "@/lib/weeks/ah-week-nav";
import { workEnvironmentLabelHe, type WorkCountryCode } from "@/lib/work-country";

export type TurkeyHistorySourceFilter = "ALL" | "IL" | "PS";

export type TurkeyHistoryMovement = {
  id: string;
  countryCode: string;
  weekCode: string;
  type: string;
  currency: string;
  amount: number;
  reference: string | null;
  notes: string | null;
  metadata: unknown;
  createdAt: Date | string;
  createdByName: string | null;
};

export type TurkeyHistoryWeekSummary = {
  weekCode: string;
  countryCode: string;
  turkeyTransferUsd: number | null;
  turkeyTransferIls: number | null;
};

export type TurkeyHistoryFilters = {
  year?: number | null;
  fromWeek?: string | null;
  toWeek?: string | null;
  fromDate?: string | null;
  toDate?: string | null;
  source?: TurkeyHistorySourceFilter | null;
};

export type TurkeyHistoryComponents = {
  fromUsd: number;
  assignedFxUsd: number;
  assignedCommissionUsd: number;
  assignedFxIds: string[];
  commissionDeducted: boolean;
};

export type TurkeyHistoryRow = {
  id: string;
  kind: "TRANSFER" | "WEEKLY_SUMMARY";
  transferNumber: string;
  transferredAtIso: string;
  transferredAtDisplay: string;
  weekCode: string;
  countryCode: WorkCountryCode;
  countryLabel: string;
  source: "IL" | "PS" | null;
  sourceLabel: string;
  fromUsd: number;
  assignedFxUsd: number;
  assignedCommissionUsd: number;
  totalUsd: number;
  createdByName: string;
  notes: string;
  reference: string;
  components: TurkeyHistoryComponents;
};

export type TurkeyHistoryKpis = {
  ilUsd: number;
  psUsd: number;
  totalUsd: number;
  transferCount: number;
};

export type TurkeyHistoryResult = {
  countryCode: WorkCountryCode;
  countryLabel: string;
  rows: TurkeyHistoryRow[];
  kpis: TurkeyHistoryKpis;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function money(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? roundMoney(n) : 0;
}

function instant(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

export function turkeyHistoryComponents(amount: number, metadata: unknown): TurkeyHistoryComponents {
  const meta = asRecord(metadata);
  const assignedFxUsd = money(meta?.assignedFxUsd);
  const assignedCommissionUsd = money(meta?.assignedCommissionUsd);
  const commissionDeducted = meta?.commissionDeducted === true;
  const fromUsd =
    meta && "fromUsd" in meta
      ? money(meta.fromUsd)
      : commissionDeducted
        ? roundMoney(Math.max(0, amount - assignedFxUsd + assignedCommissionUsd))
        : roundMoney(Math.max(0, amount - assignedFxUsd - assignedCommissionUsd));
  const assignedFxIds = Array.isArray(meta?.assignedFxIds)
    ? meta.assignedFxIds.filter((id): id is string => typeof id === "string" && id.trim() !== "")
    : [];
  return { fromUsd, assignedFxUsd, assignedCommissionUsd, assignedFxIds, commissionDeducted };
}

function reversedIds(movements: TurkeyHistoryMovement[]): Set<string> {
  const ids = new Set<string>();
  for (const row of movements) {
    if (row.type.trim().toUpperCase() !== "TRANSFER_REVERSAL") continue;
    const meta = asRecord(row.metadata);
    const reversed = typeof meta?.reversedMovementId === "string" ? meta.reversedMovementId.trim() : "";
    if (reversed) ids.add(reversed);
  }
  return ids;
}

function weekYear(weekCode: string): number | null {
  const range = getAhWeekRange(weekCode);
  if (!range) return null;
  const year = Number(range.from.slice(0, 4));
  return Number.isFinite(year) ? year : null;
}

function inWeekRange(weekCode: string, fromWeek?: string | null, toWeek?: string | null): boolean {
  const n = parseAhWeekNumber(weekCode);
  if (n == null) return false;
  const from = fromWeek ? parseAhWeekNumber(fromWeek) : null;
  const to = toWeek ? parseAhWeekNumber(toWeek) : null;
  if (from != null && n < from) return false;
  if (to != null && n > to) return false;
  return true;
}

function inDateRange(ymd: string, fromDate?: string | null, toDate?: string | null): boolean {
  if (fromDate && ymd < fromDate) return false;
  if (toDate && ymd > toDate) return false;
  return true;
}

function matchesSource(source: "IL" | "PS" | null, filter: TurkeyHistorySourceFilter): boolean {
  if (filter === "ALL") return true;
  return source === filter;
}

function displayWhen(at: Date): string {
  const ymd = formatYmdJerusalem(at);
  const [year, month, day] = ymd.split("-");
  return `${day}/${month}/${year} ${formatHmJerusalem(at)}`;
}

export function buildTurkeyTransferHistory(input: {
  countryCode: WorkCountryCode;
  movements: TurkeyHistoryMovement[];
  weekSummaries?: TurkeyHistoryWeekSummary[];
  filters?: TurkeyHistoryFilters;
}): TurkeyHistoryResult {
  const countryCode = input.countryCode;
  const countryLabel = workEnvironmentLabelHe(countryCode);
  const filters = input.filters ?? {};
  const sourceFilter: TurkeyHistorySourceFilter =
    filters.source === "IL" || filters.source === "PS" ? filters.source : "ALL";

  const countryMoves = input.movements.filter((row) => row.countryCode === countryCode);
  const reversed = reversedIds(countryMoves);
  const transfers = countryMoves
    .filter((row) => row.type.trim().toUpperCase() === "TRANSFER_TO_TURKEY" && row.currency === "USD")
    .sort((a, b) => {
      const delta = instant(a.createdAt).getTime() - instant(b.createdAt).getTime();
      return delta !== 0 ? delta : a.id.localeCompare(b.id);
    });

  const numbers = new Map<string, string>();
  transfers.forEach((row, index) => {
    numbers.set(row.id, `${countryCode}-TT-${String(index + 1).padStart(4, "0")}`);
  });

  const weeksWithTransfers = new Set(
    countryMoves
      .filter((row) => row.type.trim().toUpperCase() === "TRANSFER_TO_TURKEY")
      .map((row) => row.weekCode),
  );

  const rows: TurkeyHistoryRow[] = [];
  for (const row of transfers) {
    if (reversed.has(row.id)) continue;
    const at = instant(row.createdAt);
    const ymd = formatYmdJerusalem(at);
    const source = turkeyBookSource(row.reference);
    if (filters.year && weekYear(row.weekCode) !== filters.year) continue;
    if (!inWeekRange(row.weekCode, filters.fromWeek, filters.toWeek)) continue;
    if (!inDateRange(ymd, filters.fromDate, filters.toDate)) continue;
    if (!matchesSource(source, sourceFilter)) continue;
    const components = turkeyHistoryComponents(row.amount, row.metadata);
    rows.push({
      id: row.id,
      kind: "TRANSFER",
      transferNumber: numbers.get(row.id) ?? row.id,
      transferredAtIso: at.toISOString(),
      transferredAtDisplay: displayWhen(at),
      weekCode: row.weekCode,
      countryCode,
      countryLabel,
      source,
      sourceLabel: source ?? "—",
      fromUsd: components.fromUsd,
      assignedFxUsd: components.assignedFxUsd,
      assignedCommissionUsd: components.assignedCommissionUsd,
      totalUsd: roundMoney(Math.abs(row.amount)),
      createdByName: row.createdByName?.trim() || "—",
      notes: row.notes?.trim() || "",
      reference: row.reference?.trim() || "",
      components,
    });
  }

  for (const summary of input.weekSummaries ?? []) {
    if (summary.countryCode !== countryCode) continue;
    if (weeksWithTransfers.has(summary.weekCode)) continue;
    const usd = money(summary.turkeyTransferUsd);
    if (!(usd > 0)) continue;
    if (filters.year && weekYear(summary.weekCode) !== filters.year) continue;
    if (!inWeekRange(summary.weekCode, filters.fromWeek, filters.toWeek)) continue;
    const weekRange = getAhWeekRange(summary.weekCode);
    const ymd = weekRange?.from ?? "";
    if (ymd && !inDateRange(ymd, filters.fromDate, filters.toDate)) continue;
    if (sourceFilter === "IL") continue;
    rows.push({
      id: `weekly:${countryCode}:${summary.weekCode}`,
      kind: "WEEKLY_SUMMARY",
      transferNumber: "סיכום היסטורי",
      transferredAtIso: weekRange ? `${weekRange.from}T00:00:00.000Z` : "",
      transferredAtDisplay: weekRange ? `${weekRange.from} – ${weekRange.to}` : "—",
      weekCode: summary.weekCode,
      countryCode,
      countryLabel,
      source: "PS",
      sourceLabel: "PS",
      fromUsd: usd,
      assignedFxUsd: 0,
      assignedCommissionUsd: 0,
      totalUsd: usd,
      createdByName: "—",
      notes: "נשמר כסיכום שבועי בלבד, בלי רשומת העברה בודדת",
      reference: "PS",
      components: { fromUsd: usd, assignedFxUsd: 0, assignedCommissionUsd: 0, assignedFxIds: [], commissionDeducted: false },
    });
  }

  rows.sort((a, b) => {
    const delta = (b.transferredAtIso || "").localeCompare(a.transferredAtIso || "");
    return delta !== 0 ? delta : b.id.localeCompare(a.id);
  });

  let ilUsd = 0;
  let psUsd = 0;
  let transferCount = 0;
  for (const row of rows) {
    if (row.kind !== "TRANSFER") continue;
    transferCount += 1;
    if (row.source === "IL") ilUsd = roundMoney(ilUsd + row.totalUsd);
    else if (row.source === "PS") psUsd = roundMoney(psUsd + row.totalUsd);
  }

  return {
    countryCode,
    countryLabel,
    rows,
    kpis: {
      ilUsd,
      psUsd,
      totalUsd: roundMoney(ilUsd + psUsd),
      transferCount,
    },
  };
}

export function turkeyTransferHistorySheet(result: TurkeyHistoryResult): (string | number)[][] {
  const rows: (string | number)[][] = [
    ["מדינה", result.countryLabel],
    ["סה״כ העברות IL", result.kpis.ilUsd],
    ["סה״כ העברות PS", result.kpis.psUsd],
    ["סה״כ הועבר לטורקיה", result.kpis.totalUsd],
    ["מספר העברות שבוצעו", result.kpis.transferCount],
    [],
    [
      "מספר העברה",
      "תאריך ושעה",
      "שבוע",
      "מדינה",
      "מקור",
      "דולר מהקופה",
      "דולר מרכישת מט״ח",
      "עמלה",
      "סה״כ הועבר $",
      "משתמש",
      "הערות",
      "סוג",
    ],
  ];
  for (const row of result.rows) {
    rows.push([
      row.transferNumber,
      row.transferredAtDisplay,
      row.weekCode,
      row.countryLabel,
      row.sourceLabel,
      row.fromUsd,
      row.assignedFxUsd,
      row.assignedCommissionUsd,
      row.totalUsd,
      row.createdByName,
      [row.notes, row.reference].filter(Boolean).join(" · "),
      row.kind === "WEEKLY_SUMMARY" ? "סיכום היסטורי" : "העברה",
    ]);
  }
  return rows;
}

export function turkeyTransferHistoryPdfHtml(result: TurkeyHistoryResult): string {
  const escape = (value: string | number) =>
    String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  const body = result.rows
    .map(
      (row) => `<tr>
        <td>${escape(row.transferNumber)}</td>
        <td>${escape(row.transferredAtDisplay)}</td>
        <td>${escape(row.weekCode)}</td>
        <td>${escape(row.countryLabel)}</td>
        <td>${escape(row.sourceLabel)}</td>
        <td>${escape(row.fromUsd.toFixed(2))}</td>
        <td>${escape(row.assignedFxUsd.toFixed(2))}</td>
        <td>${escape(row.assignedCommissionUsd.toFixed(2))}</td>
        <td>${escape(row.totalUsd.toFixed(2))}</td>
        <td>${escape(row.createdByName)}</td>
        <td>${escape([row.notes, row.reference].filter(Boolean).join(" · ") || "—")}</td>
      </tr>`,
    )
    .join("");
  return `<!doctype html>
<html lang="he" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>היסטוריית העברות לטורקיה — ${escape(result.countryLabel)}</title>
  <style>
    body { font-family: Arial, sans-serif; color: #193451; }
    h1 { font-size: 20px; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { border: 1px solid #d5dde6; padding: 6px; text-align: right; }
    th { background: #f4f6f9; }
  </style>
</head>
<body>
  <h1>היסטוריית העברות לטורקיה — ${escape(result.countryLabel)}</h1>
  <p>סה״כ IL: $${result.kpis.ilUsd.toFixed(2)} · סה״כ PS: $${result.kpis.psUsd.toFixed(2)} · סה״כ הועבר: $${result.kpis.totalUsd.toFixed(2)} · מספר העברות: ${result.kpis.transferCount}</p>
  <table>
    <thead>
      <tr>
        <th>מספר העברה</th><th>תאריך ושעה</th><th>שבוע</th><th>מדינה</th><th>מקור</th>
        <th>דולר מהקופה</th><th>דולר ממט״ח</th><th>עמלה</th><th>סה״כ $</th><th>משתמש</th><th>הערות</th>
      </tr>
    </thead>
    <tbody>${body || `<tr><td colspan="11">אין העברות שמורות</td></tr>`}</tbody>
  </table>
</body>
</html>`;
}
