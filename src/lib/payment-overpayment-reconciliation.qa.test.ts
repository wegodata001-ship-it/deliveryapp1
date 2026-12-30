import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classifyMethodIntakeGate } from "@/lib/cash-control-intake-breakdown";
import {
  customerCreditSourceReceiptNote,
  customerCreditUsdCashPaymentFields,
} from "@/lib/customer-credit-usd-cash";
import type { PaymentIntakeOrderRow } from "@/lib/payment-intake";
import { resolveIntakeOrdersAfterAutoAdjustIntents } from "@/lib/payment-intake-auto-adjust-save";
import { planPaymentIntentAdjustments } from "@/lib/payment-method-payment-intent";
import { computePaymentOverpayment } from "@/lib/payment-overpayment";
import { convertDebtUsdToIlsIncludingVat, convertUsdToIlsNet } from "@/lib/usd-balance-ils-vat";

const RATE = 3.5;
const DEBT = 149.55;
const PAY = 169.49;
const SURPLUS = 19.94;

function order(method = "BANK_TRANSFER"): PaymentIntakeOrderRow {
  return {
    id: "o1",
    orderNumber: "TR-154-RECON149",
    dateYmd: "2026-12-22",
    paymentCode: null,
    week: "AH-154",
    amountUsd: String(DEBT),
    commissionUsd: "0",
    totalIls: String(DEBT * RATE),
    totalAmountUsd: String(DEBT),
    dbPaidUsd: "0",
    dbRemainingUsd: String(DEBT),
    status: "unpaid",
    lastPaymentDateYmd: null,
    sourceCountry: "TURKEY",
    isComposite: false,
    actualMethods: [],
    hasMethodDeviation: false,
    rate: String(RATE),
    breakdown: [
      {
        method,
        label: method,
        currency: "USD",
        planned: DEBT,
        plannedUsd: DEBT,
        paid: 0,
        paidUsd: 0,
        remaining: DEBT,
        remainingUsd: DEBT,
      },
    ],
  };
}

function plan(
  intents: Array<{
    method: string;
    currency: "USD" | "ILS";
    amountNative: number;
    vatMode?: "EXEMPT" | "BEFORE_VAT" | "INCLUDING_VAT";
  }>,
) {
  return planPaymentIntentAdjustments({
    orders: [order()],
    intents,
    exchangeRate: RATE,
    customerOpenDebtUsd: DEBT,
  });
}

describe("overpayment reconciliation — debt close vs surplus", () => {
  it("splits $149.55 debt and $169.49 payment into $149.55 close and $19.94 surplus", () => {
    const split = computePaymentOverpayment(DEBT, PAY);
    assert.equal(split.closesDebtUsd, DEBT);
    assert.equal(split.overpaymentUsd, SURPLUS);
    assert.equal(split.hasOverpayment, true);
  });

  it("auto-adjusts cash USD only for the debt-closing $149.55", () => {
    const result = plan([{ method: "CASH", currency: "USD", amountNative: PAY }]);
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.closesDebtUsd, DEBT);
    assert.equal(result.overpaymentUsd, SURPLUS);
    assert.equal(result.methodAllocation[0]?.appliedUsd, DEBT);
    assert.equal(result.methodAllocation[0]?.excessUsd, SURPLUS);
    assert.equal(result.moves[0]?.amountUsd, DEBT);
    assert.equal(result.orderChanges[0]?.afterBreakdown[0]?.paymentMethod, "CASH");
    assert.equal(result.orderChanges[0]?.afterBreakdown[0]?.amount, "149.55");
  });

  it("auto-adjusts combined cash+bank to applied amounts only", () => {
    const result = plan([
      { method: "CASH", currency: "USD", amountNative: 100 },
      { method: "BANK_TRANSFER", currency: "USD", amountNative: 69.49 },
    ]);
    assert.equal(result.ok, true);
    if (!result.ok) return;
    const cash = result.methodAllocation.find((row) => row.method === "CASH");
    const bank = result.methodAllocation.find((row) => row.method === "BANK_TRANSFER");
    assert.equal(cash?.appliedUsd, 100);
    assert.equal(cash?.excessUsd, 0);
    assert.equal(bank?.appliedUsd, 49.55);
    assert.equal(bank?.excessUsd, SURPLUS);
    assert.equal(result.moves[0]?.amountUsd, 100);
    const after = result.orderChanges[0]?.afterBreakdown ?? [];
    assert.equal(after.find((row) => row.paymentMethod === "CASH")?.amount, "100.00");
    assert.equal(after.find((row) => row.paymentMethod === "BANK_TRANSFER")?.amount, "49.55");
  });

  it("treats cash ILS overpayment as surplus after converting only the debt close", () => {
    const ils = convertUsdToIlsNet(PAY, RATE);
    const result = plan([{ method: "CASH", currency: "ILS", amountNative: ils, vatMode: "INCLUDING_VAT" }]);
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.totalPayUsd, PAY);
    assert.equal(result.hasOverpayment, true);
    assert.equal(result.closesDebtUsd, DEBT);
    assert.equal(result.overpaymentUsd, SURPLUS);
    assert.equal(result.moves[0]?.amountUsd, DEBT);
  });

  it("keeps bank ILS including-VAT overpayment on the original receipt method", () => {
    const ils = convertDebtUsdToIlsIncludingVat(PAY, RATE);
    const result = plan([{ method: "BANK_TRANSFER", currency: "ILS", amountNative: ils }]);
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.hasOverpayment, true);
    assert.equal(result.closesDebtUsd, DEBT);
    assert.equal(result.orderChanges.length, 0);
  });

  it("auto-adjusts credit and check ILS only up to the open debt", () => {
    const creditIls = convertDebtUsdToIlsIncludingVat(PAY, RATE);
    const credit = plan([
      { method: "CREDIT", currency: "ILS", amountNative: creditIls, vatMode: "INCLUDING_VAT" },
    ]);
    assert.equal(credit.ok, true);
    if (!credit.ok) return;
    assert.equal(credit.totalPayUsd, PAY);
    assert.equal(credit.overpaymentUsd, SURPLUS);
    assert.equal(credit.moves[0]?.amountUsd, DEBT);
    assert.equal(credit.orderChanges[0]?.afterBreakdown[0]?.paymentMethod, "CREDIT");

    const check = plan([
      { method: "CHECK", currency: "ILS", amountNative: creditIls, vatMode: "INCLUDING_VAT" },
    ]);
    assert.equal(check.ok, true);
    if (!check.ok) return;
    assert.equal(check.totalPayUsd, PAY);
    assert.equal(check.overpaymentUsd, SURPLUS);
    assert.equal(check.moves[0]?.amountUsd, DEBT);
    assert.equal(check.orderChanges[0]?.afterBreakdown[0]?.paymentMethod, "CHECK");
  });

  it("after debt-close adjust, combined overpayment is surplus rather than a method mismatch", () => {
    const after = resolveIntakeOrdersAfterAutoAdjustIntents({
      orders: [order()],
      intents: [
        { method: "CASH", currency: "USD", amountNative: 100 },
        { method: "BANK_TRANSFER", currency: "USD", amountNative: 69.49 },
      ],
      exchangeRate: RATE,
      customerOpenDebtUsd: DEBT,
    });
    const gate = classifyMethodIntakeGate({
      orders: after,
      includedOrderIds: null,
      enteredByBucket: [
        { bucket: "CASH", label: "מזומן", enteredUsd: 100 },
        { bucket: "BANK_TRANSFER", label: "העברה בנקאית", enteredUsd: 69.49 },
      ],
      totalPaymentUsd: PAY,
    });
    assert.equal(gate.kind, "SURPLUS_AFTER_CLOSURE");
  });

  it("stores customer credit as USD cash and keeps the original receipt source in notes", () => {
    const fields = customerCreditUsdCashPaymentFields();
    assert.equal(fields.currency, "USD");
    assert.equal(fields.paymentMethod, "CASH");
    assert.equal(fields.usdPaymentMethod, "CASH");
    assert.equal(fields.ilsPaymentMethod, null);
    const note = customerCreditSourceReceiptNote({
      originalMethod: "BANK_TRANSFER",
      originalUsdMethod: "BANK_TRANSFER",
      excessByMethod: "העברה בנקאית $19.94",
    });
    assert.match(note, /BANK_TRANSFER/);
    assert.match(note, /19\.94/);
  });
});
