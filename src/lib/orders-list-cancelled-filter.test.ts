import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { OS, OFFICIAL_ORDER_STATUS_IDS } from "@/lib/order-status-slugs";
import { buildOrdersListWhereFromSearchParams } from "@/app/admin/orders/orders-list-where";
import { buildOrdersExportWhereFromPreset } from "@/lib/orders-list-export-presets";
import {
  orderVisibleInOrdersListView,
  ordersListExplicitlyRequestsCancelled,
} from "@/lib/orders-list-cancelled-filter";
import {
  orderMatchesOrdersKpiFilters,
  orderStatusBelongsToKpiBucket,
} from "@/lib/orders-status-kpi-filter";
import { adjustStatusSummaryForStatusChange } from "@/lib/orders-status-kpi-optimistic";
import type { OrdersStatusSummary } from "@/components/admin/OrdersListShell";

const WEEK_SP = {
  country: "TURKEY",
  ordersWeek: "AH-155",
  ordersFrom: "2026-12-27",
  ordersTo: "2027-01-02",
};

function whereJson(sp: Record<string, string | string[] | undefined>, includeCancelled = false): string {
  return JSON.stringify(buildOrdersListWhereFromSearchParams(sp, { includeCancelled }));
}

function emptySummary(): OrdersStatusSummary {
  const bucket = { count: "10", totalUsd: "100.00" };
  return {
    all: { count: "9", totalUsd: "90.00" },
    open: bucket,
    inProgress: { count: "0", totalUsd: "0.00" },
    completed: { count: "0", totalUsd: "0.00" },
    cancelled: { count: "1", totalUsd: "10.00" },
    debtWithdrawal: { count: "0", totalUsd: "0.00" },
    operationalCompleted: { count: "0", totalUsd: "0.00" },
  };
}

describe("orders list cancelled filter", () => {
  it("All excludes cancelled from the server where", () => {
    const json = whereJson(WEEK_SP);
    assert.match(json, /"not":"CANCELLED"/);
    assert.equal(ordersListExplicitlyRequestsCancelled({ kpiKeys: [], statusValues: [] }), false);
  });

  it("explicit cancelled KPI keeps cancelled orders", () => {
    const json = whereJson({ ...WEEK_SP, ordersKpi: "cancelled" });
    assert.match(json, /"status":"CANCELLED"/);
    assert.doesNotMatch(json, /"not":"CANCELLED"/);
  });

  it("advanced status CANCELLED is an explicit cancelled filter", () => {
    const json = whereJson({ ...WEEK_SP, status: OS.CANCELLED });
    assert.match(json, /"status":"CANCELLED"/);
    assert.doesNotMatch(json, /"not":"CANCELLED"/);
  });

  it("search, advanced filters, and week still exclude cancelled on All", () => {
    const searchJson = whereJson({ ...WEEK_SP, ordersCustomer: "WKCAN-155-OPEN" });
    assert.match(searchJson, /"not":"CANCELLED"/);
    const advancedJson = whereJson({ ...WEEK_SP, ordersOrderNum: "WKCAN", amountMin: "1" });
    assert.match(advancedJson, /"not":"CANCELLED"/);
    const weekJson = whereJson({ ...WEEK_SP, ordersWeek: "AH-154" });
    assert.match(weekJson, /"not":"CANCELLED"/);
    assert.match(weekJson, /"weekCode":"AH-154"/);
  });

  it("stats where can still include cancelled for the cancelled card", () => {
    const json = whereJson(WEEK_SP, true);
    assert.doesNotMatch(json, /"not":"CANCELLED"/);
  });

  it("payment location NONE keeps both location and cancelled exclusion", () => {
    const where = buildOrdersListWhereFromSearchParams({ ...WEEK_SP, paymentLocation: "NONE" });
    const json = JSON.stringify(where);
    assert.match(json, /"paymentPointId":null/);
    assert.match(json, /"locationId":null/);
    assert.match(json, /"not":"CANCELLED"/);
  });

  it("client All view hides cancelled until cancelled is explicit", () => {
    assert.equal(orderVisibleInOrdersListView(OS.CANCELLED, false), false);
    assert.equal(orderVisibleInOrdersListView(OS.OPEN, false), true);
    assert.equal(orderVisibleInOrdersListView(OS.CANCELLED, true), true);
  });

  it("screen export follows All and cancelled KPI", () => {
    const allWhere = JSON.stringify(buildOrdersExportWhereFromPreset(WEEK_SP, "screen_filter", []));
    assert.match(allWhere, /"not":"CANCELLED"/);
    const cancelledWhere = JSON.stringify(
      buildOrdersExportWhereFromPreset({ ...WEEK_SP, ordersKpi: "cancelled" }, "screen_filter", [
        "cancelled",
      ]),
    );
    assert.match(cancelledWhere, /"status":"CANCELLED"/);
    assert.doesNotMatch(cancelledWhere, /"not":"CANCELLED"/);
  });

  it("Excel all and current week exclude cancelled; cancelled preset keeps them", () => {
    assert.deepEqual(buildOrdersExportWhereFromPreset(WEEK_SP, "all").status, { not: OS.CANCELLED });
    assert.equal(buildOrdersExportWhereFromPreset(WEEK_SP, "cancelled").status, OS.CANCELLED);
    assert.deepEqual(buildOrdersExportWhereFromPreset(WEEK_SP, "current_week").status, {
      not: OS.CANCELLED,
    });
  });

  it("cancelling an order removes it from the All card and adds it to cancelled", () => {
    const next = adjustStatusSummaryForStatusChange(emptySummary(), OS.OPEN, OS.CANCELLED, 10);
    assert.equal(next.all.count, "8");
    assert.equal(next.all.totalUsd, "80.00");
    assert.equal(next.cancelled.count, "2");
    assert.equal(next.open.count, "9");
  });
});

describe("orders list status regression", () => {
  it("every official status still matches its KPI bucket", () => {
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
  });

  it("All KPI matching still includes every non-filter path except the cancelled view rule", () => {
    for (const status of OFFICIAL_ORDER_STATUS_IDS) {
      assert.equal(orderMatchesOrdersKpiFilters({ status, isCompleted: false }, []), true);
    }
    assert.equal(orderMatchesOrdersKpiFilters({ status: OS.OPEN, isCompleted: false }, ["open"]), true);
    assert.equal(
      orderMatchesOrdersKpiFilters({ status: OS.WAITING_FOR_EXECUTION, isCompleted: false }, ["inProgress"]),
      true,
    );
    assert.equal(
      orderMatchesOrdersKpiFilters({ status: OS.COMPLETED, isCompleted: false }, ["completed"]),
      true,
    );
    assert.equal(
      orderMatchesOrdersKpiFilters({ status: OS.DEBT_WITHDRAWAL, isCompleted: false }, ["debtWithdrawal"]),
      true,
    );
    assert.equal(
      orderMatchesOrdersKpiFilters({ status: OS.CANCELLED, isCompleted: false }, ["cancelled"]),
      true,
    );
    assert.equal(
      orderMatchesOrdersKpiFilters({ status: OS.COMPLETED, isCompleted: true }, ["operationalCompleted"]),
      true,
    );
  });

  it("status-specific list filters stay on that status", () => {
    assert.match(whereJson({ ...WEEK_SP, ordersKpi: "open" }), /"status":"OPEN"/);
    assert.match(whereJson({ ...WEEK_SP, ordersKpi: "completed" }), /"status":"COMPLETED"/);
    assert.match(whereJson({ ...WEEK_SP, ordersKpi: "debtWithdrawal" }), /"status":"DEBT_WITHDRAWAL"/);
    assert.match(whereJson({ ...WEEK_SP, status: OS.WAITING_FOR_EXECUTION }), /WAITING_FOR_EXECUTION/);
  });
});
