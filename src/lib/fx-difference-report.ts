/**
 * דוח הפרשי שער מט״ח.
 * הסיכום והפירוט נגזרים מהפרש ממומש בין שער קליטת התשלום לשער רכישת המט״ח.
 * אינו משנה חוב, זכות, עמלה, תקבול או יתרות קופה.
 */

import { roundFxMoney } from "@/lib/payment-fx-difference";
import type { RealizedFxDifferenceRow, RealizedFxMissing } from "@/lib/realized-fx-difference";
import { defaultPaymentIntakeDateYmd } from "@/lib/payment-intake-default-week";
import { getAhWeekRange } from "@/lib/weeks/ah-week";
import { parseAhWeekNumber, toAhWeekCode } from "@/lib/weeks/ah-week-nav";
import { workEnvironmentLabelHe } from "@/lib/work-country";

export type FxDifferenceReportFilters = {
  weekFrom?: string;
  weekTo?: string;
  dateFrom?: string;
  dateTo?: string;
  customerId?: string;
  paymentQuery?: string;
  orderQuery?: string;
  purchaseQuery?: string;
  workCountry?: string | null;
};

export function fxDifferenceDefaultDateRange(weekFrom?: string, weekTo?: string): { dateFrom: string; dateTo: string } {
  const fromWeek = (weekFrom ?? "").trim();
  const toWeek = (weekTo ?? weekFrom ?? "").trim();
  const fromRange = fromWeek ? getAhWeekRange(fromWeek) : null;
  const toRange = toWeek ? getAhWeekRange(toWeek) : null;
  const intakeFrom = fromWeek ? defaultPaymentIntakeDateYmd(fromWeek) : "";
  return {
    dateFrom: intakeFrom || fromRange?.from || "",
    dateTo: toRange?.to || fromRange?.to || "",
  };
}

export type FxDifferenceReportRow = RealizedFxDifferenceRow & {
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

function matchesQuery(value: string, query: string): boolean {
  if (!query) return true;
  return value.toLowerCase().includes(query.toLowerCase());
}

export function movementMatchesFxFilters(
  row: Pick<
    RealizedFxDifferenceRow,
    "weekCode" | "purchaseDateYmd" | "customerId" | "paymentCode" | "paymentNumber" | "orderNumber" | "purchaseId"
  >,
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
  if (dateFrom && row.purchaseDateYmd && row.purchaseDateYmd < dateFrom) return false;
  if (dateTo && row.purchaseDateYmd && row.purchaseDateYmd > dateTo) return false;
  const customerId = clean(filters.customerId);
  if (customerId && row.customerId !== customerId) return false;
  const paymentQuery = clean(filters.paymentQuery);
  if (paymentQuery) {
    const paymentText = `${row.paymentCode} ${row.paymentNumber ?? ""}`.trim();
    if (!matchesQuery(paymentText, paymentQuery)) return false;
  }
  const orderQuery = clean(filters.orderQuery);
  if (orderQuery && !matchesQuery(row.orderNumber, orderQuery)) return false;
  const purchaseQuery = clean(filters.purchaseQuery);
  if (purchaseQuery && !matchesQuery(row.purchaseId, purchaseQuery)) return false;
  return true;
}

export function filterFxDifferenceMovements<
  T extends Pick<
    RealizedFxDifferenceRow,
    "weekCode" | "purchaseDateYmd" | "customerId" | "paymentCode" | "paymentNumber" | "orderNumber" | "purchaseId"
  >,
>(rows: T[], filters: FxDifferenceReportFilters): T[] {
  return rows.filter((row) => movementMatchesFxFilters(row, filters));
}

export function summarizeFxDifferenceReport(
  rows: Array<Pick<RealizedFxDifferenceRow, "differenceIls" | "differenceUsd">>,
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
  missing: RealizedFxMissing[] = [],
): (string | number)[][] {
  const header = [
    "תאריך רכישה",
    "שבוע",
    "מדינה",
    "קופה",
    "לקוח",
    "קוד לקוח",
    "הזמנה",
    "קליטת תשלום",
    "רכישת מט״ח",
    "שקלים ששויכו",
    "שער קליטה",
    "שער רכישה",
    "דולר לפי שער קליטה",
    "דולר שנרכש",
    "הפרש שער",
    "רווח/הפסד ₪",
    "רווח/הפסד $",
  ];
  const body = rows.map((row) => [
    row.purchaseDateYmd,
    row.weekCode,
    row.countryCode,
    row.track,
    row.customerName,
    row.customerCode,
    row.orderNumber,
    row.paymentCode,
    row.purchaseId,
    row.allocatedIls,
    row.paymentRate,
    row.purchaseRate,
    row.referenceUsd,
    row.purchasedUsd,
    row.rateDiff,
    row.differenceIls,
    row.differenceUsd,
  ]);
  return [
    [`הפרשי שער מט״ח${filters.workCountry ? ` — ${workEnvironmentLabelHe(filters.workCountry)}` : ""}`],
    ["משבוע", filters.weekFrom ?? ""],
    ["עד שבוע", filters.weekTo ?? ""],
    ["מתאריך", filters.dateFrom ?? ""],
    ["עד תאריך", filters.dateTo ?? ""],
    ["קליטת תשלום", filters.paymentQuery ?? ""],
    ["הזמנה", filters.orderQuery ?? ""],
    [],
    ["סה״כ הפרשי שער חיוביים ₪", summary.positiveIls],
    ["סה״כ הפרשי שער שליליים ₪", summary.negativeIls],
    ["הפרש נטו ₪", summary.netIls],
    ["הפרש נטו $", summary.netUsd],
    [],
    header,
    ...body,
    [],
    ...missing.map((row) => ["חסר מידע", row.weekCode, row.track, row.purchaseId, row.allocatedIls, row.reason]),
  ];
}

export function fxDifferenceReportPdfHtml(
  rows: FxDifferenceReportRow[],
  summary: FxDifferenceReportSummary,
  filters: FxDifferenceReportFilters,
  missing: RealizedFxMissing[] = [],
): string {
  const body = rows
    .map(
      (row) => `<tr>
        <td>${escapeHtml(row.purchaseDateYmd)}</td>
        <td>${escapeHtml(row.weekCode)}</td>
        <td>${escapeHtml(row.countryCode)}</td>
        <td>${escapeHtml(row.track)}</td>
        <td>${escapeHtml(row.customerName)}</td>
        <td>${escapeHtml(row.orderNumber)}</td>
        <td>${escapeHtml(row.paymentCode)}</td>
        <td>${escapeHtml(row.purchaseId)}</td>
        <td>${escapeHtml(row.allocatedIls.toFixed(2))}</td>
        <td>${escapeHtml(row.paymentRate.toFixed(4))}</td>
        <td>${escapeHtml(row.purchaseRate.toFixed(4))}</td>
        <td>${escapeHtml(row.referenceUsd.toFixed(2))}</td>
        <td>${escapeHtml(row.purchasedUsd.toFixed(2))}</td>
        <td>${escapeHtml(row.rateDiff.toFixed(4))}</td>
        <td>${escapeHtml(money(row.differenceIls, "ILS"))}</td>
        <td>${escapeHtml(money(row.differenceUsd, "USD"))}</td>
      </tr>`,
    )
    .join("");
  const missingHtml = missing
    .map(
      (row) =>
        `<p>${escapeHtml(row.weekCode)} · ${escapeHtml(row.track)} · ${escapeHtml(row.purchaseId)} · ₪${escapeHtml(row.allocatedIls.toFixed(2))} · ${escapeHtml(row.reason)}</p>`,
    )
    .join("");
  const range = [
    filters.weekFrom ? `משבוע ${filters.weekFrom}` : "",
    filters.weekTo ? `עד שבוע ${filters.weekTo}` : "",
    filters.dateFrom ? `מתאריך ${filters.dateFrom}` : "",
    filters.dateTo ? `עד תאריך ${filters.dateTo}` : "",
    filters.paymentQuery ? `קליטה ${filters.paymentQuery}` : "",
    filters.orderQuery ? `הזמנה ${filters.orderQuery}` : "",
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
  <h1>WEGO DELIVER — הפרשי שער מט״ח${filters.workCountry ? ` — ${escapeHtml(workEnvironmentLabelHe(filters.workCountry))}` : ""}</h1>
  <p>${escapeHtml(range || "כל התנועות")}</p>
  <div class="cards">
    <div class="card">סה״כ הפרשי שער חיוביים<strong>${escapeHtml(money(summary.positiveIls, "ILS"))}</strong></div>
    <div class="card">סה״כ הפרשי שער שליליים<strong>${escapeHtml(money(summary.negativeIls, "ILS"))}</strong></div>
    <div class="card">הפרש נטו בשקלים<strong>${escapeHtml(money(summary.netIls, "ILS"))}</strong></div>
    <div class="card">הפרש נטו בדולרים<strong>${escapeHtml(money(summary.netUsd, "USD"))}</strong></div>
  </div>
  <table>
    <thead>
      <tr>
        <th>תאריך רכישה</th><th>שבוע</th><th>מדינה</th><th>קופה</th><th>לקוח</th><th>הזמנה</th>
        <th>קליטה</th><th>רכישה</th><th>שקלים</th><th>שער קליטה</th><th>שער רכישה</th>
        <th>דולר קליטה</th><th>דולר שנרכש</th><th>הפרש שער</th><th>הפרש ₪</th><th>הפרש $</th>
      </tr>
    </thead>
    <tbody>${body}</tbody>
  </table>
  ${missingHtml}
</body>
</html>`;
}
