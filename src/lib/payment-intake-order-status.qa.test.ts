import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { OS } from "@/lib/order-status-slugs";
import {
  allocatedOrderIdsFromPaymentEntries,
  shouldCompleteOpenOrderOnPaymentAllocation,
} from "@/lib/payment-intake-order-status";

describe("Payment intake automatic order status", () => {
  it("collects only orders that received a payment allocation", () => {
    assert.deepEqual(
      allocatedOrderIdsFromPaymentEntries([
        ["open-1", 40],
        ["open-1", 10],
        ["skip-zero", 0],
        ["skip-eps", 0.02],
        ["  open-2  ", 12.5],
        ["", 9],
      ]),
      ["open-1", "open-2"],
    );
  });

  it("completes only operational OPEN orders", () => {
    assert.equal(shouldCompleteOpenOrderOnPaymentAllocation(OS.OPEN), true);
    assert.equal(shouldCompleteOpenOrderOnPaymentAllocation(OS.COMPLETED), false);
    assert.equal(shouldCompleteOpenOrderOnPaymentAllocation(OS.CANCELLED), false);
    assert.equal(shouldCompleteOpenOrderOnPaymentAllocation(OS.WAITING_FOR_EXECUTION), false);
    assert.equal(shouldCompleteOpenOrderOnPaymentAllocation(OS.DEBT_WITHDRAWAL), false);
    assert.equal(shouldCompleteOpenOrderOnPaymentAllocation(null), false);
  });

  it("updates allocated OPEN orders inside the payment save transaction only", () => {
    const save = readFileSync("src/app/admin/payments-updated/actions.ts", "utf8");
    const preview = readFileSync("src/app/admin/payments-updated/payment-method-adjustment-actions.ts", "utf8");
    const helper = readFileSync("src/lib/payment-intake-order-status.ts", "utf8");
    const modal = readFileSync("src/components/admin/PaymentModalUpdated.tsx", "utf8");
    const card = readFileSync("src/components/admin/AdminWindowBodies.tsx", "utf8");

    const saveFn = save.slice(save.indexOf("export async function savePaymentUpdatedAction"));
    const txStart = saveFn.indexOf("await removeCaptureForReplacement(tx, existingCapture);");
    const txEnd = saveFn.indexOf("} catch (e) {", txStart);
    const txBody = saveFn.slice(txStart, txEnd);
    assert.equal(txBody.includes("completeAllocatedOpenOrdersInTx"), true);
    assert.equal(txBody.includes("completeFullyPaidOrdersInTx"), true);
    assert.equal(txBody.includes("allocatedOrderIdsFromPaymentEntries(allocationEntries)"), true);
    assert.ok(txBody.indexOf("completeAllocatedOpenOrdersInTx") > txBody.indexOf("allocationEntries = split.allocationEntries"));

    const creditFn = save.slice(save.indexOf("export async function applyCustomerCreditToOpenOrdersAction"));
    const creditTxStart = creditFn.indexOf("affectedOrderIds.push(ord.orderId);");
    const creditTxEnd = creditFn.indexOf("} catch (e) {", creditTxStart);
    assert.equal(creditFn.slice(creditTxStart, creditTxEnd).includes("completeAllocatedOpenOrdersInTx"), true);
    assert.equal(creditFn.slice(creditTxStart, creditTxEnd).includes("completeFullyPaidOrdersInTx"), true);

    assert.equal(preview.includes("completeAllocatedOpenOrdersInTx"), false);
    assert.equal(preview.includes("status: OS.COMPLETED"), false);
    assert.equal(helper.includes("status: OS.OPEN"), true);
    assert.equal(helper.includes("data: { status: OS.COMPLETED }"), true);
    assert.equal(helper.includes("countryCode: input.workCountry"), true);
    assert.equal(helper.includes("customerId: input.customerId"), true);
    assert.equal(helper.includes("deletedAt: null"), true);

    assert.equal(modal.includes("dispatchOrdersListRefresh()"), true);
    assert.equal(modal.includes('window.dispatchEvent(new CustomEvent("wego:balances-refresh"))'), true);
    assert.equal(card.includes("invalidateCustomerCardSnapshotClient(cid)"), true);
  });
});
