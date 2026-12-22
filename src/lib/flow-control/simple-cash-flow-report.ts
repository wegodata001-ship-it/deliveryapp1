import type { SimpleCashFlowRange } from "@/app/admin/cash-flow/simple-cash-flow-action";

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

export function simpleCashFlowSheet(range: SimpleCashFlowRange): (string | number)[][] {
  const header = [
    "שבוע",
    "תאריך",
    "ריק",
    "הזמנות $",
    "התקבל $",
    "התקבל מזומן ₪",
    "העברה $",
    "העברה ₪",
    "אשראי $",
    "אשראי ₪",
    "צ׳קים $",
    "צ׳קים ₪",
    "הפרשי שער מט״ח",
    "PS יציאת $",
    "PS יציאת ₪",
    "PS מט״ח ₪",
    "PS מט״ח $",
    "PS שער",
    "PS עמלה $",
    "PS עמלה ₪",
    "PS טורקיה $",
    "העברות $ מ־PS",
    "PS לבנק ₪",
    "IL מט״ח ₪",
    "IL מט״ח $",
    "IL שער",
    "IL עמלה $",
    "IL עמלה ₪",
    "IL טורקיה $",
    "IL טורקיה ₪",
    "סגירת PS $",
    "סגירת PS ₪",
    "סגירת IL $",
    "סגירת IL ₪",
    "יתרה לטורקיה $",
  ];
  const rows = range.weeks.map((row) => [
    row.week,
    row.weekStartYmd,
    row.empty ? "כן" : "",
    row.ordersUsd,
    row.receipts.receivedUsd,
    row.receipts.receivedCashIls,
    row.receipts.transfer.usd,
    row.receipts.transfer.ils,
    row.receipts.credit.usd,
    row.receipts.credit.ils,
    row.receipts.checks.usd,
    row.receipts.checks.ils,
    row.fxDifferenceIls,
    row.activity.psUsdOut,
    row.activity.psIlsOut,
    row.activity.fxPs.ils,
    row.activity.fxPs.usd,
    row.activity.fxPs.rate ?? "",
    row.activity.psCommissionUsd,
    row.activity.psCommissionIls,
    row.activity.turkeyOutUsd.PS,
    row.activity.psToIlUsd + row.activity.turkeyOutUsd.PS,
    row.activity.bankIls,
    row.activity.fxIl.ils,
    row.activity.fxIl.usd,
    row.activity.fxIl.rate ?? "",
    row.activity.ilCommissionUsd,
    row.activity.ilCommissionIls,
    row.activity.turkeyOutUsd.IL,
    row.activity.turkeyOutIls.IL,
    row.books.PS_USD.closing,
    row.books.PS_ILS.closing,
    row.books.IL_USD.closing,
    row.books.IL_ILS.closing,
    row.turkeySettlement.balanceUsd,
  ]);
  const summary = range.summary;
  rows.push([]);
  rows.push(["סיכום פעילות בטווח", `${range.from} עד ${range.to}`]);
  rows.push(["הזמנות $", summary.ordersUsd]);
  rows.push(["התקבל $", summary.receivedUsd]);
  rows.push(["התקבל מזומן ₪", summary.receivedCashIls]);
  rows.push(["הפרשי שער מט״ח", summary.fxDifferenceIls]);
  rows.push(["רכישת מט״ח PS $", summary.fxPurchasedUsd.PS]);
  rows.push(["רכישת מט״ח IL $", summary.fxPurchasedUsd.IL]);
  rows.push(["העברה לטורקיה PS $", summary.turkeyOutUsd.PS]);
  rows.push(["העברה לטורקיה IL $", summary.turkeyOutUsd.IL]);
  rows.push([`יתרת סגירה ${summary.closingWeek} — PS $`, summary.closing.PS_USD]);
  rows.push([`יתרת סגירה ${summary.closingWeek} — PS ₪`, summary.closing.PS_ILS]);
  rows.push([`יתרת סגירה ${summary.closingWeek} — IL $`, summary.closing.IL_USD]);
  rows.push([`יתרת סגירה ${summary.closingWeek} — IL ₪`, summary.closing.IL_ILS]);
  return [header, ...rows];
}

function table(title: string, headers: string[], body: string[][]): string {
  const head = headers.map((header) => `<th>${escapeHtml(header)}</th>`).join("");
  const rows = body
    .map((cells) => `<tr>${cells.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`)
    .join("");
  return `<h2>${escapeHtml(title)}</h2><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`;
}

export function simpleCashFlowPdfHtml(range: SimpleCashFlowRange): string {
  const summary = range.summary;
  const auto = range.weeks.map((row) => [
    row.week,
    row.empty ? "ריק" : row.weekStartYmd,
    money(row.ordersUsd, "USD"),
    money(row.receipts.receivedUsd, "USD"),
    money(row.receipts.receivedCashIls, "ILS"),
    money(row.receipts.transfer.usd, "USD"),
    money(row.receipts.transfer.ils, "ILS"),
    money(row.receipts.credit.usd, "USD"),
    money(row.receipts.credit.ils, "ILS"),
    money(row.receipts.checks.usd, "USD"),
    money(row.receipts.checks.ils, "ILS"),
    money(row.fxDifferenceIls, "ILS"),
  ]);
  const ps = range.weeks.map((row) => [
    row.week,
    money(row.activity.psUsdOut, "USD"),
    money(row.activity.psIlsOut, "ILS"),
    money(row.activity.fxPs.ils, "ILS"),
    money(row.activity.fxPs.usd, "USD"),
    row.activity.fxPs.rate?.toFixed(2) ?? "—",
    money(row.activity.psCommissionUsd, "USD"),
    money(row.activity.psCommissionIls, "ILS"),
    money(row.activity.turkeyOutUsd.PS, "USD"),
    money(row.activity.psToIlUsd + row.activity.turkeyOutUsd.PS, "USD"),
    money(row.activity.bankIls, "ILS"),
    money(row.books.PS_USD.closing, "USD"),
    money(row.books.PS_ILS.closing, "ILS"),
  ]);
  const il = range.weeks.map((row) => [
    row.week,
    money(row.activity.fxIl.ils, "ILS"),
    money(row.activity.fxIl.usd, "USD"),
    row.activity.fxIl.rate?.toFixed(2) ?? "—",
    money(row.activity.ilCommissionUsd, "USD"),
    money(row.activity.ilCommissionIls, "ILS"),
    money(row.activity.turkeyOutUsd.IL, "USD"),
    money(row.activity.turkeyOutIls.IL, "ILS"),
    money(row.books.IL_USD.closing, "USD"),
    money(row.books.IL_ILS.closing, "ILS"),
  ]);
  return `<!doctype html>
<html dir="rtl" lang="he">
<head>
  <meta charset="utf-8" />
  <style>
    @page { size: A4 landscape; margin: 10mm; }
    body { font-family: Arial, sans-serif; direction: rtl; color: #0f172a; }
    h1, h2 { color: #1e3a8a; }
    table { width: 100%; border-collapse: collapse; margin: 0 0 16px; }
    thead { display: table-header-group; }
    tr { break-inside: avoid; }
    th { background: #1e3a8a; color: #fff; text-align: right; padding: 4px; font-size: 10px; }
    td { border-bottom: 1px solid #e2e8f0; padding: 4px; font-size: 10px; }
    .note { color: #475569; }
  </style>
</head>
<body>
  <h1>WEGO DELIVER — בקרת תזרים</h1>
  <p>${escapeHtml(range.from)} עד ${escapeHtml(range.to)}</p>
  <p class="note">סיכום הפעילות הוא סכום התנועות בטווח. יתרות הסגירה הן של ${escapeHtml(summary.closingWeek)} בלבד, ולא חיבור של סגירות שבועיות.</p>
  <p>הזמנות ${escapeHtml(money(summary.ordersUsd, "USD"))} · התקבל ${escapeHtml(money(summary.receivedUsd, "USD"))} · מזומן ${escapeHtml(money(summary.receivedCashIls, "ILS"))}</p>
  <p>רכישת מט״ח PS ${escapeHtml(money(summary.fxPurchasedUsd.PS, "USD"))} · IL ${escapeHtml(money(summary.fxPurchasedUsd.IL, "USD"))}</p>
  ${table("אוטומטי", ["שבוע", "תאריך", "הזמנות", "התקבל $", "מזומן ₪", "העברה $", "העברה ₪", "אשראי $", "אשראי ₪", "צ׳קים $", "צ׳קים ₪", "הפרשי שער"], auto)}
  ${table("PS", ["שבוע", "יציאה $", "יציאה ₪", "מט״ח ₪", "מט״ח $", "שער", "עמלה $", "עמלה ₪", "טורקיה $", "העברות $ מ־PS", "לבנק ₪", "סגירת $", "סגירת ₪"], ps)}
  ${table("IL", ["שבוע", "מט״ח ₪", "מט״ח $", "שער", "עמלה $", "עמלה ₪", "טורקיה $", "טורקיה ₪", "סגירת $", "סגירת ₪"], il)}
</body>
</html>`;
}
