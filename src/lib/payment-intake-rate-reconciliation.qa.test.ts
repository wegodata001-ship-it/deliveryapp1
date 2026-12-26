import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyPaymentRateReconciliation,
  paymentRateReconciliationAuditForSave,
  previewPaymentRateReconciliation,
} from "@/lib/payment-intake-rate-reconciliation";
import { calculateTotals, type PaymentLine } from "@/lib/payment-updated";

function ilsLine(amount: number, extra?: Partial<PaymentLine>): PaymentLine {
  return {
    id: "ils-1",
    vatMode: "EXEMPT",
    usdAmount: "",
    ilsAmount: amount,
    usdPaymentMethod: "CASH",
    ilsPaymentMethod: "CASH",
    paymentMethod: "CASH",
    ...extra,
  };
}

function order(
  id: string,
  rate: string,
  orderNumber = id,
  extra?: { totalUsd?: number; paidUsd?: number; remainingUsd?: number; commissionUsd?: number },
) {
  return { id, orderNumber, rate, ...extra };
}

describe("payment intake rate reconciliation", () => {
  it("keeps the payment rate and splits a partial shekel payment", () => {
    const lines = [ilsLine(3500)];
    const preview = previewPaymentRateReconciliation({
      orders: [order("o1", "3.5000", "TR-1", { totalUsd: 1000, remainingUsd: 1000 })],
      includedIds: ["o1"],
      lines,
      intakeRate: 3.6,
      openDebtUsd: 1000,
      availableCreditUsd: 0,
    });
    assert.equal(preview.usdBefore, 972.22);
    assert.equal(preview.proposedRate, 3.6);
    assert.equal(preview.usdAfter, 972.22);
    assert.equal(preview.plan.requiresSplit, true);
    assert.equal(preview.plan.orders[0]?.after[1]?.amountUsd, 972.22);
    assert.equal(preview.plan.orders[0]?.after[1]?.rate, 3.6);
    assert.equal(preview.plan.totalUsdAfter, 1000);
    const applied = applyPaymentRateReconciliation({ preview, lines, countryCode: "TR" });
    assert.equal(applied.applied, true);
    assert.equal(applied.dollarRate, "3.6000");
    assert.equal(applied.lines[0]?.ilsAmount, 3500);
    assert.equal(calculateTotals(applied.lines, 3.6).totalUsd, 972.22);
  });

  it("TEST 01: a full payment updates the order rate and does not split", () => {
    const preview = previewPaymentRateReconciliation({
      orders: [order("o1", "3.6000", "TR-1", { totalUsd: 1000, remainingUsd: 1000 })],
      includedIds: ["o1"],
      lines: [ilsLine(3800)],
      intakeRate: 3.8,
      openDebtUsd: 1000,
      availableCreditUsd: 0,
    });
    assert.equal(preview.usdBefore, 1000);
    assert.equal(preview.plan.requiresSplit, false);
    assert.equal(preview.plan.actions[0]?.kind, "update-rate");
    assert.equal(preview.plan.orders[0]?.after[0]?.rate, 3.8);
    assert.equal(preview.plan.orders[0]?.after[0]?.ilsValue, 3800);
  });

  it("TEST 02: 2500 dollars at 3.80 split a 5000 order", () => {
    const preview = previewPaymentRateReconciliation({
      orders: [order("o1", "3.6000", "TR-1", { totalUsd: 5000, remainingUsd: 5000 })],
      includedIds: ["o1"],
      lines: [ilsLine(9500)],
      intakeRate: 3.8,
      openDebtUsd: 5000,
      availableCreditUsd: 0,
    });
    assert.equal(preview.usdBefore, 2500);
    assert.equal(preview.plan.orders[0]?.after[0]?.amountUsd, 2500);
    assert.equal(preview.plan.orders[0]?.after[0]?.rate, 3.6);
    assert.equal(preview.plan.orders[0]?.after[1]?.orderNumber, "TR-1-1");
    assert.equal(preview.plan.orders[0]?.after[1]?.amountUsd, 2500);
    assert.equal(preview.plan.totalUsdAfter, 5000);
  });

  it("TEST 04: a combined USD and ILS payment keeps both received amounts", () => {
    const lines: PaymentLine[] = [
      {
        id: "mix",
        vatMode: "EXEMPT",
        usdAmount: 200,
        ilsAmount: 3500,
        usdPaymentMethod: "CASH",
        ilsPaymentMethod: "CASH",
      },
    ];
    const preview = previewPaymentRateReconciliation({
      orders: [order("o1", "3.5000", "TR-1", { totalUsd: 1200, remainingUsd: 1200 })],
      includedIds: ["o1"],
      lines,
      intakeRate: 3.6,
      openDebtUsd: 1200,
      availableCreditUsd: 0,
    });
    assert.equal(preview.usdReceived, 200);
    assert.equal(preview.ilsReceived, 3500);
    assert.equal(preview.usdBefore, 1172.22);
    const applied = applyPaymentRateReconciliation({ preview, lines, countryCode: "TR" });
    assert.equal(applied.dollarRate, "3.6000");
    assert.equal(applied.lines[0]?.usdAmount, 200);
    assert.equal(applied.lines[0]?.ilsAmount, 3500);
  });

  it("TEST 07: FIFO plans each differing order without changing the payment rate", () => {
    const preview = previewPaymentRateReconciliation({
      orders: [
        order("o1", "3.5000", "TR-1", { totalUsd: 500, remainingUsd: 500 }),
        order("o2", "3.7000", "TR-2", { totalUsd: 500, remainingUsd: 500 }),
      ],
      includedIds: ["o1", "o2"],
      lines: [ilsLine(3600)],
      intakeRate: 3.6,
      openDebtUsd: 1000,
      availableCreditUsd: 0,
    });
    assert.equal(preview.proposedRate, 3.6);
    assert.equal(preview.needsOrderSelection, false);
    assert.equal(preview.plan.orders[0]?.action, "update-rate");
    assert.equal(preview.plan.orders[1]?.action, "update-rate");
  });

  it("TEST 12: cancelling leaves the capture rate and amounts unchanged", () => {
    const lines = [ilsLine(3500)];
    const snapshot = JSON.stringify(lines);
    previewPaymentRateReconciliation({
      orders: [order("o1", "3.5000", "TR-1", { totalUsd: 1000, remainingUsd: 1000 })],
      includedIds: ["o1"],
      lines,
      intakeRate: 3.6,
      openDebtUsd: 1000,
      availableCreditUsd: 0,
    });
    assert.equal(JSON.stringify(lines), snapshot);
    assert.equal(calculateTotals(lines, 3.6).totalUsd, 972.22);
  });

  it("TEST 14: confirming the same reconciliation again keeps the payment rate", () => {
    const lines = [ilsLine(3800)];
    const firstPreview = previewPaymentRateReconciliation({
      orders: [order("o1", "3.6000", "TR-1", { totalUsd: 1000, remainingUsd: 1000 })],
      includedIds: ["o1"],
      lines,
      intakeRate: 3.8,
      openDebtUsd: 1000,
      availableCreditUsd: 0,
    });
    const first = applyPaymentRateReconciliation({ preview: firstPreview, lines, countryCode: "TR" });
    const saved = paymentRateReconciliationAuditForSave({
      audit: first.audit,
      savedRate: 3.8,
      savedPaymentUsd: 1000,
    });
    assert.equal(first.dollarRate, "3.8000");
    assert.equal(saved?.adjustedIntakeRate, 3.8);
    assert.equal(saved?.ilsReceived, 3800);
    assert.equal(saved?.countryCode, "TR");
  });

  it("does not reconcile when every order rate already matches the payment rate", () => {
    const preview = previewPaymentRateReconciliation({
      orders: [order("o1", "3.6000", "TR-1", { totalUsd: 1000, remainingUsd: 1000 })],
      includedIds: ["o1"],
      lines: [ilsLine(3600)],
      intakeRate: 3.6,
      openDebtUsd: 1000,
      availableCreditUsd: 0,
    });
    assert.equal(preview.canReconcile, false);
  });
});
