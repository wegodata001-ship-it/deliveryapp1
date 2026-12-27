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
  clientLedgerExportWhere,
  clientLedgerFilteredExportLabel,
  clientLedgerHasActiveFilters,
  customerLedgerListWhere,
} from "@/lib/client-ledger-list-where";
import { CountryScopeError } from "@/lib/country-data-scope";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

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
    const where = buildClientLedgerListWhere({
      workCountry: "TR",
      query: "101",
      fromYmd: "2026-12-20",
      toYmd: "2026-12-21",
    });
    assert.equal(where.deletedAt, null);
    assert.equal(where.isActive, true);
    assert.equal(where.countryCode, "TR");
    assert.ok(where.OR);
    assert.equal(clientLedgerHasActiveFilters({ query: "101" }), true);
    assert.equal(clientLedgerHasActiveFilters({}), false);
  });

  it("searches name, customer code, and phone in the shared list where", () => {
    const where = buildClientLedgerListWhere({ workCountry: "CN", query: "050" });
    const or = where.OR as Array<Record<string, unknown>>;
    const keys = or.map((part) => Object.keys(part)[0]);
    assert.ok(keys.includes("customerCode"));
    assert.ok(keys.includes("oldCustomerCode"));
    assert.ok(keys.includes("displayName"));
    assert.ok(keys.includes("nameHe"));
    assert.ok(keys.includes("nameAr"));
    assert.ok(keys.includes("nameEn"));
    assert.ok(keys.includes("phone"));
    assert.ok(keys.includes("phone2"));
    assert.equal(where.countryCode, "CN");
  });

  it("uses the unfiltered country where when filtered export has no active filters", () => {
    const filtered = clientLedgerExportWhere({ workCountry: "AE", scope: "filtered" });
    const all = clientLedgerExportWhere({ workCountry: "AE", scope: "all" });
    assert.deepEqual(filtered, customerLedgerListWhere("AE"));
    assert.deepEqual(all, customerLedgerListWhere("AE"));
    assert.equal(filtered.countryCode, "AE");
  });

  it("keeps date and search filters on the filtered export where", () => {
    const filtered = clientLedgerExportWhere({
      workCountry: "TR",
      scope: "filtered",
      query: "אחמד",
      fromYmd: "2026-12-01",
      toYmd: "2026-12-27",
    });
    const all = clientLedgerExportWhere({ workCountry: "TR", scope: "all" });
    assert.equal(filtered.countryCode, "TR");
    assert.ok(filtered.OR);
    assert.ok(filtered.createdAt);
    assert.equal(all.OR, undefined);
    assert.equal(all.createdAt, undefined);
  });

  it("stops list and export where when country is missing", () => {
    assert.throws(() => buildClientLedgerListWhere({ workCountry: "", query: "101" }), CountryScopeError);
    assert.throws(() => clientLedgerExportWhere({ workCountry: "XX", scope: "all" }), CountryScopeError);
  });

  it("shows the filtered customer count on the export option", () => {
    assert.equal(clientLedgerFilteredExportLabel(25), "לקוחות לפי סינון — 25 לקוחות");
    const modal = readFileSync(resolve("src/components/admin/ClientLedgerExportModal.tsx"), "utf8");
    assert.match(modal, /clientLedgerFilteredExportLabel\(filteredCount\)/);
    assert.doesNotMatch(modal, /disabled=\{busy \|\| !hasFilters\}/);
    assert.match(modal, /onClick=\{\(\) => \{\s*if \(!busy\) setScope\("filtered"\);/);
  });
});
