import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  PAYMENT_INTAKE_AMOUNT_ERROR,
  PAYMENT_INTAKE_RATE_ERROR,
  parsePaymentIntakeDollarRate,
  paymentIntakeRateForSave,
  resolvePaymentIntakeDollarRate,
  sanitizePaymentIntakeRateInput,
  validatePaymentIntakeCapture,
} from "@/lib/payment-intake-dollar-rate";
import { calculateTotals, type PaymentLine } from "@/lib/payment-updated";
import { previewIntakeFxDifferenceIls } from "@/lib/payment-fx-difference";
import { projectCustomerNetBalanceUsd } from "@/lib/customer-account-balances-shared";

function ilsLine(amount: number): PaymentLine {
  return {
    id: "l1",
    vatMode: "EXEMPT",
    usdAmount: "",
    ilsAmount: amount,
    usdPaymentMethod: "CASH",
    ilsPaymentMethod: "CASH",
    paymentMethod: "CASH",
  };
}

describe("Payment intake dollar rate SSOT", () => {
  it("uses the displayed default rate without requiring re-entry", () => {
    assert.equal(resolvePaymentIntakeDollarRate("", 3.6), 3.6);
    assert.equal(resolvePaymentIntakeDollarRate("3.6000", 3.5), 3.6);
    const totals = calculateTotals([ilsLine(360)], resolvePaymentIntakeDollarRate("", 3.6));
    assert.equal(totals.totalUsd, 100);
  });

  it("keeps a manually selected rate and does not replace it with the default", () => {
    assert.equal(resolvePaymentIntakeDollarRate("3.7000", 3.6), 3.7);
    assert.equal(paymentIntakeRateForSave("3.7000", 3.6), "3.7000");
    const totals = calculateTotals([ilsLine(370)], resolvePaymentIntakeDollarRate("3.7", 3.6));
    assert.equal(totals.totalUsd, 100);
  });

  it("applies the same top rate to every payment line", () => {
    const lines = [ilsLine(180), { ...ilsLine(180), id: "l2" }];
    const rate = resolvePaymentIntakeDollarRate("3.6000", 3.5);
    assert.equal(calculateTotals(lines, rate).totalUsd, 100);
  });

  it("keeps four decimal places on the rate input", () => {
    assert.equal(sanitizePaymentIntakeRateInput("3.6050"), "3.6050");
    assert.equal(sanitizePaymentIntakeRateInput("3.60501"), "3.6050");
    assert.equal(parsePaymentIntakeDollarRate("3.6050"), 3.605);
  });

  it("shows a rate error only when the rate is missing or invalid", () => {
    const missing = validatePaymentIntakeCapture({
      formRate: "",
      defaultRate: 0,
      totalUsd: 100,
    });
    assert.equal(missing.ok, false);
    if (!missing.ok) {
      assert.equal(missing.field, "dollarRate");
      assert.equal(missing.error, PAYMENT_INTAKE_RATE_ERROR);
    }
    const validDisplayed = validatePaymentIntakeCapture({
      formRate: "",
      defaultRate: 3.6,
      totalUsd: 100,
    });
    assert.equal(validDisplayed.ok, true);
  });

  it("shows an amount-only error when the rate is valid and the amount is missing", () => {
    const missingAmount = validatePaymentIntakeCapture({
      formRate: "3.6000",
      defaultRate: 3.6,
      totalUsd: 0,
    });
    assert.equal(missingAmount.ok, false);
    if (!missingAmount.ok) {
      assert.equal(missingAmount.field, "amount");
      assert.equal(missingAmount.error, PAYMENT_INTAKE_AMOUNT_ERROR);
      assert.equal(missingAmount.error.includes("שער"), false);
    }
  });

  it("allows commission reset with no cash payment when the displayed rate is valid", () => {
    const reset = validatePaymentIntakeCapture({
      formRate: "3.6000",
      defaultRate: 3.6,
      totalUsd: 0,
      allowZeroPaymentForCommissionReset: true,
    });
    assert.equal(reset.ok, true);
    if (reset.ok) assert.equal(reset.resetOnly, true);
  });

  it("updates expected customer balance from the same converted total", () => {
    const paid = calculateTotals([ilsLine(360)], 3.6).totalUsd;
    assert.equal(
      projectCustomerNetBalanceUsd({ openDebtUsd: 100, availableCreditUsd: 0, applyUsd: paid }),
      0,
    );
    const cheaper = calculateTotals([ilsLine(360)], 3.6).totalUsd;
    const dearer = calculateTotals([ilsLine(360)], 4).totalUsd;
    assert.equal(cheaper, 100);
    assert.equal(dearer, 90);
    assert.equal(
      projectCustomerNetBalanceUsd({ openDebtUsd: 100, availableCreditUsd: 0, applyUsd: dearer }),
      -10,
    );
  });

  it("updates FX difference against the order rate when the payment rate changes", () => {
    const atOrderRate = previewIntakeFxDifferenceIls({
      paymentRate: 3.6,
      usdPaid: 0,
      ilsPaidUsd: 100,
      orders: [{ id: "o1", orderRate: 3.6, remainingUsd: 100 }],
    });
    const atPaymentRate = previewIntakeFxDifferenceIls({
      paymentRate: 3.7,
      usdPaid: 0,
      ilsPaidUsd: 100,
      orders: [{ id: "o1", orderRate: 3.6, remainingUsd: 100 }],
    });
    assert.equal(atOrderRate, 0);
    assert.equal(atPaymentRate, 10);
  });

  it("wires the payment screen and save API to the same rate helpers", () => {
    const modal = readFileSync("src/components/admin/PaymentModalUpdated.tsx", "utf8");
    const actions = readFileSync("src/app/admin/payments-updated/actions.ts", "utf8");
    assert.equal(modal.includes("resolvePaymentIntakeDollarRate"), true);
    assert.equal(modal.includes("sanitizePaymentIntakeRateInput"), true);
    assert.equal(modal.includes("validatePaymentIntakeCapture"), true);
    assert.equal(modal.includes("buildPaymentIntakeFxDetail"), true);
    assert.equal(modal.includes("PaymentIntakeFxDetailControl"), true);
    assert.equal(modal.includes("sanitizeMoneyInput(e.target.value)"), false);
    assert.equal(actions.includes("parsePaymentIntakeDollarRate"), true);
    assert.equal(actions.includes("validatePaymentIntakeCapture"), true);
    assert.equal(actions.includes("paymentIntakeOrderRateGate"), true);
    assert.equal(modal.includes("paymentIntakeOrderRateGate"), true);
    assert.equal(actions.includes("fin.finalDollarRate") && actions.includes("rateN = Number(fin.finalDollarRate)"), false);
  });
});
