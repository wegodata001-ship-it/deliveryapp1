import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { OS } from "@/lib/order-status-slugs";
import {
  canAutoCompleteOrderStatus,
  shouldAutoCompleteFullyPaidOrder,
  shouldReopenCompletedOrderAfterDebtReturn,
} from "@/lib/order-auto-completion-policy";
import { orderEditDeniedReason } from "@/lib/order-edit-lock";
import { ORDER_OPERATION_COMPLETED_READONLY_ERROR } from "@/lib/order-completion-lock";

describe("automatic order completion after full payment", () => {
  it("TEST 01: full payment completes the order", () => {
    assert.equal(
      shouldAutoCompleteFullyPaidOrder({
        status: OS.COMPLETED,
        isCompleted: false,
        remainingUsd: 0,
        paidUsd: 4191.5,
      }),
      true,
    );
  });

  it("TEST 02: partial payment does not complete the order", () => {
    assert.equal(
      shouldAutoCompleteFullyPaidOrder({
        status: OS.COMPLETED,
        isCompleted: false,
        remainingUsd: 100,
        paidUsd: 50,
      }),
      false,
    );
  });

  it("TEST 03: a later payment that closes the debt completes the order", () => {
    assert.equal(
      shouldAutoCompleteFullyPaidOrder({
        status: OS.COMPLETED,
        isCompleted: false,
        remainingUsd: 0,
        paidUsd: 1212,
      }),
      true,
    );
  });

  it("TEST 04: unapproved overpayment never reaches completion", () => {
    const save = readFileSync("src/app/admin/payments-updated/actions.ts", "utf8");
    const saveFn = save.slice(save.indexOf("export async function savePaymentUpdatedAction"));
    const gateAt = saveFn.indexOf("paymentIntakeRequiresOverpaymentApproval");
    const txAt = saveFn.indexOf("await prisma.$transaction", gateAt);
    const completeAt = saveFn.indexOf("completeFullyPaidOrdersInTx");
    assert.equal(gateAt > 0 && txAt > gateAt, true);
    assert.equal(completeAt > txAt, true);
    assert.equal(saveFn.includes("אין לשנות סטטוס לפי Preview"), false);
  });

  it("TEST 07: cancelled orders never complete", () => {
    assert.equal(canAutoCompleteOrderStatus(OS.CANCELLED), false);
    assert.equal(
      shouldAutoCompleteFullyPaidOrder({
        status: OS.CANCELLED,
        isCompleted: false,
        remainingUsd: 0,
        paidUsd: 100,
      }),
      false,
    );
  });

  it("fully paid waiting and debt-withdrawal orders complete", () => {
    assert.equal(canAutoCompleteOrderStatus(OS.WAITING_FOR_EXECUTION), true);
    assert.equal(
      shouldAutoCompleteFullyPaidOrder({
        status: OS.WAITING_FOR_EXECUTION,
        isCompleted: false,
        remainingUsd: 0,
        paidUsd: 151.5,
      }),
      true,
    );
    assert.equal(
      shouldAutoCompleteFullyPaidOrder({
        status: OS.DEBT_WITHDRAWAL,
        isCompleted: false,
        remainingUsd: 0,
        paidUsd: 1515,
      }),
      true,
    );
  });

  it("orders list repairs fully paid incomplete orders for the active country", () => {
    const list = readFileSync("src/lib/orders-list-data.ts", "utf8");
    assert.equal(list.includes("repairFullyPaidIncompleteOrders"), true);
    assert.equal(list.includes("tryExplicitCountryScope"), true);
  });

  it("TEST 10: a completed order stays fully locked", () => {
    assert.equal(
      orderEditDeniedReason(
        { id: "admin", role: "ADMIN" },
        { status: OS.COMPLETED, isCompleted: true },
      ),
      ORDER_OPERATION_COMPLETED_READONLY_ERROR,
    );
  });

  it("keeps a completed order completed when cancellation restores debt", () => {
    assert.equal(
      shouldReopenCompletedOrderAfterDebtReturn({ isCompleted: true, remainingUsd: 40 }),
      false,
    );
    assert.equal(
      shouldReopenCompletedOrderAfterDebtReturn({ isCompleted: true, remainingUsd: 0 }),
      false,
    );
  });

  it("wires completion into save, credit, surplus, and skips preview", () => {
    const save = readFileSync("src/app/admin/payments-updated/actions.ts", "utf8");
    const preview = readFileSync("src/app/admin/payments-updated/payment-method-adjustment-actions.ts", "utf8");
    const cancel = readFileSync("src/lib/payment-cancellation.ts", "utf8");
    assert.equal(save.includes("completeFullyPaidOrdersInTx"), true);
    assert.equal(save.includes("completeFullyPaidOrdersForCustomer"), true);
    assert.equal(preview.includes("completeFullyPaidOrdersInTx"), false);
    assert.equal(cancel.includes("reopenCompletedOrdersIfDebtRemains"), false);
    assert.equal(save.includes("where: { id: affected.orderId, isCompleted: true }"), false);
    assert.equal(preview.includes("assertOrdersNotOperationCompleted"), false);
  });
});
