import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as XLSX from "xlsx";
import {
  CLIENT_LEDGER_EXPORT_HEADERS,
  buildClientLedgerExportHtml,
  clientLedgerExportRow,
  generateClientLedgerExcel,
} from "@/lib/client-ledger-export";
import {
  buildClientLedgerListWhere,
  clientLedgerHasActiveFilters,
} from "@/lib/client-ledger-list-where";

const sample = {
  customerCode: "101",
  oldCustomerCode: null,
  nameHe: "לקוח בדיקה",
  nameAr: "عميل تجريبي",
  nameEn: "Test Customer",
  displayName: "לקוח בדיקה",
  phone: "0500000101",
  phone2: "0500000199",
  email: "test@example.com",
  address: "רחוב הבדיקה 1",
  city: "חיפה",
  region: "צפון",
  country: "ישראל",
  notes: "הערה",
  customerType: "רגיל",
  isActive: true,
  countryCode: "TR",
  createdAt: new Date("2026-12-20T10:00:00"),
  updatedAt: new Date("2026-12-21T10:00:00"),
};

describe("client ledger export", () => {
  it("includes every existing customer business field", () => {
    const row = clientLedgerExportRow(sample);
    assert.equal(row.length, CLIENT_LEDGER_EXPORT_HEADERS.length);
    assert.equal(row[0], "101");
    assert.equal(row[2], "לקוח בדיקה");
    assert.equal(row[3], "عميل تجريبي");
    assert.equal(row[4], "Test Customer");
    assert.equal(row[6], "0500000101");
    assert.equal(row[7], "0500000199");
    assert.equal(row[10], "חיפה");
    assert.equal(row[15], "פעיל");
  });

  it("keeps leading zeros on phone numbers in Excel", () => {
    const buf = generateClientLedgerExcel({
      scope: "all",
      rows: [clientLedgerExportRow(sample)],
    });
    const workbook = XLSX.read(buf, { type: "buffer" });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const phone = sheet["G3"];
    const phone2 = sheet["H3"];
    assert.equal(phone?.t, "s");
    assert.equal(String(phone?.v), "0500000101");
    assert.equal(phone2?.t, "s");
    assert.equal(String(phone2?.v), "0500000199");
    assert.equal(sheet["C3"]?.v, "לקוח בדיקה");
    assert.equal(sheet["D3"]?.v, "عميل تجريبي");
  });

  it("renders Hebrew and Arabic in the PDF HTML", () => {
    const html = buildClientLedgerExportHtml({
      scope: "filtered",
      rows: [clientLedgerExportRow(sample)],
    });
    assert.match(html, /לקוח בדיקה/);
    assert.match(html, /عميل تجريبي/);
    assert.match(html, /0500000101/);
    assert.match(html, /דוח לקוחות — לפי סינון/);
  });

  it("builds the same filtered where used by the list", () => {
    const where = buildClientLedgerListWhere({ query: "101", fromYmd: "2026-12-20", toYmd: "2026-12-21" });
    assert.equal(where.deletedAt, null);
    assert.equal(where.isActive, true);
    assert.ok(where.OR);
    assert.equal(clientLedgerHasActiveFilters({ query: "101" }), true);
    assert.equal(clientLedgerHasActiveFilters({}), false);
  });
});
