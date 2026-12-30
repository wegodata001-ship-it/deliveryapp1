import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { ORDER_OPERATION_COMPLETED_READONLY_ERROR } from "@/lib/order-completion-lock";
import {
  ORDER_CANCELLED_EDIT_DENIED,
  ORDER_EXECUTED_EMPLOYEE_EDIT_DENIED,
  canUserEditOrder,
  orderEditDeniedReason,
} from "@/lib/order-edit-lock";
import { OS } from "@/lib/order-status-slugs";

const admin = { id: "admin-1", role: "ADMIN" as const };
const employee = { id: "emp-1", role: "EMPLOYEE" as const };

describe("order edit permission", () => {
  it("lets an admin edit an executed order that is not marked completed", () => {
    const order = { status: OS.COMPLETED, isCompleted: false };
    assert.equal(canUserEditOrder(admin, order), true);
    assert.equal(orderEditDeniedReason(admin, order), null);
  });

  it("blocks an employee from editing an executed order", () => {
    const order = {
      status: OS.COMPLETED,
      isCompleted: false,
      editUnlockedForUserId: employee.id,
      editUnlockedUntil: new Date(Date.now() + 60_000),
    };
    assert.equal(canUserEditOrder(employee, order), false);
    assert.equal(orderEditDeniedReason(employee, order), ORDER_EXECUTED_EMPLOYEE_EDIT_DENIED);
  });

  it("blocks every role from editing a completed order", () => {
    const order = { status: OS.COMPLETED, isCompleted: true };
    assert.equal(orderEditDeniedReason(admin, order), ORDER_OPERATION_COMPLETED_READONLY_ERROR);
    assert.equal(orderEditDeniedReason(employee, order), ORDER_OPERATION_COMPLETED_READONLY_ERROR);
  });

  it("keeps cancelled-order approval for employees and leaves open orders editable", () => {
    assert.equal(canUserEditOrder(employee, { status: OS.OPEN, isCompleted: false }), true);
    assert.equal(canUserEditOrder(employee, { status: OS.WAITING_FOR_EXECUTION, isCompleted: false }), true);
    assert.equal(canUserEditOrder(admin, { status: OS.OPEN, isCompleted: false }), true);
    assert.equal(
      orderEditDeniedReason(employee, { status: OS.CANCELLED, isCompleted: false }),
      ORDER_CANCELLED_EDIT_DENIED,
    );
    assert.equal(canUserEditOrder(admin, { status: OS.CANCELLED, isCompleted: false }), true);
    assert.equal(
      canUserEditOrder(employee, {
        status: OS.CANCELLED,
        isCompleted: false,
        editUnlockedForUserId: employee.id,
        editUnlockedUntil: new Date(Date.now() + 60_000),
      }),
      true,
    );
  });

  it("uses the same server permission helper on every order mutation path", () => {
    const files = [
      "src/app/admin/capture/actions.ts",
      "src/app/admin/source-tables/orders-actions.ts",
      "src/app/admin/source-tables/actions.ts",
      "src/app/admin/reconciliation/actions.ts",
    ];
    for (const file of files) {
      const src = readFileSync(file, "utf8");
      assert.match(src, /orderEditDeniedReason/);
    }
    const capture = readFileSync("src/app/admin/capture/actions.ts", "utf8");
    assert.match(capture, /freshDenied = orderEditDeniedReason\(me, fresh\)/);
    const list = readFileSync("src/components/admin/OrdersListShell.tsx", "utf8");
    const menu = readFileSync("src/components/admin/orders/OrderRowActionsMenu.tsx", "utf8");
    const panel = readFileSync("src/components/admin/OrderCreatePanel.tsx", "utf8");
    assert.match(list, /canUserEditOrder/);
    assert.match(menu, /canUserEditOrder/);
    assert.match(panel, /editGate\?\.editAllowed === false/);
    assert.match(panel, /ORDER_OPERATION_COMPLETED_READONLY_ERROR/);
  });
});
