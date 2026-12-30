import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  ORDER_OPERATION_COMPLETED_READONLY_ERROR,
  canToggleOrderOperationCompleted,
  isOrderOperationCompleted,
  orderOperationCompletedLockError,
} from "@/lib/order-completion-lock";
import { OS } from "@/lib/order-status-slugs";

describe("order completion lock", () => {
  it("locks only when isCompleted is true, not when status is בוצע", () => {
    assert.equal(isOrderOperationCompleted({ isCompleted: true }), true);
    assert.equal(isOrderOperationCompleted({ isCompleted: false }), false);
    assert.equal(orderOperationCompletedLockError({ isCompleted: true }), ORDER_OPERATION_COMPLETED_READONLY_ERROR);
    assert.equal(orderOperationCompletedLockError({ isCompleted: false }), null);
  });

  it("enables the completion button for בוצע and משיכה מחוב only", () => {
    assert.equal(canToggleOrderOperationCompleted(OS.COMPLETED), true);
    assert.equal(canToggleOrderOperationCompleted(OS.DEBT_WITHDRAWAL), true);
    assert.equal(canToggleOrderOperationCompleted(OS.OPEN), false);
    assert.equal(canToggleOrderOperationCompleted(OS.CANCELLED), false);
    assert.equal(canToggleOrderOperationCompleted(OS.WAITING_FOR_EXECUTION), false);
    const action = readFileSync("src/app/admin/orders/actions.ts", "utf8");
    const list = readFileSync("src/components/admin/OrdersListShell.tsx", "utf8");
    assert.match(action, /canToggleOrderOperationCompleted\(row\.status\)/);
    assert.match(list, /canToggleOrderOperationCompleted\(o\.status\)/);
    assert.match(list, /canToggleOrderOperationCompleted\(row\.status\)/);
  });

  it("keeps the dedicated uncomplete action and enforces the lock on mutation paths", () => {
    const files = [
      "src/app/admin/capture/actions.ts",
      "src/app/admin/source-tables/orders-actions.ts",
      "src/app/admin/source-tables/actions.ts",
      "src/app/admin/reconciliation/actions.ts",
      "src/lib/order-cancellation.ts",
      "src/lib/week-open-order-auto-cancel.ts",
      "src/lib/payment-intake-order-status.ts",
      "src/app/api/orders/capture/route.ts",
      "src/app/api/orders/status/route.ts",
      "src/app/api/orders/payment-method/route.ts",
    ];
    const capture = readFileSync("src/app/admin/capture/actions.ts", "utf8");
    assert.match(capture, /orderOperationCompletedLockError/);
    assert.match(capture, /updateOrderWorkPanelActionInner/);
    const uncomplete = readFileSync("src/app/admin/orders/actions.ts", "utf8");
    assert.match(uncomplete, /updateOrderCompletedFlagAction/);
    assert.match(uncomplete, /ORDER_OPERATION_REOPENED/);
    assert.match(uncomplete, /data: \{ isCompleted \}/);
    assert.doesNotMatch(uncomplete, /orderOperationCompletedLockError/);
    const list = readFileSync("src/components/admin/OrdersListShell.tsx", "utf8");
    assert.match(list, /applyPendingOrderCompletion/);
    assert.match(list, /dispatchOrderCompletionChanged/);
    const panel = readFileSync("src/components/admin/OrderCreatePanel.tsx", "utf8");
    assert.match(panel, /WEGO_ORDER_COMPLETION_CHANGED_EVENT/);
    assert.match(panel, /isOrderOperationCompleted\(row\)/);
    for (const file of files) {
      const src = readFileSync(file, "utf8");
      if (file.startsWith("src/app/api/")) {
        assert.match(src, /ActionForApi|updateOrderListStatusActionForApi|updateOrderListPaymentMethodActionForApi/);
      } else {
        assert.match(src, /isCompleted/);
      }
    }
  });
});
