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
    assert.match(modal, /void loadCustomerWorkspaceInBackground/);
    assert.equal(modal.includes("await loadCustomerWorkspaceInBackground"), false);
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
