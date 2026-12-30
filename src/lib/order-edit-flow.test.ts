import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

describe("orders table action menu and edit flow", () => {
  it("opens view on the order page and edit on the existing order id", () => {
    const list = readFileSync("src/components/admin/OrdersListShell.tsx", "utf8");
    assert.match(list, /openOrderView/);
    assert.match(list, /\/admin\/orders\/\$\{orderId\}/);
    assert.match(list, /onView=\{\(row\) => openOrderView\(row\.id\)\}/);
    assert.match(list, /onEdit=\{\(row\) => openOrderOverlay\(row\.id, row\)\}/);
    assert.match(list, /mode: "edit", orderId/);
  });

  it("saves an edited order as an update of that same id", () => {
    const panel = readFileSync("src/components/admin/OrderCreatePanel.tsx", "utf8");
    const route = readFileSync("src/app/api/orders/capture/route.ts", "utf8");
    assert.match(panel, /mode: "update"/);
    assert.match(panel, /orderId: s\.editOrderId/);
    assert.match(panel, /keepExistingOrderRates/);
    assert.match(route, /mode === "update"/);
    assert.match(route, /חסר מזהה הזמנה לעדכון/);
    assert.match(route, /updateOrderWorkPanelActionForApi/);
  });

  it("loads saved commission, rate, and payment method without system defaults", () => {
    const panel = readFileSync("src/components/admin/OrderCreatePanel.tsx", "utf8");
    const capture = readFileSync("src/app/admin/capture/actions.ts", "utf8");
    assert.match(panel, /setLoadedFeeUsd/);
    assert.match(panel, /loadedFeeUsd/);
    assert.match(capture, /paymentMethod: order\.paymentMethod \?\? ""/);
    assert.doesNotMatch(capture, /paymentMethod: order\.paymentMethod \?\? PM\.BANK_TRANSFER/);
    assert.match(capture, /existingOrderStamp/);
    assert.match(capture, /intakeDateTime = existing\.intakeDateTime/);
  });

  it("portals the row menu and closes it after an action", () => {
    const menu = readFileSync("src/components/admin/orders/OrderRowActionsMenu.tsx", "utf8");
    assert.match(menu, /createPortal/);
    assert.match(menu, /placeOrderActionsMenu/);
    assert.match(menu, /closeMenu\(\);\s*action\(\);/);
    assert.match(menu, /isOrderOperationCompleted\(row\)/);
  });
});
