import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { OS, OFFICIAL_ORDER_STATUS_IDS } from "@/lib/order-status-slugs";
import {
  orderActiveNetUsd,
  orderDisplayUsdSigned,
} from "@/lib/debt-withdrawal-order";
import { buildOrdersResultSummary } from "@/lib/orders-list-result-summary";
import { adjustStatusSummaryForStatusChange } from "@/lib/orders-status-kpi-optimistic";
import { orderStatusBelongsToKpiBucket } from "@/lib/orders-status-kpi-filter";
import type { OrdersStatusSummary } from "@/components/admin/OrdersListShell";

function order(
  status: string,
  totalUsd: number,
  extra: { isCompleted?: boolean; amountUsd?: number; commissionUsd?: number; debtWithdrawalUsd?: number | null } = {},
) {
  return {
    status,
    totalUsd,
    amountUsd: extra.amountUsd ?? totalUsd,
    commissionUsd: extra.commissionUsd ?? 0,
    debtWithdrawalUsd: extra.debtWithdrawalUsd ?? (status === OS.DEBT_WITHDRAWAL ? Math.abs(totalUsd) : null),
    isCompleted: extra.isCompleted ?? false,
  };
}

function net(rows: ReturnType<typeof order>[]): number {
  return rows.reduce((sum, row) => sum + orderActiveNetUsd(row), 0);
}

function emptySummary(): OrdersStatusSummary {
  return {
    all: { count: "3", totalUsd: "10,000.00" },
    open: { count: "3", totalUsd: "10,000.00" },
    inProgress: { count: "0", totalUsd: "0.00" },
    completed: { count: "0", totalUsd: "0.00" },
    cancelled: { count: "0", totalUsd: "0.00" },
    debtWithdrawal: { count: "0", totalUsd: "0.00" },
    operationalCompleted: { count: "0", totalUsd: "0.00" },
  };
}

describe("orders aggregation net of debt withdrawals", () => {
  it("active 10,000 minus 1,515 and 202 is 8,283", () => {
    const rows = [
      order(OS.OPEN, 10_000),
      order(OS.DEBT_WITHDRAWAL, 1_515),
      order(OS.DEBT_WITHDRAWAL, 202),
    ];
    assert.equal(net(rows), 8_283);
  });

  it("uses the commission-inclusive total already used by the summary", () => {
    const withdrawal = order(OS.DEBT_WITHDRAWAL, 1_515, {
      amountUsd: 1_500,
      commissionUsd: 15,
      debtWithdrawalUsd: 1_515,
    });
    assert.equal(orderDisplayUsdSigned(withdrawal), -1_515);
    assert.equal(orderActiveNetUsd(order(OS.COMPLETED, 10_200, { amountUsd: 10_000, commissionUsd: 200 })), 10_200);
  });

  it("sums an already-negative withdrawal once and does not flip or double-deduct", () => {
    const alreadyNegative = order(OS.DEBT_WITHDRAWAL, -1_515, { debtWithdrawalUsd: -1_515 });
    assert.equal(orderDisplayUsdSigned(alreadyNegative), -1_515);
    assert.equal(net([order(OS.OPEN, 10_000), alreadyNegative, order(OS.DEBT_WITHDRAWAL, 202)]), 8_283);
    const flippedThenDeducted = 10_000 - Math.abs(-1_515) - Math.abs(-1_515) - 202;
    assert.notEqual(net([order(OS.OPEN, 10_000), alreadyNegative, order(OS.DEBT_WITHDRAWAL, 202)]), flippedThenDeducted);
  });

  it("deducts a completed debt withdrawal", () => {
    const rows = [
      order(OS.OPEN, 10_000),
      order(OS.DEBT_WITHDRAWAL, 1_515, { isCompleted: true }),
      order(OS.DEBT_WITHDRAWAL, 202, { isCompleted: true }),
    ];
    assert.equal(net(rows), 8_283);
  });

  it("excludes cancelled orders from the active net", () => {
    const rows = [
      order(OS.OPEN, 10_000),
      order(OS.CANCELLED, 500),
      order(OS.DEBT_WITHDRAWAL, 1_515),
      order(OS.DEBT_WITHDRAWAL, 202),
    ];
    assert.equal(net(rows), 8_283);
    assert.equal(orderActiveNetUsd(order(OS.CANCELLED, 500)), 0);
  });

  it("list result summary, signed export amount, and cashflow net share the same slice", () => {
    const rows = [
      { id: "a", status: OS.OPEN, isCompleted: false, amountUsd: 10_000, commissionUsd: 0, totalUsd: 10_000, paidUsd: 0 },
      { id: "b", status: OS.DEBT_WITHDRAWAL, isCompleted: true, amountUsd: 1_515, commissionUsd: 0, totalUsd: 1_515, paidUsd: 0 },
      { id: "c", status: OS.DEBT_WITHDRAWAL, isCompleted: false, amountUsd: 202, commissionUsd: 0, totalUsd: 202, paidUsd: 0 },
    ];
    const summary = buildOrdersResultSummary(rows, []);
    assert.ok(summary);
    assert.equal(summary.total.totalUsd, 8_283);
    assert.equal(
      rows.reduce((sum, row) => sum + orderActiveNetUsd(row), 0),
      summary.total.totalUsd,
    );
    assert.equal(orderDisplayUsdSigned(rows[1]!), -1_515);
  });

  it("moving an open order to debt withdrawal deducts it from the All card", () => {
    const next = adjustStatusSummaryForStatusChange(emptySummary(), OS.OPEN, OS.DEBT_WITHDRAWAL, 1_515);
    assert.equal(next.all.count, "3");
    assert.equal(next.all.totalUsd, "6,970.00");
    assert.equal(next.debtWithdrawal.count, "1");
    assert.equal(next.open.count, "2");
  });
});

describe("orders aggregation status regression", () => {
  it("every official status still maps to its KPI and keeps cancelled out of the active net", () => {
    assert.equal(orderStatusBelongsToKpiBucket(OS.OPEN, "open"), true);
    assert.equal(orderStatusBelongsToKpiBucket(OS.WAITING_FOR_EXECUTION, "inProgress"), true);
    assert.equal(orderStatusBelongsToKpiBucket(OS.COMPLETED, "completed"), true);
    assert.equal(orderStatusBelongsToKpiBucket(OS.DEBT_WITHDRAWAL, "debtWithdrawal"), true);
    assert.equal(orderStatusBelongsToKpiBucket(OS.CANCELLED, "cancelled"), true);
    assert.deepEqual([...OFFICIAL_ORDER_STATUS_IDS], [
      OS.OPEN,
      OS.WAITING_FOR_EXECUTION,
      OS.COMPLETED,
      OS.DEBT_WITHDRAWAL,
      OS.CANCELLED,
    ]);
    assert.equal(orderActiveNetUsd(order(OS.OPEN, 100)), 100);
    assert.equal(orderActiveNetUsd(order(OS.WAITING_FOR_EXECUTION, 100)), 100);
    assert.equal(orderActiveNetUsd(order(OS.COMPLETED, 100)), 100);
    assert.equal(orderActiveNetUsd(order(OS.DEBT_WITHDRAWAL, 100)), -100);
    assert.equal(orderActiveNetUsd(order(OS.CANCELLED, 100)), 0);
  });
});
