import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { projectCustomerNetBalanceUsd } from "@/lib/customer-account-balances-shared";
import {
  applyPaymentRateReconciliation,
  paymentRateReconciliationAuditForSave,
  previewPaymentRateReconciliation,
} from "@/lib/payment-intake-rate-reconciliation";
import { realizedFxFromAllocatedIls } from "@/lib/realized-fx-difference";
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

function order(id: string, rate: string, orderNumber = id) {
  return { id, orderNumber, rate };
}

describe("payment intake rate reconciliation", () => {
  it("TEST 01: 3500 ILS at 3.60 leaves 27.78 debt, then 3.50 balances to zero", () => {
    const lines = [ilsLine(3500)];
    const before = previewPaymentRateReconciliation({
      orders: [order("o1", "3.5000", "TR-1")],
      includedIds: ["o1"],
      lines,
      intakeRate: 3.6,
      openDebtUsd: 1000,
      availableCreditUsd: 0,
    });
    assert.equal(before.usdBefore, 972.22);
    assert.equal(before.netBalanceBefore, -27.78);
    assert.equal(before.proposedRate, 3.5);
    assert.equal(before.usdAfter, 1000);
    assert.equal(before.netBalanceAfter, 0);
    const applied = applyPaymentRateReconciliation({
      preview: before,
      lines,
      countryCode: "TR",
    });
    assert.equal(applied.applied, true);
    assert.equal(applied.dollarRate, "3.5000");
    assert.equal(applied.lines[0]?.ilsAmount, 3500);
    assert.equal(calculateTotals(applied.lines, 3.5).totalUsd, 1000);
  });

  it("TEST 02: a partial payment recalculates only the received shekels", () => {
    const preview = previewPaymentRateReconciliation({
      orders: [order("o1", "3.5000")],
      includedIds: ["o1"],
      lines: [ilsLine(1750)],
      intakeRate: 3.6,
      openDebtUsd: 1000,
      availableCreditUsd: 0,
    });
    assert.equal(preview.ilsReceived, 1750);
    assert.equal(preview.usdBefore, 486.11);
    assert.equal(preview.usdAfter, 500);
    assert.equal(preview.netBalanceAfter, -500);
  });

  it("TEST 03: an overpayment becomes credit after the rate is aligned", () => {
    const preview = previewPaymentRateReconciliation({
      orders: [order("o1", "3.5000")],
      includedIds: ["o1"],
      lines: [ilsLine(4000)],
      intakeRate: 3.6,
      openDebtUsd: 1000,
      availableCreditUsd: 0,
    });
    assert.equal(preview.usdAfter, 1142.86);
    assert.equal(preview.netBalanceAfter, 142.86);
    assert.equal(
      projectCustomerNetBalanceUsd({ openDebtUsd: 1000, availableCreditUsd: 0, applyUsd: 1142.86 }),
      142.86,
    );
  });

  it("TEST 04: a combined USD and ILS payment keeps the dollar amount", () => {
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
      orders: [order("o1", "3.5000")],
      includedIds: ["o1"],
      lines,
      intakeRate: 3.6,
      openDebtUsd: 1200,
      availableCreditUsd: 0,
    });
    assert.equal(preview.usdReceived, 200);
    assert.equal(preview.ilsReceived, 3500);
    assert.equal(preview.usdBefore, 1172.22);
    assert.equal(preview.usdAfter, 1200);
    const applied = applyPaymentRateReconciliation({ preview, lines, countryCode: "TR" });
    assert.equal(applied.lines[0]?.usdAmount, 200);
    assert.equal(applied.lines[0]?.ilsAmount, 3500);
  });

  it("TEST 05: different order rates stay separate and are not applied automatically", () => {
    const preview = previewPaymentRateReconciliation({
      orders: [order("o1", "3.5000", "TR-1"), order("o2", "3.7000", "TR-2")],
      includedIds: ["o1", "o2"],
      lines: [ilsLine(3500)],
      intakeRate: 3.6,
      openDebtUsd: 1000,
      availableCreditUsd: 0,
    });
    assert.equal(preview.mode, "mixed");
    assert.equal(preview.needsOrderSelection, true);
    assert.equal(preview.proposedRate, null);
    assert.equal(preview.orders[0]?.orderRate, 3.5);
    assert.equal(preview.orders[1]?.orderRate, 3.7);
    const selected = previewPaymentRateReconciliation({
      orders: [order("o1", "3.5000", "TR-1"), order("o2", "3.7000", "TR-2")],
      includedIds: ["o1", "o2"],
      lines: [ilsLine(3500)],
      intakeRate: 3.6,
      selectedOrderId: "o2",
      openDebtUsd: 1000,
      availableCreditUsd: 0,
    });
    assert.equal(selected.proposedRate, 3.7);
    assert.equal(selected.needsOrderSelection, false);
  });

  it("TEST 06: confirming the same reconciliation again does not duplicate the change", () => {
    const lines = [ilsLine(3500)];
    const firstPreview = previewPaymentRateReconciliation({
      orders: [order("o1", "3.5000")],
      includedIds: ["o1"],
      lines,
      intakeRate: 3.6,
      openDebtUsd: 1000,
      availableCreditUsd: 0,
    });
    const first = applyPaymentRateReconciliation({ preview: firstPreview, lines, countryCode: "TR" });
    const secondPreview = previewPaymentRateReconciliation({
      orders: [order("o1", "3.5000")],
      includedIds: ["o1"],
      lines: first.lines,
      intakeRate: 3.5,
      openDebtUsd: 1000,
      availableCreditUsd: 0,
    });
    assert.equal(secondPreview.canReconcile, false);
    const second = applyPaymentRateReconciliation({
      preview: secondPreview,
      lines: first.lines,
      previousAudit: first.audit,
      countryCode: "TR",
    });
    assert.equal(second.applied, false);
    assert.equal(second.audit?.originalIntakeRate, 3.6);
    assert.equal(second.audit?.adjustedIntakeRate, 3.5);
    assert.equal(second.dollarRate, "3.5000");
  });

  it("TEST 07: cancelling leaves the capture rate and amounts unchanged", () => {
    const lines = [ilsLine(3500)];
    const snapshot = JSON.stringify(lines);
    previewPaymentRateReconciliation({
      orders: [order("o1", "3.5000")],
      includedIds: ["o1"],
      lines,
      intakeRate: 3.6,
      openDebtUsd: 1000,
      availableCreditUsd: 0,
    });
    assert.equal(JSON.stringify(lines), snapshot);
    assert.equal(calculateTotals(lines, 3.6).totalUsd, 972.22);
  });

  it("TEST 08: save keeps the adjusted intake rate and the original shekel amount", () => {
    const lines = [ilsLine(3500)];
    const preview = previewPaymentRateReconciliation({
      orders: [order("o1", "3.5000")],
      includedIds: ["o1"],
      lines,
      intakeRate: 3.6,
      openDebtUsd: 1000,
      availableCreditUsd: 0,
    });
    const applied = applyPaymentRateReconciliation({ preview, lines, countryCode: "TR" });
    const saved = paymentRateReconciliationAuditForSave({
      audit: applied.audit,
      savedRate: 3.5,
      savedPaymentUsd: 1000,
    });
    assert.equal(applied.dollarRate, "3.5000");
    assert.equal(saved?.adjustedIntakeRate, 3.5);
    assert.equal(saved?.ilsReceived, 3500);
  });

  it("TEST 09: the audit keeps original rate, adjusted rate, order rate, amounts, and country", () => {
    const preview = previewPaymentRateReconciliation({
      orders: [order("o1", "3.5000", "TR-1")],
      includedIds: ["o1"],
      lines: [ilsLine(3500)],
      intakeRate: 3.6,
      openDebtUsd: 1000,
      availableCreditUsd: 0,
    });
    const applied = applyPaymentRateReconciliation({
      preview,
      lines: [ilsLine(3500)],
      countryCode: "CN",
    });
    assert.equal(applied.audit?.originalIntakeRate, 3.6);
    assert.equal(applied.audit?.adjustedIntakeRate, 3.5);
    assert.equal(applied.audit?.orderRates[0]?.orderRate, 3.5);
    assert.equal(applied.audit?.originalPaymentUsd, 972.22);
    assert.equal(applied.audit?.adjustedPaymentUsd, 1000);
    assert.equal(applied.audit?.differenceBeforeUsd, 27.78);
    assert.equal(applied.audit?.differenceAfterUsd, 0);
    assert.equal(applied.audit?.countryCode, "CN");
  });

  it("TEST 10: realized FX purchase profit uses the adjusted payment rate", () => {
    const before = realizedFxFromAllocatedIls(3500, 3.6, 3.2);
    const after = realizedFxFromAllocatedIls(3500, 3.5, 3.2);
    assert.equal(before.referenceUsd, 972.22);
    assert.equal(after.referenceUsd, 1000);
    assert.notEqual(before.differenceUsd, after.differenceUsd);
    const preview = previewPaymentRateReconciliation({
      orders: [order("o1", "3.5000")],
      includedIds: ["o1"],
      lines: [ilsLine(3500)],
      intakeRate: 3.6,
      openDebtUsd: 1000,
      availableCreditUsd: 0,
    });
    assert.equal(preview.usdAfter, after.referenceUsd);
  });

  it("does not reconcile a dollar-only payment", () => {
    const preview = previewPaymentRateReconciliation({
      orders: [order("o1", "3.5000")],
      includedIds: ["o1"],
      lines: [
        {
          id: "usd",
          vatMode: "EXEMPT",
          usdAmount: 1000,
          ilsAmount: "",
          usdPaymentMethod: "CASH",
          ilsPaymentMethod: "CASH",
        },
      ],
      intakeRate: 3.6,
      openDebtUsd: 1000,
      availableCreditUsd: 0,
    });
    assert.equal(preview.canReconcile, false);
  });
});
