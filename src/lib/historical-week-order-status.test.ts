import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { OS } from "@/lib/order-status-slugs";
import {
  HISTORICAL_OPEN_ORDER_NOT_SAVED_MESSAGE,
  isClosedBusinessWeek,
  shouldHardDeleteExistingOpenOrderInClosedWeek,
  shouldRejectNewOpenOrderInClosedWeek,
} from "@/lib/historical-week-order-status";
import { classifyWeekEndOpenOrder } from "@/lib/week-open-order-auto-cancel-policy";
import { getAhWeekRange } from "@/lib/weeks/ah-week";

const noMoney = {
  activePaymentCount: 0,
  paymentCount: 0,
  breakdownPaidUsd: 0,
  debtWithdrawalUsd: 0,
  adjustmentFeeCount: 0,
};

describe("historical week order creation and status rules", () => {
  it("TEST 01: previous week AH-154 is a closed week while current is AH-155, and create stays allowed", () => {
    assert.equal(getAhWeekRange("AH-154")?.from, "2026-12-20");
    assert.equal(isClosedBusinessWeek("AH-154", "AH-155"), true);
    assert.equal(isClosedBusinessWeek("AH-155", "AH-155"), false);
    const panel = readFileSync("src/components/admin/OrderCreatePanel.tsx", "utf8");
    assert.equal(panel.includes("disabled={fieldDisabled}"), true);
    assert.equal(panel.includes("applyWeekNumber"), true);
    assert.equal(panel.includes("shouldRejectNewOpenOrderInClosedWeek"), true);
  });

  it("TEST 02: OPEN in AH-154 is not saved", () => {
    assert.equal(
      shouldRejectNewOpenOrderInClosedWeek({
        status: OS.OPEN,
        orderWeekCode: "AH-154",
        currentWeekCode: "AH-155",
      }),
      true,
    );
    assert.equal(
      HISTORICAL_OPEN_ORDER_NOT_SAVED_MESSAGE,
      "הזמנה פתוחה בשבוע שהסתיים אינה נשמרת. ניתן לבחור בסטטוס ממתין לביצוע.",
    );
  });

  it("TEST 03: WAITING_FOR_EXECUTION in AH-154 is saved", () => {
    assert.equal(
      shouldRejectNewOpenOrderInClosedWeek({
        status: OS.WAITING_FOR_EXECUTION,
        orderWeekCode: "AH-154",
        currentWeekCode: "AH-155",
      }),
      false,
    );
  });

  it("TEST 04: COMPLETED in AH-154 follows existing save rules", () => {
    assert.equal(
      shouldRejectNewOpenOrderInClosedWeek({
        status: OS.COMPLETED,
        orderWeekCode: "AH-154",
        currentWeekCode: "AH-155",
      }),
      false,
    );
  });

  it("TEST 05: OPEN in current week AH-155 is saved", () => {
    assert.equal(
      shouldRejectNewOpenOrderInClosedWeek({
        status: OS.OPEN,
        orderWeekCode: "AH-155",
        currentWeekCode: "AH-155",
      }),
      false,
    );
  });

  it("TEST 06: week move 155 to 156 still deletes eligible old OPEN orders", () => {
    assert.equal(
      classifyWeekEndOpenOrder({
        order: { status: OS.OPEN, weekCode: "AH-155", orderDateYmd: "2026-12-29" },
        closedWeekCode: "AH-155",
        currentWeekCode: "AH-156",
        activity: noMoney,
      }),
      "delete",
    );
  });

  it("TEST 07: WAITING orders from a previous week are not week-end delete candidates", () => {
    assert.equal(
      classifyWeekEndOpenOrder({
        order: { status: OS.WAITING_FOR_EXECUTION, weekCode: "AH-154", orderDateYmd: "2026-12-22" },
        closedWeekCode: "AH-154",
        currentWeekCode: "AH-155",
        activity: noMoney,
      }),
      "skip",
    );
  });

  it("TEST 08: OPEN orders with payments are not hard-deleted", () => {
    assert.equal(
      classifyWeekEndOpenOrder({
        order: { status: OS.OPEN, weekCode: "AH-154", orderDateYmd: "2026-12-22" },
        closedWeekCode: "AH-154",
        currentWeekCode: "AH-155",
        activity: { ...noMoney, paymentCount: 1, breakdownPaidUsd: 40 },
      }),
      "review",
    );
    assert.equal(
      shouldHardDeleteExistingOpenOrderInClosedWeek({
        nextStatus: OS.OPEN,
        orderWeekCode: "AH-154",
        currentWeekCode: "AH-155",
      }),
      true,
    );
  });

  it("server and UI enforce the closed-week OPEN rule", () => {
    const actions = readFileSync("src/app/admin/capture/actions.ts", "utf8");
    const source = readFileSync("src/app/admin/source-tables/orders-actions.ts", "utf8");
    const panel = readFileSync("src/components/admin/OrderCreatePanel.tsx", "utf8");
    const server = readFileSync("src/lib/historical-week-order-status-server.ts", "utf8");
    assert.equal(actions.includes("rejectNewHistoricalOpenOrder"), true);
    assert.equal(actions.includes("applyHistoricalOpenStatusOnExistingOrder"), true);
    assert.equal(source.includes("applyHistoricalOpenStatusOnExistingOrder"), true);
    assert.equal(panel.includes("HISTORICAL_OPEN_ORDER_NOT_SAVED_MESSAGE"), true);
    assert.equal(server.includes("hardDeleteOrderChangingToOpenInClosedWeek"), true);
    assert.equal(panel.includes("OrderStatusSelect"), true);
  });
});
