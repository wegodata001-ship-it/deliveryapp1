/**
 * דוח הפרשי שער מט״ח.
 * הסיכום והפירוט נגזרים מתנועות projectFxDifferenceMovements בלבד.
 * אינו משנה חוב, זכות, עמלה, תקבול או יתרות קופה.
 */

import { roundFxMoney, type FxDifferenceMovement } from "@/lib/payment-fx-difference";
import { parseAhWeekNumber, toAhWeekCode } from "@/lib/weeks/ah-week-nav";

export type FxDifferenceReportFilters = {
  weekFrom?: string;
  weekTo?: string;
  dateFrom?: string;
  dateTo?: string;
  customerId?: string;
};

export type FxDifferenceReportRow = FxDifferenceMovement & {
  customerName: string;
};

export type FxDifferenceReportSummary = {
  positiveIls: number;
  negativeIls: number;
  netIls: number;
  positiveUsd: number;
  negativeUsd: number;
  netUsd: number;
  count: number;
};

const MAX_WEEKS = 80;

function clean(value: string | undefined): string {
  return (value ?? "").trim();
}

export function fxDifferenceWeekCodes(filters: FxDifferenceReportFilters): string[] | null {
  const from = parseAhWeekNumber(filters.weekFrom);
  const to = parseAhWeekNumber(filters.weekTo || filters.weekFrom);
  if (from == null && to == null) return [];
  if (from == null || to == null) return null;
  const start = Math.min(from, to);
  const end = Math.max(from, to);
  if (end - start + 1 > MAX_WEEKS) return null;
  const codes: string[] = [];
  for (let n = start; n <= end; n += 1) codes.push(toAhWeekCode(n));
  return codes;
}

export function movementMatchesFxFilters(
  row: Pick<FxDifferenceMovement, "weekCode" | "dateYmd" | "customerId">,
  filters: FxDifferenceReportFilters,
): boolean {
  const weekFrom = parseAhWeekNumber(filters.weekFrom);
  const weekTo = parseAhWeekNumber(filters.weekTo || filters.weekFrom);
  if (weekFrom != null || weekTo != null) {
    const week = parseAhWeekNumber(row.weekCode);
    if (week == null) return false;
    const start = Math.min(weekFrom ?? weekTo!, weekTo ?? weekFrom!);
    const end = Math.max(weekFrom ?? weekTo!, weekTo ?? weekFrom!);
    if (week < start || week > end) return false;
  }
  const dateFrom = clean(filters.dateFrom);
  const dateTo = clean(filters.dateTo);
  if (dateFrom && row.dateYmd && row.dateYmd < dateFrom) return false;
  if (dateTo && row.dateYmd && row.dateYmd > dateTo) return false;
  const customerId = clean(filters.customerId);
  if (customerId && row.customerId !== customerId) return false;
  return true;
}

export function filterFxDifferenceMovements<T extends Pick<FxDifferenceMovement, "weekCode" | "dateYmd" | "customerId">>(
  rows: T[],
  filters: FxDifferenceReportFilters,
): T[] {
  return rows.filter((row) => movementMatchesFxFilters(row, filters));
}

export function summarizeFxDifferenceReport(
  rows: Array<Pick<FxDifferenceMovement, "differenceIls" | "differenceUsd">>,
): FxDifferenceReportSummary {
  let positiveIls = 0;
  let negativeIls = 0;
  let positiveUsd = 0;
  let negativeUsd = 0;
  for (const row of rows) {
    if (row.differenceIls > 0.001) {
      positiveIls += row.differenceIls;
      positiveUsd += row.differenceUsd;
    } else if (row.differenceIls < -0.001) {
      negativeIls += row.differenceIls;
      negativeUsd += row.differenceUsd;
    }
  }
  return {
    positiveIls: roundFxMoney(positiveIls),
    negativeIls: roundFxMoney(negativeIls),
    netIls: roundFxMoney(positiveIls + negativeIls),
    positiveUsd: roundFxMoney(positiveUsd),
    negativeUsd: roundFxMoney(negativeUsd),
    netUsd: roundFxMoney(positiveUsd + negativeUsd),
    count: rows.length,
  };
}

function money(n: number, currency: "USD" | "ILS"): string {
  const formatted = n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return currency === "USD" ? `$${formatted}` : `₪${formatted}`;
}

function escapeHtml(value: string | number): string {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function fxDifferenceReportSheet(
  rows: FxDifferenceReportRow[],
  summary: FxDifferenceReportSummary,
  filters: FxDifferenceReportFilters,
): (string | number)[][] {
  const header = [
    "תאריך",
    "שבוע",
    "לקוח",
    "קוד לקוח",
    "הזמנה",
    "תשלום",
    "שער הזמנה",
    "שער תשלום",
    "שולם בשקלים $",
    "הפרש ₪",
    "הפרש $",
  ];
  const body = rows.map((row) => [
    row.dateYmd,
    row.weekCode,
    row.customerName,
    row.customerCode,
    row.orderNumber,
    row.paymentCode,
    row.orderRate,
    row.paymentRate,
    row.paidIlsUsd,
    row.differenceIls,
    row.differenceUsd,
  ]);
  return [
    ["הפרשי שער מט״ח"],
    ["משבוע", filters.weekFrom ?? ""],
    ["עד שבוע", filters.weekTo ?? ""],
    ["מתאריך", filters.dateFrom ?? ""],
    ["עד תאריך", filters.dateTo ?? ""],
    [],
    ["סה״כ הפרשים חיוביים ₪", summary.positiveIls],
    ["סה״כ הפרשים שליליים ₪", summary.negativeIls],
    ["הפרש נטו ₪", summary.netIls],
    ["הפרש נטו $", summary.netUsd],
    [],
    header,
    ...body,
  ];
}

export function fxDifferenceReportPdfHtml(
  rows: FxDifferenceReportRow[],
  summary: FxDifferenceReportSummary,
  filters: FxDifferenceReportFilters,
): string {
  const body = rows
    .map(
      (row) => `<tr>
        <td>${escapeHtml(row.dateYmd)}</td>
        <td>${escapeHtml(row.weekCode)}</td>
        <td>${escapeHtml(row.customerName)}</td>
        <td>${escapeHtml(row.customerCode)}</td>
        <td>${escapeHtml(row.orderNumber)}</td>
        <td>${escapeHtml(row.paymentCode)}</td>
        <td>${escapeHtml(row.orderRate.toFixed(4))}</td>
        <td>${escapeHtml(row.paymentRate.toFixed(4))}</td>
        <td>${escapeHtml(money(row.differenceIls, "ILS"))}</td>
        <td>${escapeHtml(money(row.differenceUsd, "USD"))}</td>
      </tr>`,
    )
    .join("");
  const range = [
    filters.weekFrom ? `משבוע ${filters.weekFrom}` : "",
    filters.weekTo ? `עד שבוע ${filters.weekTo}` : "",
    filters.dateFrom ? `מתאריך ${filters.dateFrom}` : "",
    filters.dateTo ? `עד תאריך ${filters.dateTo}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return `<!doctype html>
<html dir="rtl" lang="he">
<head>
  <meta charset="utf-8" />
  <style>
    @page { size: A4 landscape; margin: 10mm; }
    body { font-family: Arial, sans-serif; direction: rtl; color: #193451; }
    h1 { color: #193451; font-size: 18px; }
    table { width: 100%; border-collapse: collapse; }
    th { background: #193451; color: #fff; text-align: right; padding: 4px; font-size: 10px; }
    td { border-bottom: 1px solid #e1e6ec; padding: 4px; font-size: 10px; }
    .cards { display: flex; gap: 8px; margin: 0 0 12px; }
    .card { border: 1px solid #e1e6ec; padding: 8px; flex: 1; }
    .card strong { display: block; font-size: 14px; }
  </style>
</head>
<body>
  <h1>WEGO DELIVER — הפרשי שער מט״ח</h1>
  <p>${escapeHtml(range || "כל התנועות")}</p>
  <div class="cards">
    <div class="card">סה״כ הפרשים חיוביים<strong>${escapeHtml(money(summary.positiveIls, "ILS"))}</strong></div>
    <div class="card">סה״כ הפרשים שליליים<strong>${escapeHtml(money(summary.negativeIls, "ILS"))}</strong></div>
    <div class="card">הפרש נטו בשקלים<strong>${escapeHtml(money(summary.netIls, "ILS"))}</strong></div>
    <div class="card">הפרש נטו בדולרים<strong>${escapeHtml(money(summary.netUsd, "USD"))}</strong></div>
  </div>
  <table>
    <thead>
      <tr>
        <th>תאריך</th><th>שבוע</th><th>לקוח</th><th>קוד לקוח</th><th>הזמנה</th><th>תשלום</th>
        <th>שער הזמנה</th><th>שער תשלום</th><th>הפרש ₪</th><th>הפרש $</th>
      </tr>
    </thead>
    <tbody>${body}</tbody>
  </table>
</body>
</html>`;
}
