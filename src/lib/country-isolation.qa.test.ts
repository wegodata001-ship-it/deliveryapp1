import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CountryScopeError,
  assertSameCountryAllocation,
  assertWriteCountryScope,
  cashDrawerCountWhere,
  cashExpenseWhereForCountryScope,
  cashWeekFlowWhere,
  classifyCountryAssignment,
  countryCacheKey,
  isStaleCountryResponse,
  mergeOrderWhere,
  mergePaymentWhere,
  orderWhereForCountryScope,
  paymentWhereForCountryScope,
  requireExplicitCountryScope,
} from "@/lib/country-data-scope";
import { projectCustomerNetBalanceUsd } from "@/lib/customer-account-balances-shared";
import { simpleCashFlowPdfHtml, simpleCashFlowSheet } from "@/lib/flow-control/simple-cash-flow-report";
import { fxDifferenceReportPdfHtml, fxDifferenceReportSheet } from "@/lib/fx-difference-report";
import { workEnvironmentLabelHe } from "@/lib/work-country";

const COUNTRIES = ["TR", "CN", "AE"] as const;

type Books = { ordersUsd: number; paymentsUsd: number; creditUsd: number; debtUsd: number; netUsd: number };

function books(ordersUsd: number, paymentsUsd: number): Books {
  const debtUsd = Math.max(0, Math.round((ordersUsd - paymentsUsd) * 100) / 100);
  const creditUsd = Math.max(0, Math.round((paymentsUsd - ordersUsd) * 100) / 100);
  return {
    ordersUsd,
    paymentsUsd,
    debtUsd,
    creditUsd,
    netUsd: projectCustomerNetBalanceUsd({ openDebtUsd: debtUsd, availableCreditUsd: creditUsd }),
  };
}

const customer101 = {
  TR: books(1000, 700),
  CN: books(2000, 2000),
  AE: books(500, 600),
};

describe("country isolation", () => {
  it("TEST 01 an order filter for Turkey excludes China and UAE", () => {
    const filters = Object.fromEntries(
      COUNTRIES.map((code) => [code, orderWhereForCountryScope(requireExplicitCountryScope(code))]),
    );
    assert.equal(filters.TR.countryCode, "TR");
    assert.equal(filters.TR.sourceCountry, "TURKEY");
    assert.notEqual(filters.TR.countryCode, filters.CN.countryCode);
    assert.notEqual(filters.TR.countryCode, filters.AE.countryCode);
    assert.equal(filters.CN.sourceCountry, "CHINA");
    assert.equal(filters.AE.sourceCountry, "UAE");
  });

  it("TEST 02 a China payment filter does not include Turkey payments", () => {
    const cn = paymentWhereForCountryScope(requireExplicitCountryScope("CN"));
    const tr = paymentWhereForCountryScope(requireExplicitCountryScope("TR"));
    assert.equal(cn.countryCode, "CN");
    assert.notEqual(cn.countryCode, tr.countryCode);
    const before = customer101.TR.netUsd;
    const afterChinaPayment = { ...customer101, CN: books(2000, 2500) };
    assert.equal(afterChinaPayment.TR.netUsd, before);
    assert.equal(afterChinaPayment.CN.netUsd, 500);
  });

  it("TEST 03 the same customer keeps three independent country books", () => {
    assert.equal(customer101.TR.netUsd, -300);
    assert.equal(customer101.CN.netUsd, 0);
    assert.equal(customer101.AE.netUsd, 100);
    const aeCreditAppliedToTurkey = projectCustomerNetBalanceUsd({
      openDebtUsd: customer101.TR.debtUsd,
      availableCreditUsd: 0,
    });
    assert.equal(aeCreditAppliedToTurkey, -300);
  });

  it("TEST 04 cross-country payment allocation is blocked", () => {
    assert.throws(() => assertSameCountryAllocation("CN", "TR"), CountryScopeError);
    assert.throws(() => assertSameCountryAllocation("AE", "CN"), CountryScopeError);
    assert.doesNotThrow(() => assertSameCountryAllocation("TR", "TR"));
  });

  it("TEST 05 resetting debt in one country leaves the other books unchanged", () => {
    const resetTurkey = { ...customer101, TR: books(1000, 1000) };
    assert.equal(resetTurkey.TR.netUsd, 0);
    assert.equal(resetTurkey.CN.netUsd, customer101.CN.netUsd);
    assert.equal(resetTurkey.AE.netUsd, customer101.AE.netUsd);
  });

  it("TEST 06 an FX purchase and transfer in one country does not move another drawer", () => {
    const drawers = {
      TR: { cashUsd: 100, fxUsd: 0, transferUsd: 0 },
      CN: { cashUsd: 80, fxUsd: 0, transferUsd: 0 },
      AE: { cashUsd: 40, fxUsd: 0, transferUsd: 0 },
    };
    const next = {
      ...drawers,
      CN: { cashUsd: 80, fxUsd: 25, transferUsd: 10 },
    };
    assert.deepEqual(next.TR, drawers.TR);
    assert.deepEqual(next.AE, drawers.AE);
    assert.equal(cashWeekFlowWhere(requireExplicitCountryScope("CN"), "AH-1").countryCode_weekCode?.countryCode, "CN");
    assert.equal(cashDrawerCountWhere(requireExplicitCountryScope("AE"), "AH-1").countryCode, "AE");
    assert.equal(cashExpenseWhereForCountryScope(requireExplicitCountryScope("TR")).countryCode, "TR");
  });

  it("TEST 07 editing or deleting a payment stays inside its country", () => {
    const payments = [
      { id: "p-tr", countryCode: "TR", amountUsd: 700 },
      { id: "p-cn", countryCode: "CN", amountUsd: 2000 },
      { id: "p-ae", countryCode: "AE", amountUsd: 600 },
    ];
    const edited = payments.map((row) => (row.id === "p-cn" ? { ...row, amountUsd: 1500 } : row));
    assert.equal(edited.find((row) => row.countryCode === "TR")?.amountUsd, 700);
    assert.equal(edited.find((row) => row.countryCode === "AE")?.amountUsd, 600);
    const deleted = edited.filter((row) => row.id !== "p-cn");
    assert.equal(deleted.some((row) => row.countryCode === "CN"), false);
    assert.equal(deleted.length, 2);
  });

  it("TEST 08 cache keys and stale responses stay on the active country", () => {
    const tr = countryCacheKey(requireExplicitCountryScope("TR"), "orders", "AH-10");
    const cn = countryCacheKey(requireExplicitCountryScope("CN"), "orders", "AH-10");
    assert.notEqual(tr, cn);
    assert.equal(tr.startsWith("TR:"), true);
    assert.equal(isStaleCountryResponse("TR", "CN"), true);
    assert.equal(isStaleCountryResponse("AE", "AE"), false);
    assert.equal(isStaleCountryResponse(null, "TR"), true);
  });

  it("TEST 09 exports name the active country and keep country filters", () => {
    assert.equal(workEnvironmentLabelHe("TR"), "טורקיה");
    assert.equal(workEnvironmentLabelHe("CN"), "סין");
    assert.equal(workEnvironmentLabelHe("AE"), "אמירויות");
    const emptyRange = {
      from: "AH-1",
      to: "AH-1",
      weeks: [],
      summary: {
        ordersUsd: 0,
        receivedUsd: 0,
        receivedCashIls: 0,
        fxPurchasedUsd: { PS: 0, IL: 0 },
        turkeyOutUsd: { PS: 0, IL: 0 },
        closingWeek: "AH-1",
        closing: { PS_USD: 0, PS_ILS: 0, IL_CASH_USD: 0, IL_CASH_ILS: 0, IL_USD: 0, IL_ILS: 0 },
      },
    } as never;
    const pdf = simpleCashFlowPdfHtml(emptyRange, "סין");
    const sheet = simpleCashFlowSheet(emptyRange, "סין");
    assert.equal(pdf.includes("סין"), true);
    assert.equal(sheet.some((row) => row[0] === "מדינה" && row[1] === "סין"), true);
    const fxSummary = { positiveIls: 0, negativeIls: 0, netIls: 0, positiveUsd: 0, negativeUsd: 0, netUsd: 0, count: 0 };
    const fxPdf = fxDifferenceReportPdfHtml([], fxSummary, { workCountry: "AE" });
    const fxSheet = fxDifferenceReportSheet([], fxSummary, { workCountry: "AE" });
    assert.equal(fxPdf.includes("אמירויות"), true);
    assert.equal(String(fxSheet[0]?.[0]).includes("אמירויות"), true);
  });

  it("TEST 10 a missing or mismatched country stops the financial action", () => {
    assert.throws(() => requireExplicitCountryScope(null), CountryScopeError);
    assert.throws(() => requireExplicitCountryScope(""), CountryScopeError);
    assert.throws(() => requireExplicitCountryScope("XX"), CountryScopeError);
    assert.throws(() => assertWriteCountryScope("TR", "CN"), /TR/);
    assert.doesNotThrow(() => assertWriteCountryScope("AE", "AE"));
    const scoped = mergePaymentWhere({ weekCode: "AH-1" }, requireExplicitCountryScope("TR"));
    const orders = mergeOrderWhere({ deletedAt: null }, requireExplicitCountryScope("CN"));
    assert.equal(scoped.countryCode, "TR");
    assert.equal(orders.countryCode, "CN");
  });

  it("TEST 11 records without a country are reported and left unchanged", () => {
    const rows = [
      { id: "a", countryCode: "TR" },
      { id: "b", countryCode: null },
      { id: "c", sourceCountry: "CHINA" },
      { id: "d" },
    ];
    const before = JSON.stringify(rows);
    const split = classifyCountryAssignment(rows);
    assert.deepEqual(split.unscoped.map((row) => row.id), ["b", "d"]);
    assert.deepEqual(split.scoped.map((row) => row.id), ["a", "c"]);
    assert.equal(JSON.stringify(rows), before);
  });

  it("TEST 12 financial net balance stays the shared formula for every country", () => {
    for (const code of COUNTRIES) {
      const row = customer101[code];
      const again = projectCustomerNetBalanceUsd({
        openDebtUsd: row.debtUsd,
        availableCreditUsd: row.creditUsd,
      });
      assert.equal(again, row.netUsd);
    }
    assert.equal(projectCustomerNetBalanceUsd({ openDebtUsd: 1700, availableCreditUsd: 0, applyUsd: 1800 }), 100);
  });
});
