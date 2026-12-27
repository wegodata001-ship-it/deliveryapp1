import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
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

function usdLine(amount: number, extra?: Partial<PaymentLine>): PaymentLine {
  return {
    id: "usd-1",
    vatMode: "EXEMPT",
    usdAmount: amount,
    ilsAmount: "",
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
    assert.equal(preview.canReconcile, true);
    assert.equal(preview.canConfirm, true);
    assert.equal(preview.plan.requiresSplit, true);
    assert.equal(preview.plan.orders[0]?.after[1]?.amountUsd, 1172.22);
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

  it("allocates FIFO to the open order when the first order is already paid", () => {
    const preview = previewPaymentRateReconciliation({
      orders: [
        order("closed", "3.6000", "TR-154-0001", { totalUsd: 100, paidUsd: 100, remainingUsd: 0 }),
        order("open", "3.6000", "TR-154-0002", { totalUsd: 200, paidUsd: 0, remainingUsd: 200 }),
      ],
      includedIds: null,
      lines: [ilsLine(380)],
      intakeRate: 3.8,
      openDebtUsd: 200,
      availableCreditUsd: 0,
    });
    assert.equal(preview.intakeRate, 3.8);
    assert.equal(preview.canReconcile, true);
    assert.equal(preview.plan.orders.some((row) => row.orderId === "closed"), false);
    assert.equal(preview.plan.orders[0]?.orderNumber, "TR-154-0002");
    assert.equal(preview.plan.orders[0]?.before.rate, 3.6);
    assert.equal(preview.plan.requiresSplit, true);
    assert.equal(preview.plan.orders[0]?.after[1]?.rate, 3.8);
    assert.equal(preview.plan.orders[0]?.after[1]?.amountUsd, 100);
    assert.equal(preview.plan.orders[0]?.after[0]?.rate, 3.6);
    const splitUsd = preview.plan.actions.reduce(
      (sum, action) => sum + (action.kind === "split" ? action.splitAmountUsd : 0),
      0,
    );
    assert.equal(splitUsd, 100);
  });

  it("splits each open FIFO order and leaves paid orders unchanged", () => {
    const preview = previewPaymentRateReconciliation({
      orders: [
        order("paid", "3.6000", "TR-1", { totalUsd: 500, paidUsd: 500, remainingUsd: 0 }),
        order("o2", "3.6000", "TR-2", { totalUsd: 80, remainingUsd: 80 }),
        order("o3", "3.6000", "TR-3", { totalUsd: 80, remainingUsd: 80 }),
      ],
      includedIds: null,
      lines: [ilsLine(456)],
      intakeRate: 3.8,
      openDebtUsd: 160,
      availableCreditUsd: 0,
    });
    assert.equal(preview.usdBefore, 120);
    assert.equal(preview.plan.orders[0]?.action, "update-rate");
    assert.equal(preview.plan.orders[0]?.after[0]?.rate, 3.8);
    assert.equal(preview.plan.orders[1]?.action, "split");
    assert.equal(preview.plan.orders[1]?.after[1]?.amountUsd, 40);
    assert.equal(preview.plan.orders[1]?.after[1]?.rate, 3.8);
  });

  it("keeps confirmation as a draft and persists the split only inside the payment save transaction", () => {
    const modal = readFileSync(resolve("src/components/admin/PaymentModalUpdated.tsx"), "utf8");
    const persist = readFileSync(resolve("src/lib/payment-intake-rate-split-persist.ts"), "utf8");
    const save = readFileSync(resolve("src/app/admin/payments-updated/actions.ts"), "utf8");
    assert.match(modal, /setRateReconciliationAudit\(applied.audit\)/);
    assert.match(modal, /ההתאמה אושרה. הפיצול יישמר יחד עם התשלום/);
    assert.match(save, /await prisma\.\$transaction\(async \(tx\) => \{/);
    assert.match(save, /applyOrderRateSplitPlanInTx\(tx/);
    assert.match(save, /form.rateReconciliation.allocations/);
    assert.match(persist, /FOR UPDATE/);
    assert.match(persist, /countryCode: scope.workCountry/);
    assert.match(persist, /saveRequestId/);
    const ui = readFileSync(resolve("src/components/admin/PaymentRateReconciliationModal.tsx"), "utf8");
    assert.equal(ui.includes("<table"), false);
    assert.match(ui, /יתרה בשער המקורי/);
    assert.match(ui, /סכום מותאם בשער הקליטה/);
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
    assert.equal(preview.canConfirm, false);
    assert.equal(preview.blockReason, "שערי ההזמנות הפתוחות תואמים לשער הקליטה");
  });

  it("reconciles a USD-only payment and keeps the save audit", () => {
    const lines = [usdLine(10)];
    const preview = previewPaymentRateReconciliation({
      orders: [order("o1", "3.5000", "TR-154-0006", { totalUsd: 101, remainingUsd: 101 })],
      includedIds: ["o1"],
      lines,
      intakeRate: 3.8,
      openDebtUsd: 101,
      availableCreditUsd: 0,
    });
    assert.equal(preview.usdReceived, 10);
    assert.equal(preview.ilsReceived, 0);
    assert.equal(preview.usdBefore, 10);
    assert.equal(preview.canReconcile, true);
    assert.equal(preview.canConfirm, true);
    assert.equal(preview.ilsValueIsReceipt, false);
    assert.equal(preview.plan.requiresSplit, true);
    assert.equal(preview.plan.orders[0]?.after[1]?.amountUsd, 10);
    assert.equal(preview.plan.orders[0]?.after[1]?.rate, 3.8);
    assert.equal(preview.plan.orders[0]?.after[1]?.orderNumber, "TR-154-0006-1");
    assert.equal(preview.plan.orders[0]?.after[0]?.rate, 3.5);
    const applied = applyPaymentRateReconciliation({ preview, lines, countryCode: "TR" });
    assert.equal(applied.applied, true);
    assert.equal(applied.lines[0]?.usdAmount, 10);
    assert.equal(applied.dollarRate, "3.8000");
    const saved = paymentRateReconciliationAuditForSave({
      audit: applied.audit,
      savedRate: 3.8,
      savedPaymentUsd: 10,
    });
    assert.equal(saved?.usdReceived, 10);
    assert.equal(saved?.ilsReceived, 0);
    assert.equal(saved?.allocations?.[0]?.amountUsd, 10);
  });

  it("allocates FIFO to the oldest open order even when the list is unsorted", () => {
    const preview = previewPaymentRateReconciliation({
      orders: [
        { ...order("newer", "3.5000", "TR-154-K01006", { totalUsd: 101, remainingUsd: 101 }), dateYmd: "2026-12-20" },
        { ...order("older", "3.5000", "TR-154-0001", { totalUsd: 101, remainingUsd: 101 }), dateYmd: "2026-12-01" },
      ],
      includedIds: null,
      lines: [usdLine(10)],
      intakeRate: 3.8,
      openDebtUsd: 202,
      availableCreditUsd: 0,
    });
    assert.equal(preview.plan.orders[0]?.orderNumber, "TR-154-0001");
    assert.equal(preview.plan.orders[0]?.allocatedUsd, 10);
    assert.equal(preview.plan.orders[1]?.allocatedUsd, 0);
    assert.equal(preview.plan.orders[0]?.after[1]?.orderNumber, "TR-154-0001-1");
  });

  it("lets a manual allocation replace FIFO without changing the payment amount", () => {
    const lines = [usdLine(400)];
    const preview = previewPaymentRateReconciliation({
      orders: [
        order("o1", "3.5000", "TR-1", { totalUsd: 500, remainingUsd: 500 }),
        order("o2", "3.5000", "TR-2", { totalUsd: 500, remainingUsd: 500 }),
      ],
      includedIds: ["o1", "o2"],
      lines,
      intakeRate: 3.8,
      openDebtUsd: 1000,
      availableCreditUsd: 0,
      allocationOverrides: { o1: 100, o2: 300 },
    });
    assert.equal(preview.usdBefore, 400);
    assert.equal(preview.allocations.find((row) => row.orderId === "o1")?.amountUsd, 100);
    assert.equal(preview.allocations.find((row) => row.orderId === "o2")?.amountUsd, 300);
    assert.equal(preview.plan.orders[0]?.allocatedUsd, 100);
    assert.equal(preview.plan.orders[1]?.allocatedUsd, 300);
    assert.equal(preview.canConfirm, true);
  });

  it("shows a clear reason when reconciliation cannot be confirmed", () => {
    const preview = previewPaymentRateReconciliation({
      orders: [order("o1", "3.5000", "TR-1", { totalUsd: 100, remainingUsd: 100 })],
      includedIds: ["o1"],
      lines: [usdLine(0)],
      intakeRate: 3.8,
      openDebtUsd: 100,
      availableCreditUsd: 0,
    });
    assert.equal(preview.canConfirm, false);
    assert.equal(preview.blockReason, "יש להזין סכום תשלום לפני התאמת השער");
  });
});
