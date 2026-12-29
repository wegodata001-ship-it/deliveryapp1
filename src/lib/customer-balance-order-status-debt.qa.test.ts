import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { OS } from "@/lib/order-status-slugs";
import {
  orderStatusCountsTowardCustomerDebt,
  paymentCountsTowardCustomerDebt,
  resolveCustomerDebtOrderStatuses,
} from "@/lib/customer-debt-order-status";
import { resolvePaymentPreviewCollectibleDebt } from "@/lib/payment-intake-preview";
import { projectCustomerNetBalanceUsd } from "@/lib/customer-account-balances-shared";

type FixtureOrder = {
  id: string;
  status: string;
  totalUsd: number;
  paidUsd: number;
};

function remaining(order: FixtureOrder): number {
  return Math.max(0, Math.round((order.totalUsd - order.paidUsd) * 100) / 100);
}

function customerDebtUsd(orders: FixtureOrder[]): number {
  return Math.round(
    orders
      .filter((order) => orderStatusCountsTowardCustomerDebt(order.status) && order.status !== OS.DEBT_WITHDRAWAL)
      .reduce((sum, order) => sum + remaining(order), 0) * 100,
  ) / 100;
}

function collectibleUsd(orders: FixtureOrder[]): number {
  return Math.round(
    orders
      .filter((order) => order.status !== OS.CANCELLED && order.status !== OS.DEBT_WITHDRAWAL)
      .reduce((sum, order) => sum + remaining(order), 0) * 100,
  ) / 100;
}

describe("customer debt by order status", () => {
  it("excludes a new/open order from customer debt", () => {
    const orders = [{ id: "o1", status: OS.OPEN, totalUsd: 1000, paidUsd: 0 }];
    assert.equal(customerDebtUsd(orders), 0);
    assert.equal(collectibleUsd(orders), 1000);
  });

  it("excludes a cancelled order from customer debt", () => {
    const orders = [{ id: "c1", status: OS.CANCELLED, totalUsd: 800, paidUsd: 0 }];
    assert.equal(customerDebtUsd(orders), 0);
    assert.equal(collectibleUsd(orders), 0);
  });

  it("includes a completed unpaid order", () => {
    const orders = [{ id: "d1", status: OS.COMPLETED, totalUsd: 500, paidUsd: 0 }];
    assert.equal(customerDebtUsd(orders), 500);
  });

  it("includes only the remaining debt of a partial payment", () => {
    const orders = [{ id: "p1", status: OS.COMPLETED, totalUsd: 500, paidUsd: 200 }];
    assert.equal(customerDebtUsd(orders), 300);
  });

  it("fully paid completed order has zero remaining debt", () => {
    const orders = [{ id: "f1", status: OS.COMPLETED, totalUsd: 500, paidUsd: 500 }];
    assert.equal(customerDebtUsd(orders), 0);
  });

  it("keeps customer credit separate from debt", () => {
    const net = projectCustomerNetBalanceUsd({ openDebtUsd: 0, availableCreditUsd: 120 });
    assert.equal(net, 120);
  });

  it("combines open, cancelled, completed, partial, paid, and credit without mixing books", () => {
    const orders: FixtureOrder[] = [
      { id: "open", status: OS.OPEN, totalUsd: 1000, paidUsd: 0 },
      { id: "cancelled", status: OS.CANCELLED, totalUsd: 400, paidUsd: 0 },
      { id: "done", status: OS.COMPLETED, totalUsd: 700, paidUsd: 0 },
      { id: "partial", status: OS.COMPLETED, totalUsd: 500, paidUsd: 150 },
      { id: "paid", status: OS.COMPLETED, totalUsd: 200, paidUsd: 200 },
    ];
    assert.equal(customerDebtUsd(orders), 1050);
    assert.equal(collectibleUsd(orders), 2050);
    assert.equal(projectCustomerNetBalanceUsd({ openDebtUsd: 1050, availableCreditUsd: 50 }), -1000);
  });

  it("week and country filters stay on the shared SSOT calculator", () => {
    const calc = readFileSync("src/lib/customer-balance-calculator.ts", "utf8");
    const balances = readFileSync("src/app/admin/balances/actions.ts", "utf8");
    assert.equal(calc.includes("resolveCustomerDebtOrderStatuses"), true);
    assert.equal(calc.includes("countryCode: wc"), true);
    assert.equal(calc.includes("sourceCountry: scope.sourceCountry"), true);
    assert.equal(balances.includes("getCustomerAccountBalancesMany(customerIds, accountsScope)"), true);
    assert.equal(balances.includes("orderStatuses: orderStatusList"), true);
  });

  it("does not count payments on open orders as closing customer debt", () => {
    assert.equal(
      paymentCountsTowardCustomerDebt({
        orderId: "open-1",
        orderStatus: OS.OPEN,
        allowedStatuses: resolveCustomerDebtOrderStatuses(null),
      }),
      false,
    );
    assert.equal(
      paymentCountsTowardCustomerDebt({
        orderId: "done-1",
        orderStatus: OS.COMPLETED,
        allowedStatuses: resolveCustomerDebtOrderStatuses(null),
      }),
      true,
    );
  });

  it("payment intake can still collect an open order while SSOT debt is zero", () => {
    assert.equal(
      resolvePaymentPreviewCollectibleDebt({
        customerOpenDebtUsd: 0,
        selectedOrdersRemainingUsd: 1000,
        ssotLoaded: true,
      }),
      1000,
    );
    assert.equal(
      resolvePaymentPreviewCollectibleDebt({
        customerOpenDebtUsd: 500,
        selectedOrdersRemainingUsd: 1500,
        nonDebtOrdersRemainingUsd: 1000,
        ssotLoaded: true,
      }),
      1500,
    );
    const modal = readFileSync("src/components/admin/PaymentModalUpdated.tsx", "utf8");
    const save = readFileSync("src/app/admin/payments-updated/actions.ts", "utf8");
    assert.equal(modal.includes("intakeCollectibleDebtUsd"), true);
    assert.equal(modal.includes('(customerOpenDebtDisplayUsd ?? 0) <= 0.02 && totals.totalUsd > 0.02'), false);
    assert.equal(save.includes("nonDebtCollectibleUsd"), true);
  });

  it("status filter OPEN does not invent customer debt", () => {
    assert.deepEqual(resolveCustomerDebtOrderStatuses([OS.OPEN]), []);
    assert.deepEqual(resolveCustomerDebtOrderStatuses([OS.CANCELLED]), []);
    assert.deepEqual(resolveCustomerDebtOrderStatuses([OS.COMPLETED]), [OS.COMPLETED]);
  });
});
