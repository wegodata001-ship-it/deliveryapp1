import * as XLSX from "xlsx";
import { buildAtlasExportHtml } from "@/lib/atlas-export-html";
import { formatLocalYmd } from "@/lib/work-week";

export type ClientLedgerExportScope = "all" | "filtered";
export type ClientLedgerExportKind = "excel" | "pdf";

export type ClientLedgerExportRecord = {
  customerCode: string | null;
  oldCustomerCode: string | null;
  nameHe: string | null;
  nameAr: string | null;
  nameEn: string | null;
  displayName: string;
  phone: string | null;
  phone2: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
  notes: string | null;
  customerType: string | null;
  isActive: boolean;
  countryCode: string;
  createdAt: Date | string;
  updatedAt: Date | string;
};

export const CLIENT_LEDGER_EXPORT_HEADERS = [
  "קוד לקוח",
  "קוד קודם",
  "שם בעברית",
  "שם בערבית",
  "שם באנגלית",
  "שם תצוגה",
  "טלפון",
  "טלפון נוסף",
  "אימייל",
  "כתובת",
  "עיר / יישוב",
  "אזור",
  "מדינה",
  "הערות",
  "סוג לקוח",
  "סטטוס לקוח",
  "סביבת עבודה",
  "תאריך יצירה",
  "תאריך עדכון",
] as const;

const PHONE_COLUMN_INDEXES = [6, 7];

function text(value: string | null | undefined): string {
  const trimmed = value?.trim();
  return trimmed ? trimmed : "—";
}

function phoneText(value: string | null | undefined): string {
  const trimmed = value?.trim();
  return trimmed ? trimmed : "—";
}

function dateText(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return formatLocalYmd(date);
}

function workCountryLabel(code: string): string {
  if (code === "TR") return "טורקיה";
  if (code === "CN") return "סין";
  if (code === "AE") return "אמירויות";
  return code || "—";
}

export function clientLedgerExportRow(record: ClientLedgerExportRecord): string[] {
  return [
    text(record.customerCode),
    text(record.oldCustomerCode),
    text(record.nameHe),
    text(record.nameAr),
    text(record.nameEn),
    text(record.displayName),
    phoneText(record.phone),
    phoneText(record.phone2),
    text(record.email),
    text(record.address),
    text(record.city),
    text(record.region),
    text(record.country),
    text(record.notes),
    text(record.customerType),
    record.isActive ? "פעיל" : "לא פעיל",
    workCountryLabel(record.countryCode),
    dateText(record.createdAt),
    dateText(record.updatedAt),
  ];
}

export function clientLedgerExportTitle(scope: ClientLedgerExportScope): string {
  return scope === "filtered" ? "דוח לקוחות — לפי סינון" : "דוח לקוחות — כל הלקוחות";
}

export function clientLedgerExportFilename(scope: ClientLedgerExportScope, ext: "xlsx" | "html"): string {
  const stamp = formatLocalYmd(new Date());
  const scopePart = scope === "filtered" ? "מסונן" : "הכל";
  return `customers_report_${scopePart}_${stamp}.${ext}`;
}

function forcePhoneCellsAsText(worksheet: XLSX.WorkSheet, headerRow: number, rowCount: number) {
  for (const col of PHONE_COLUMN_INDEXES) {
    for (let r = headerRow; r < headerRow + rowCount; r++) {
      const addr = XLSX.utils.encode_cell({ r, c: col });
      const cell = worksheet[addr];
      if (!cell) continue;
      cell.t = "s";
      cell.v = String(cell.v ?? "");
      cell.z = "@";
      cell.w = String(cell.v);
    }
  }
}

export function generateClientLedgerExcel(params: {
  scope: ClientLedgerExportScope;
  rows: string[][];
}): Buffer {
  const title = `${clientLedgerExportTitle(params.scope)} · ${formatLocalYmd(new Date())} · ${params.rows.length} לקוחות`;
  const aoa: string[][] = [[title], [...CLIENT_LEDGER_EXPORT_HEADERS], ...params.rows];
  const worksheet = XLSX.utils.aoa_to_sheet(aoa);
  forcePhoneCellsAsText(worksheet, 2, params.rows.length);
  worksheet["!cols"] = CLIENT_LEDGER_EXPORT_HEADERS.map((header, index) => ({
    wch: Math.max(12, Math.min(36, header.length + 8), ...params.rows.map((row) => String(row[index] ?? "").length + 2)),
  }));
  worksheet["!views"] = [{ RTL: true }];
  const workbook = XLSX.utils.book_new();
  workbook.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(workbook, worksheet, "לקוחות");
  return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

export function buildClientLedgerExportHtml(params: {
  scope: ClientLedgerExportScope;
  rows: string[][];
}): string {
  const stamp = formatLocalYmd(new Date());
  return buildAtlasExportHtml({
    title: `${clientLedgerExportTitle(params.scope)} · ${stamp}`,
    headers: [...CLIENT_LEDGER_EXPORT_HEADERS],
    rows: params.rows,
    meta: { extraMeta: `הופק: ${stamp} · ${params.rows.length} לקוחות` },
    extraStyles: "table.atlas-table{font-size:11px} table.atlas-table th,table.atlas-table td{padding:8px 10px}",
  });
}
