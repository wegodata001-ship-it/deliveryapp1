import { formatUsdDisplay } from "@/lib/money-format";
import { formatLocalYmd } from "@/lib/work-week";
import type { CustomerStatement, CustomerStatementLine } from "@/lib/customer-statement";

type HtmlFont = {
  family: string;
  mimeType: string;
  base64: string;
};

export type CustomerStatementPdfMeta = {
  displayName: string;
  customerCode: string;
  fromYmd?: string | null;
  toYmd?: string | null;
  generatedYmd?: string | null;
};

function escapeHtml(value: string | number | null | undefined): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatDisplayDate(ymd: string | null | undefined): string {
  const value = ymd?.trim() ?? "";
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return value || "—";
  return `${match[3]}/${match[2]}/${match[1]}`;
}

function rangeLabel(fromYmd?: string | null, toYmd?: string | null): string {
  const from = fromYmd?.trim() ?? "";
  const to = toYmd?.trim() ?? "";
  if (from && to) return `${formatDisplayDate(from)} – ${formatDisplayDate(to)}`;
  if (from) return `מ־${formatDisplayDate(from)}`;
  if (to) return `עד ${formatDisplayDate(to)}`;
  return "כל התאריכים";
}

function tableRows(lines: CustomerStatementLine[], emptyLabel: string): string {
  if (lines.length === 0) {
    return `<tr class="row-empty"><td colspan="3">${escapeHtml(emptyLabel)}</td></tr>`;
  }
  return lines
    .map((line, index) => {
      const zebra = index % 2 === 1 ? " row-zebra" : "";
      return `<tr class="${zebra.trim()}">
        <td class="col-date"><span class="num">${escapeHtml(formatDisplayDate(line.dateYmd))}</span></td>
        <td class="col-number"><span class="num">${escapeHtml(line.number)}</span></td>
        <td class="col-money"><span class="num">${escapeHtml(formatUsdDisplay(line.amountUsd))}</span></td>
      </tr>`;
    })
    .join("");
}

export function buildCustomerStatementPdfHtml(params: {
  meta: CustomerStatementPdfMeta;
  statement: CustomerStatement;
  font: HtmlFont;
}): string {
  const { meta, statement, font } = params;
  const generated = formatDisplayDate(meta.generatedYmd?.trim() || formatLocalYmd(new Date()));
  const name = meta.displayName.trim() || "—";
  const code = meta.customerCode.trim() || "—";

  return `<!doctype html>
<html dir="rtl" lang="he">
<head>
  <meta charset="utf-8" />
  <style>
    @font-face {
      font-family: "${font.family}";
      src: url("data:${font.mimeType};base64,${font.base64}") format("truetype");
      font-weight: 400 900;
      font-style: normal;
    }
    @page { size: A4; margin: 14mm 12mm 16mm; }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      background: #ffffff;
      color: #0f172a;
      direction: rtl;
      font-family: "${font.family}", sans-serif;
      font-size: 12px;
      line-height: 1.45;
    }
    .brand {
      margin: 0;
      color: #1e3a8a;
      font-size: 22px;
      font-weight: 800;
      letter-spacing: 0.04em;
    }
    h1 {
      margin: 2px 0 14px;
      color: #1e3a8a;
      font-size: 18px;
      font-weight: 700;
    }
    .meta {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 4px 18px;
      margin: 0 0 18px;
      padding-bottom: 12px;
      border-bottom: 1px solid #dbe3ef;
    }
    .meta div { display: flex; justify-content: space-between; gap: 12px; }
    .meta span { color: #475569; }
    .meta strong { font-weight: 700; }
    .num { direction: ltr; unicode-bidi: isolate; }
    h2 {
      margin: 16px 0 8px;
      color: #1e3a8a;
      font-size: 14px;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin: 0 0 8px;
    }
    thead { display: table-header-group; }
    th {
      background: #1e3a8a;
      color: #ffffff;
      font-weight: 700;
      text-align: right;
      padding: 7px 8px;
    }
    td {
      padding: 6px 8px;
      border-bottom: 1px solid #e2e8f0;
      text-align: right;
      vertical-align: middle;
    }
    tr, .summary { break-inside: avoid; page-break-inside: avoid; }
    .row-zebra td { background: #f8fafc; }
    .row-empty td { color: #64748b; text-align: center; }
    .col-money, th.col-money { text-align: left; width: 28%; }
    .col-date { width: 24%; }
    .summary {
      margin-top: 18px;
      border-top: 2px solid #1e3a8a;
      padding-top: 10px;
    }
    .summary div {
      display: flex;
      justify-content: space-between;
      gap: 16px;
      padding: 4px 0;
      font-size: 13px;
      font-weight: 700;
    }
  </style>
</head>
<body>
  <p class="brand">WEGO DELIVER</p>
  <h1>דוח הזמנות ותשלומים</h1>
  <section class="meta">
    <div><span>שם הלקוח</span><strong>${escapeHtml(name)}</strong></div>
    <div><span>קוד לקוח</span><strong class="num">${escapeHtml(code)}</strong></div>
    <div><span>תאריך הפקה</span><strong class="num">${escapeHtml(generated)}</strong></div>
    <div><span>טווח תאריכים</span><strong class="num">${escapeHtml(rangeLabel(meta.fromYmd, meta.toYmd))}</strong></div>
  </section>
  <h2>הזמנות</h2>
  <table>
    <thead>
      <tr>
        <th>תאריך</th>
        <th>מספר הזמנה</th>
        <th class="col-money">סכום הזמנה</th>
      </tr>
    </thead>
    <tbody>${tableRows(statement.orders, "אין הזמנות בתקופה")}</tbody>
  </table>
  <h2>תשלומים</h2>
  <table>
    <thead>
      <tr>
        <th>תאריך</th>
        <th>מספר תשלום</th>
        <th class="col-money">סכום ששולם</th>
      </tr>
    </thead>
    <tbody>${tableRows(statement.payments, "אין תשלומים בתקופה")}</tbody>
  </table>
  <section class="summary">
    <div><span>סה״כ הזמנות</span><span class="num">${escapeHtml(formatUsdDisplay(statement.totalOrdersUsd))}</span></div>
    <div><span>סה״כ תשלומים</span><span class="num">${escapeHtml(formatUsdDisplay(statement.totalPaymentsUsd))}</span></div>
  </section>
</body>
</html>`;
}
