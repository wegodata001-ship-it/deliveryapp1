/**
 * Auto-match uses the selected payment intake week and the same collectible
 * debt shown on the payment screen.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { collectibleDebtFromIntakeSnapshot } from "@/lib/payment-intake-preview";
import { defaultPaymentIntakeWeekCode } from "@/lib/payment-intake-default-week";
import { resolvePaymentAutoAdjustWeek } from "@/lib/payment-intake-week-context";
import { calculatePaymentIntentDeduction } from "@/lib/payment-intent-vat";
import { planPaymentIntentAdjustments } from "@/lib/payment-method-payment-intent";
import { computePaymentOverpayment } from "@/lib/payment-overpayment";
import type { PaymentIntakeOrderRow } from "@/lib/payment-intake";
import { autoAdjustDefaultGeometry, clampAdminFreeWindowGeometry } from "@/lib/admin-free-window-geometry";

const RATE = 3.5;
const DEBT = 1515;

function order(week: string, remainingUsd: number, orderStatus = "OPEN"): PaymentIntakeOrderRow {
  return {
    id: `o-${week}`,
    orderNumber: week === "AH-155" ? "TR-155-0022" : "TR-154-0001",
    paymentCode: null,
    dateYmd: week === "AH-155" ? "2026-12-29" : "2026-12-20",
    week,
    rate: "3.5000",
    amountUsd: "1500.00",
    commissionUsd: "15.00",
    totalIls: "0",
    totalAmountUsd: String(remainingUsd),
    dbPaidUsd: "0",
    dbRemainingUsd: String(remainingUsd),
    status: "unpaid",
    orderStatus,
    lastPaymentDateYmd: null,
    sourceCountry: "TURKEY",
    isComposite: false,
    breakdown: [
      {
        method: "CASH",
        label: "מזומן",
        planned: remainingUsd,
        plannedUsd: remainingUsd,
        paid: 0,
        paidUsd: 0,
        remaining: remainingUsd,
        remainingUsd,
        currency: "USD",
      },
    ],
    actualMethods: [],
    hasMethodDeviation: false,
  };
}

describe("auto matching week sync", () => {
  it("TEST 01 default intake week AH-154 is the auto-match week when global week is AH-155", () => {
    assert.equal(defaultPaymentIntakeWeekCode("AH-155"), "AH-154");
    assert.equal(resolvePaymentAutoAdjustWeek(defaultPaymentIntakeWeekCode("AH-155")), "AH-154");
  });

  it("TEST 02 manual AH-155 stays the auto-match week", () => {
    assert.equal(resolvePaymentAutoAdjustWeek("AH-155"), "AH-155");
    assert.notEqual(resolvePaymentAutoAdjustWeek("AH-155"), defaultPaymentIntakeWeekCode("AH-155"));
  });

  it("TEST 03 week 154 and 155 keep separate order sets", () => {
    const week154 = [order("AH-154", 200)];
    const week155 = [order("AH-155", DEBT)];
    assert.equal(week154.some((row) => row.week === "AH-155"), false);
    assert.equal(week155.some((row) => row.week === "AH-154"), false);
    assert.equal(collectibleDebtFromIntakeSnapshot(week155, 0), DEBT);
    assert.equal(collectibleDebtFromIntakeSnapshot(week154, 0), 200);
  });

  it("TEST 04 customer 200 in week 155 shows 1515 collectible debt even when SSOT debt is 0", () => {
    assert.equal(collectibleDebtFromIntakeSnapshot([order("AH-155", DEBT, "OPEN")], 0), DEBT);
    assert.equal(collectibleDebtFromIntakeSnapshot([order("AH-155", DEBT, "COMPLETED")], DEBT), DEBT);
  });

  it("TEST 05 5000 ILS including VAT at 3.5 leaves 304.35 debt and no overpayment", () => {
    const deduction = calculatePaymentIntentDeduction({
      amountNative: 5000,
      currency: "ILS",
      exchangeRate: RATE,
      method: "BANK_TRANSFER",
      vatMode: "INCLUDING_VAT",
    });
    assert.equal(deduction.amountUsd, 1210.65);
    const over = computePaymentOverpayment(DEBT, deduction.amountUsd ?? 0);
    assert.equal(over.hasOverpayment, false);
    assert.equal(Math.round((DEBT - (deduction.amountUsd ?? 0)) * 100) / 100, 304.35);

    const plan = planPaymentIntentAdjustments({
      orders: [order("AH-155", DEBT)],
      intents: [{ method: "BANK_TRANSFER", currency: "ILS", amountNative: 5000, vatMode: "INCLUDING_VAT" }],
      exchangeRate: RATE,
      customerOpenDebtUsd: DEBT,
    });
    assert.equal(plan.ok, true);
    if (!plan.ok) return;
    assert.equal(plan.openDebtUsd, DEBT);
    assert.equal(plan.hasOverpayment, false);
    assert.equal(plan.closesDebtUsd, 1210.65);
  });

  it("TEST 06 and 10 wire the selected intake week into auto-match open, apply, and return", () => {
    const modal = readFileSync("src/components/admin/PaymentModalUpdated.tsx", "utf8");
    const adjust = readFileSync("src/components/admin/PaymentMethodAutoAdjustModal.tsx", "utf8");
    const actions = readFileSync("src/app/admin/payments-updated/payment-method-adjustment-actions.ts", "utf8");
    assert.equal(modal.includes("weekCode={intakeWeekCode}"), true);
    assert.equal(modal.includes("openDebtUsd={totalDebtBeforePaymentUsd}"), true);
    assert.match(modal, /setAutoAdjustOpen\(false\);\s*\}, \[intakeWeekCode\]\);/);
    assert.equal(adjust.includes("resolvePaymentAutoAdjustWeek(weekCode)"), true);
    assert.equal(adjust.includes("שבוע הקליטה השתנה"), true);
    assert.equal(adjust.includes("weekCode: activeWeek"), true);
    assert.equal(adjust.includes("fetchPaymentIntakeSnapshotClient(customerId, activeWeek, workCountry"), true);
    assert.equal(adjust.includes("collectibleDebtFromIntakeSnapshot(res.orders, res.openDebtSignedUsd)"), true);
    assert.equal(actions.includes("resolvePaymentAutoAdjustWeek(params.weekCode)"), true);
    assert.equal(actions.includes("collectibleDebtFromIntakeSnapshot"), true);
    assert.equal(actions.includes("getCustomerOpenDebtUsdNumber"), false);
  });

  it("TEST 07-09 and 11 keep the free window draggable, resizable, and mobile-fitted", () => {
    const adjust = readFileSync("src/components/admin/PaymentMethodAutoAdjustModal.tsx", "utf8");
    const frame = readFileSync("src/components/admin/AdminFreeWindowFrame.tsx", "utf8");
    assert.equal(adjust.includes("AdminFreeWindowFrame"), true);
    assert.equal(adjust.includes("allowMinimize"), true);
    assert.equal(adjust.includes("autoAdjustDefaultGeometry"), true);
    assert.equal(frame.includes("onHeaderPointerDown"), true);
    assert.equal(frame.includes("onResizePointerDown"), true);
    assert.equal(frame.includes("toggleMaximize"), true);
    const mobile = autoAdjustDefaultGeometry({ width: 390, height: 844 });
    assert.equal(mobile.maximized, true);
    const desktop = autoAdjustDefaultGeometry({ width: 1440, height: 900 });
    const moved = clampAdminFreeWindowGeometry({ ...desktop, x: desktop.x + 40, y: desktop.y + 24 }, { width: 1440, height: 900 });
    assert.equal(moved.w, desktop.w);
    assert.equal(moved.h, desktop.h);
  });
});
