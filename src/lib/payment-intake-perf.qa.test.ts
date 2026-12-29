import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { createPaymentIntakeRequestGuard } from "@/lib/payment-intake-request-guard";

describe("Payment intake performance wiring", () => {
  it("loads one verified customer snapshot instead of separate order queries", () => {
    const modal = readFileSync("src/components/admin/PaymentModalUpdated.tsx", "utf8");
    const load = readFileSync("src/lib/payment-intake-load.ts", "utf8");
    const route = readFileSync("src/app/api/payment-intake/snapshot/route.ts", "utf8");
    assert.equal(modal.includes("fetchPaymentIntakeSnapshotClient"), true);
    assert.equal(modal.includes("fetchPaymentIntakeOrdersClient"), false);
    assert.equal(load.includes("loadPaymentIntakeCustomerSnapshot"), true);
    assert.equal(load.includes("Promise.all"), true);
    assert.equal(route.includes("loadPaymentIntakeCustomerSnapshot"), true);
  });

  it("keeps draft calculations local and ignores stale payment responses", () => {
    const modal = readFileSync("src/components/admin/PaymentModalUpdated.tsx", "utf8");
    assert.equal(modal.includes("createPaymentIntakeRequestGuard"), true);
    assert.equal(modal.includes("ticket.isCurrent()"), true);
    assert.equal(modal.includes("projectCustomerNetBalanceUsd"), true);
    assert.equal(modal.includes("buildPaymentPreview"), true);
    assert.equal(modal.includes("PaymentIntakeLineCard"), true);
    assert.equal(modal.includes("PaymentIntakeOrdersTable"), true);
    assert.match(modal, /void loadCustomerWorkspaceInBackground/);
    assert.equal(modal.includes("await loadCustomerWorkspaceInBackground"), false);
  });

  it("reuses the loaded snapshot for method adjustment and debt breakdown", () => {
    const modal = readFileSync("src/components/admin/PaymentModalUpdated.tsx", "utf8");
    const adjust = readFileSync("src/components/admin/PaymentMethodAutoAdjustModal.tsx", "utf8");
    const debt = readFileSync("src/components/admin/debt-breakdown/DebtBreakdownModal.tsx", "utf8");
    const load = readFileSync("src/lib/payment-intake-load.ts", "utf8");
    assert.equal(modal.includes("orders={orders}"), true);
    assert.equal(adjust.includes("planPaymentIntentAdjustments"), true);
    assert.equal(adjust.includes("loadPaymentMethodAdjustmentBootstrapAction"), false);
    assert.equal(debt.includes("seedOrders"), true);
    assert.equal(load.includes("persistSnapshot: false"), true);
    assert.equal(load.includes("loadIntakeCustomerRecord(cid)"), true);
    assert.equal(load.includes("loadIntakeOrdersWithBreakdown"), true);
    const save = readFileSync("src/app/admin/payments-updated/actions.ts", "utf8");
    const persist = readFileSync("src/lib/payment-intake-breakdown-persist.ts", "utf8");
    assert.equal(save.includes("persistMatchingBreakdownBalancesInTx"), true);
    assert.equal(save.includes("matchingLines"), true);
    assert.equal(save.includes("loadPaymentIntakeOrdersForSave"), true);
    assert.equal(load.includes("loadPaymentIntakeOrdersForSave"), true);
    assert.equal(modal.includes("savePaymentIntakeClient"), true);
    assert.equal(modal.includes("savePaymentUpdatedAction"), false);
    assert.equal(save.includes("matchingBalancesNeedingPersist"), true);
    assert.equal(save.includes("orderPaymentBreakdown.update"), false);
    assert.equal(persist.includes("UPDATE \"OrderPaymentBreakdown\""), true);
    const collectible = readFileSync("src/lib/orders-list-collectible-remaining.ts", "utf8");
    const revalidate = readFileSync("src/lib/revalidate-after-payment-save.ts", "utf8");
    assert.equal(collectible.includes("prisma.$queryRaw"), true);
    assert.equal(revalidate.includes("invalidateCollectibleRemainingCache"), true);
  });

  it("cancels an older request when a newer payment context starts", () => {
    const guard = createPaymentIntakeRequestGuard();
    const first = guard.next();
    const second = guard.next();
    assert.equal(first.isCurrent(), false);
    assert.equal(second.isCurrent(), true);
    assert.equal(first.signal.aborted, true);
    assert.equal(second.signal.aborted, false);
  });
});
