/**
 * תשלום בשקלים דורש התאמת שער מול ההזמנה. תשלום בדולרים אינו נחסם בגלל שער שונה.
 * עדכון שער ההזמנה נשאר במסך ההזמנה בלבד.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  computeIntakeSaveDeviations,
  intakeSaveHasDeviations,
} from "@/lib/cash-control-intake-breakdown";
import type { PaymentIntakeOrderRow } from "@/lib/payment-intake";
import { PAYMENT_BUCKET_LABELS } from "@/lib/payment-breakdown-shared";
import { paymentIntakeOrderRateGate } from "@/lib/payment-intake-order-rate-match";

function orderAtRate(rate: string): PaymentIntakeOrderRow {
  return {
    id: "ord-rate-350",
    orderNumber: "TR-350",
    paymentCode: null,
    dateYmd: "2026-12-01",
    week: "AH-154",
    rate,
    amountUsd: "100.00",
    commissionUsd: "0.00",
    totalIls: "350.00",
    totalAmountUsd: "100.00",
    dbPaidUsd: "0.00",
    dbRemainingUsd: "100.00",
    status: "unpaid",
    lastPaymentDateYmd: null,
    sourceCountry: null,
    isComposite: true,
    breakdown: [
      {
        method: "CASH",
        label: "מזומן",
        plannedUsd: 100,
        paidUsd: 0,
        remainingUsd: 100,
      },
    ],
    actualMethods: [],
    hasMethodDeviation: false,
  };
}

describe("order-payment rate match", () => {
  it("blocks save when order rate is 3.50 and intake rate is 3.90", () => {
    const deviations = computeIntakeSaveDeviations({
      orders: [orderAtRate("3.50")],
      includedOrderIds: null,
      enteredByBucket: [{ bucket: "CASH", label: PAYMENT_BUCKET_LABELS.CASH, enteredUsd: 100 }],
      formRateN: 3.9,
      totalPaymentUsd: 100,
    });
    assert.equal(intakeSaveHasDeviations(deviations), false);
    assert.equal(
      deviations.some((row) => row.id.startsWith("rate:") || row.typeLabel === "שער דולר"),
      false,
    );

    const gate = paymentIntakeOrderRateGate({
      paymentRate: 3.9,
      orders: [orderAtRate("3.50")],
      allocatedOrderIds: ["ord-rate-350"],
      hasIlsPayment: true,
    });
    assert.equal(gate.ok, false);
    if (gate.ok) return;
    assert.match(gate.error, /לא ניתן לבצע קליטת תשלום/);
    assert.match(gate.error, /שער ההזמנה 3.5000/);
    assert.match(gate.error, /שער התשלום 3.9000/);
    assert.match(gate.error, /מעבר להזמנה TR-350/);
  });

  it("allows save when the intake rate matches the order rate", () => {
    const gate = paymentIntakeOrderRateGate({
      paymentRate: 3.5,
      orders: [orderAtRate("3.50")],
      allocatedOrderIds: ["ord-rate-350"],
      hasIlsPayment: true,
    });
    assert.equal(gate.ok, true);
  });

  it("keeps dedicated rate-split files deleted and does not update the order rate on save", () => {
    const root = process.cwd();
    assert.equal(existsSync(join(root, "src/lib/payment-intake-rate-reconciliation.ts")), false);
    assert.equal(existsSync(join(root, "src/lib/payment-intake-rate-split.ts")), false);
    assert.equal(existsSync(join(root, "src/lib/payment-intake-rate-split-persist.ts")), false);
    assert.equal(existsSync(join(root, "src/components/admin/PaymentRateReconciliationModal.tsx")), false);

    const modal = readFileSync(join(root, "src/components/admin/PaymentModalUpdated.tsx"), "utf8");
    const save = readFileSync(join(root, "src/app/admin/payments-updated/actions.ts"), "utf8");
    assert.equal(modal.includes("התאמת שער דולר"), false);
    assert.equal(modal.includes("PaymentRateReconciliationModal"), false);
    assert.equal(modal.includes("paymentIntakeOrderRateGate"), true);
    assert.equal(modal.includes("PaymentIntakeOrderRateMismatchNotice"), true);
    assert.equal(save.includes("applyOrderRateSplitPlanInTx"), false);
    assert.equal(save.includes("form.rateReconciliation"), false);
    assert.equal(save.includes("paymentIntakeOrderRateGate"), true);
    assert.equal(save.includes("data: { usdRateUsed"), false);
    assert.equal(save.includes("usdRateUsed: rateN"), false);
  });

  it("keeps shared FX display, FX difference, and historical split columns", () => {
    const root = process.cwd();
    const fxDetail = readFileSync(join(root, "src/lib/payment-intake-fx-detail.ts"), "utf8");
    const fxDiff = readFileSync(join(root, "src/lib/payment-fx-difference.ts"), "utf8");
    const schema = readFileSync(join(root, "prisma/schema.prisma"), "utf8");
    const cashControl = readFileSync(join(root, "src/lib/cash-control-deviations.ts"), "utf8");
    assert.match(fxDetail, /fxRatesDiffer/);
    assert.match(fxDiff, /export function fxRatesDiffer/);
    assert.match(schema, /rateSplitRootOrderId/);
    assert.match(schema, /rateSplitSequence/);
    assert.match(cashControl, /deviationType: "rate"/);
  });
});
