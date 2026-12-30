import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildIntakeBreakdownPlan,
  classifyMethodIntakeGate,
} from "@/lib/cash-control-intake-breakdown";
import { evaluatePaymentBusinessRules } from "@/lib/payment-business-validation";
import type { PaymentIntakeOrderRow } from "@/lib/payment-intake";
import {
  overpaymentDebtCloseAutoAdjustIntents,
  resolveIntakeOrdersAfterAutoAdjustIntents,
} from "@/lib/payment-intake-auto-adjust-save";
import {
  PAYMENT_INTENT_ALREADY_MATCHED_ERROR,
  planPaymentIntentAdjustments,
} from "@/lib/payment-method-payment-intent";

const RATE = 3.5;

function order(
  id: string,
  remainingUsd: number,
  method: string,
  extra?: Partial<PaymentIntakeOrderRow>,
): PaymentIntakeOrderRow {
  return {
    id,
    orderNumber: id,
    dateYmd: "2026-12-22",
    paymentCode: null,
    week: "AH-154",
    amountUsd: String(remainingUsd),
    commissionUsd: "0",
    totalIls: String(remainingUsd * RATE),
    totalAmountUsd: String(remainingUsd),
    dbPaidUsd: "0",
    dbRemainingUsd: String(remainingUsd),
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
        planned: remainingUsd,
        plannedUsd: remainingUsd,
        paid: 0,
        paidUsd: 0,
        remaining: remainingUsd,
        remainingUsd,
      },
    ],
    ...extra,
  };
}

function cashEntered(amount: number) {
  return [{ bucket: "CASH" as const, label: "מזומן", enteredUsd: amount }];
}

describe("auto-adjust save validation", () => {
  it("partial 145.28 against BANK 149.55 is blocked on stale methods and allowed after updated allocation", () => {
    const before = [order("o1", 149.55, "BANK_TRANSFER")];
    const intents = [{ method: "CASH", currency: "USD" as const, amountNative: 145.28 }];
    const staleGate = classifyMethodIntakeGate({
      orders: before,
      includedOrderIds: null,
      enteredByBucket: cashEntered(145.28),
      totalPaymentUsd: 145.28,
    });
    assert.equal(staleGate.kind, "METHOD_DEVIATION");

    const after = resolveIntakeOrdersAfterAutoAdjustIntents({
      orders: before,
      intents,
      exchangeRate: RATE,
      customerOpenDebtUsd: 149.55,
    });
    const cash = after[0]?.breakdown.find((row) => row.method === "CASH");
    const bank = after[0]?.breakdown.find((row) => row.method === "BANK_TRANSFER");
    assert.equal(cash?.remainingUsd, 145.28);
    assert.equal(bank?.remainingUsd, 4.27);

    const freshGate = classifyMethodIntakeGate({
      orders: after,
      includedOrderIds: null,
      enteredByBucket: cashEntered(145.28),
      totalPaymentUsd: 145.28,
    });
    assert.equal(freshGate.kind, "ALLOW");

    const server = evaluatePaymentBusinessRules({
      plannedByMethod: buildIntakeBreakdownPlan(after, null),
      enteredByMethod: cashEntered(145.28),
      totalDebtUsd: 149.55,
      totalPaymentUsd: 145.28,
      deferShortageResolution: true,
      deferSurplusDisposition: true,
    });
    assert.equal(server.ok, true);
    assert.equal(server.settlementIntent, "PARTIAL_PAYMENT");
    assert.equal(server.shortageUsd, 4.27);
  });

  it("re-planning after a partial apply already matches and does not require a second write", () => {
    const before = [order("o1", 149.55, "BANK_TRANSFER")];
    const intents = [{ method: "CASH", currency: "USD" as const, amountNative: 145.28 }];
    const after = resolveIntakeOrdersAfterAutoAdjustIntents({
      orders: before,
      intents,
      exchangeRate: RATE,
      customerOpenDebtUsd: 149.55,
    });
    const again = planPaymentIntentAdjustments({
      orders: after,
      intents,
      exchangeRate: RATE,
      customerOpenDebtUsd: 149.55,
    });
    assert.equal(again.ok, false);
    if (again.ok) return;
    assert.equal(again.error, PAYMENT_INTENT_ALREADY_MATCHED_ERROR);
    const resolvedAgain = resolveIntakeOrdersAfterAutoAdjustIntents({
      orders: after,
      intents,
      exchangeRate: RATE,
      customerOpenDebtUsd: 149.55,
    });
    assert.equal(resolvedAgain[0]?.breakdown.find((row) => row.method === "CASH")?.remainingUsd, 145.28);
  });

  it("full payment after auto-adjust closes the planned cash remainder", () => {
    const before = [order("o1", 149.55, "BANK_TRANSFER")];
    const after = resolveIntakeOrdersAfterAutoAdjustIntents({
      orders: before,
      intents: [{ method: "CASH", currency: "USD", amountNative: 149.55 }],
      exchangeRate: RATE,
      customerOpenDebtUsd: 149.55,
    });
    const gate = classifyMethodIntakeGate({
      orders: after,
      includedOrderIds: null,
      enteredByBucket: cashEntered(149.55),
      totalPaymentUsd: 149.55,
    });
    assert.equal(gate.kind, "ALLOW");
    const server = evaluatePaymentBusinessRules({
      plannedByMethod: buildIntakeBreakdownPlan(after, null),
      enteredByMethod: cashEntered(149.55),
      totalDebtUsd: 149.55,
      totalPaymentUsd: 149.55,
      deferShortageResolution: true,
      deferSurplusDisposition: true,
    });
    assert.equal(server.ok, true);
    assert.equal(server.shortageUsd, 0);
  });

  it("overpayment after auto-adjust is treated as surplus, not a method mismatch", () => {
    const before = [order("o1", 149.55, "BANK_TRANSFER")];
    const staleGate = classifyMethodIntakeGate({
      orders: before,
      includedOrderIds: null,
      enteredByBucket: cashEntered(160),
      totalPaymentUsd: 160,
    });
    assert.equal(staleGate.kind, "METHOD_DEVIATION");
    const after = resolveIntakeOrdersAfterAutoAdjustIntents({
      orders: before,
      intents: [{ method: "CASH", currency: "USD", amountNative: 160 }],
      exchangeRate: RATE,
      customerOpenDebtUsd: 149.55,
    });
    const gate = classifyMethodIntakeGate({
      orders: after,
      includedOrderIds: null,
      enteredByBucket: cashEntered(160),
      totalPaymentUsd: 160,
    });
    assert.equal(gate.kind, "SURPLUS_AFTER_CLOSURE");
    const blocked = evaluatePaymentBusinessRules({
      plannedByMethod: buildIntakeBreakdownPlan(after, null),
      enteredByMethod: cashEntered(160),
      totalDebtUsd: 149.55,
      totalPaymentUsd: 160,
      deferShortageResolution: true,
      deferSurplusDisposition: true,
    });
    assert.equal(blocked.code, "CHOOSE_SURPLUS_DISPOSITION");
    assert.equal(blocked.ok, false);
  });

  it("combined overpayment auto-adjusts only the debt-closing split", () => {
    const before = [order("o1", 149.55, "BANK_TRANSFER")];
    const after = resolveIntakeOrdersAfterAutoAdjustIntents({
      orders: before,
      intents: [
        { method: "CASH", currency: "USD", amountNative: 100 },
        { method: "BANK_TRANSFER", currency: "USD", amountNative: 69.49 },
      ],
      exchangeRate: RATE,
      customerOpenDebtUsd: 149.55,
    });
    assert.equal(after[0]?.breakdown.find((row) => row.method === "CASH")?.remainingUsd, 100);
    assert.equal(after[0]?.breakdown.find((row) => row.method === "BANK_TRANSFER")?.remainingUsd, 49.55);
    const gate = classifyMethodIntakeGate({
      orders: after,
      includedOrderIds: null,
      enteredByBucket: [
        { bucket: "CASH" as const, label: "מזומן", enteredUsd: 100 },
        { bucket: "BANK_TRANSFER" as const, label: "העברה בנקאית", enteredUsd: 69.49 },
      ],
      totalPaymentUsd: 169.49,
    });
    assert.equal(gate.kind, "SURPLUS_AFTER_CLOSURE");
  });

  it("combined cash and bank payment matches the updated split and still blocks a real leftover mismatch", () => {
    const before = [order("o1", 149.55, "BANK_TRANSFER")];
    const entered = [
      { bucket: "CASH" as const, label: "מזומן", enteredUsd: 100 },
      { bucket: "BANK_TRANSFER" as const, label: "העברה בנקאית", enteredUsd: 45.28 },
    ];
    const after = resolveIntakeOrdersAfterAutoAdjustIntents({
      orders: before,
      intents: [
        { method: "CASH", currency: "USD", amountNative: 100 },
        { method: "BANK_TRANSFER", currency: "USD", amountNative: 45.28 },
      ],
      exchangeRate: RATE,
      customerOpenDebtUsd: 149.55,
    });
    const gate = classifyMethodIntakeGate({
      orders: after,
      includedOrderIds: null,
      enteredByBucket: entered,
      totalPaymentUsd: 145.28,
    });
    assert.equal(gate.kind, "ALLOW");

    const realMismatch = classifyMethodIntakeGate({
      orders: before,
      includedOrderIds: null,
      enteredByBucket: cashEntered(145.28),
      totalPaymentUsd: 145.28,
    });
    assert.equal(realMismatch.kind, "METHOD_DEVIATION");
  });

  it("check ILS overpayment against a bank order auto-adjusts only the debt close", () => {
    const before = [order("o1", 149.55, "BANK_TRANSFER")];
    const entered = [{ bucket: "CHECK" as const, label: "צ׳קים", enteredUsd: 169.49 }];
    const staleGate = classifyMethodIntakeGate({
      orders: before,
      includedOrderIds: null,
      enteredByBucket: entered,
      totalPaymentUsd: 169.49,
    });
    assert.equal(staleGate.kind, "METHOD_DEVIATION");
    const intents = overpaymentDebtCloseAutoAdjustIntents({
      orders: before,
      includedOrderIds: null,
      enteredByBucket: entered,
      totalPaymentUsd: 169.49,
      paymentLines: [
        {
          ilsAmount: 699.99,
          ilsPaymentMethod: "CHECK",
          paymentMethod: "CHECK",
          vatMode: "INCLUDING_VAT",
        },
      ],
      exchangeRate: RATE,
      customerOpenDebtUsd: 149.55,
    });
    assert.ok(intents && intents.length > 0);
    const after = resolveIntakeOrdersAfterAutoAdjustIntents({
      orders: before,
      intents,
      exchangeRate: RATE,
      customerOpenDebtUsd: 149.55,
    });
    assert.equal(after[0]?.breakdown.find((row) => row.method === "CHECK")?.method, "CHECK");
    assert.equal(after[0]?.breakdown.some((row) => row.method === "BANK_TRANSFER" && row.remainingUsd > 0.02), false);
    const gate = classifyMethodIntakeGate({
      orders: after,
      includedOrderIds: null,
      enteredByBucket: entered,
      totalPaymentUsd: 169.49,
    });
    assert.equal(gate.kind, "SURPLUS_AFTER_CLOSURE");
  });

  it("partial cash payment against a bank order still requires an explicit auto-adjust", () => {
    const before = [order("o1", 149.55, "BANK_TRANSFER")];
    const intents = overpaymentDebtCloseAutoAdjustIntents({
      orders: before,
      includedOrderIds: null,
      enteredByBucket: cashEntered(145.28),
      totalPaymentUsd: 145.28,
      paymentLines: [{ usdAmount: 145.28, usdPaymentMethod: "CASH", paymentMethod: "CASH" }],
      exchangeRate: RATE,
      customerOpenDebtUsd: 149.55,
    });
    assert.equal(intents, null);
  });
});
