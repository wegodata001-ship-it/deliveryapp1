import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { OS } from "@/lib/order-status-slugs";
import {
  WEEK_END_AUTO_CANCEL_REASON,
  classifyWeekEndOpenOrder,
  closedBusinessWeekCodes,
  isWeekEndAutoCancelReviewPayload,
  previousClosedBusinessWeek,
  resolveBusinessWeekCode,
} from "@/lib/week-open-order-auto-cancel-policy";
import { getAhWeekRange } from "@/lib/weeks/ah-week";

const noMoney = {
  activePaymentCount: 0,
  breakdownPaidUsd: 0,
  debtWithdrawalUsd: 0,
  adjustmentFeeCount: 0,
};

describe("week open order auto cancel policy", () => {
  it("AH-155 ends and AH-156 starts on the Jerusalem calendar", () => {
    assert.equal(getAhWeekRange("AH-155")?.to, "2027-01-02");
    assert.equal(getAhWeekRange("AH-156")?.from, "2027-01-03");
    assert.equal(resolveBusinessWeekCode(new Date("2027-01-02T21:00:00+02:00")), "AH-155");
    assert.equal(resolveBusinessWeekCode(new Date("2027-01-03T00:30:00+02:00")), "AH-156");
    assert.equal(previousClosedBusinessWeek("AH-156"), "AH-155");
    assert.equal(closedBusinessWeekCodes("AH-156").includes("AH-155"), true);
    assert.equal(closedBusinessWeekCodes("AH-156").includes("AH-156"), false);
  });

  it("cancels unpaid OPEN orders from the closed week only", () => {
    assert.equal(
      classifyWeekEndOpenOrder({
        order: { status: OS.OPEN, weekCode: "AH-155", orderDateYmd: "2026-12-29" },
        closedWeekCode: "AH-155",
        currentWeekCode: "AH-156",
        activity: noMoney,
      }),
      "cancel",
    );
    assert.equal(
      classifyWeekEndOpenOrder({
        order: { status: OS.OPEN, weekCode: "AH-156", orderDateYmd: "2027-01-03" },
        closedWeekCode: "AH-155",
        currentWeekCode: "AH-156",
        activity: noMoney,
      }),
      "skip",
    );
    assert.equal(
      classifyWeekEndOpenOrder({
        order: { status: OS.COMPLETED, weekCode: "AH-155", orderDateYmd: "2026-12-29" },
        closedWeekCode: "AH-155",
        currentWeekCode: "AH-156",
        activity: noMoney,
      }),
      "skip",
    );
  });

  it("sends OPEN orders with payments or financial movements to review", () => {
    assert.equal(
      classifyWeekEndOpenOrder({
        order: { status: OS.OPEN, weekCode: "AH-155", orderDateYmd: "2026-12-29" },
        closedWeekCode: "AH-155",
        currentWeekCode: "AH-156",
        activity: { ...noMoney, activePaymentCount: 1 },
      }),
      "review",
    );
    assert.equal(
      classifyWeekEndOpenOrder({
        order: { status: OS.OPEN, weekCode: "AH-155", orderDateYmd: "2026-12-29" },
        closedWeekCode: "AH-155",
        currentWeekCode: "AH-156",
        activity: { ...noMoney, breakdownPaidUsd: 10 },
      }),
      "review",
    );
  });

  it("does not cancel the current business week", () => {
    assert.equal(
      classifyWeekEndOpenOrder({
        order: { status: OS.OPEN, weekCode: "AH-155", orderDateYmd: "2026-12-29" },
        closedWeekCode: "AH-155",
        currentWeekCode: "AH-155",
        activity: noMoney,
      }),
      "skip",
    );
  });

  it("uses the existing cancellation reason and review payload", () => {
    assert.equal(WEEK_END_AUTO_CANCEL_REASON, "ביטול אוטומטי בסיום שבוע");
    assert.equal(
      isWeekEndAutoCancelReviewPayload({
        kind: "WEEK_END_AUTO_CANCEL_REVIEW",
        orderId: "ord-1",
        closedWeekCode: "AH-155",
        countryCode: "TR",
      }),
      true,
    );
  });

  it("server runner uses the calendar week, not the UI week selector", () => {
    const src = readFileSync("src/lib/week-open-order-auto-cancel.ts", "utf8");
    const layout = readFileSync("src/components/admin/AdminShellLayout.tsx", "utf8");
    const instrumentation = readFileSync("src/instrumentation.ts", "utf8");
    assert.equal(src.includes("searchParams"), false);
    assert.equal(src.includes("resolveBusinessWeekCode"), true);
    assert.equal(src.includes("executeOrderCancellation"), true);
    assert.equal(layout.includes("ensureWeekOpenOrderAutoCancel"), true);
    assert.equal(instrumentation.includes("ensureWeekOpenOrderAutoCancel"), true);
    assert.equal(layout.includes("ordersWeek"), false);
  });
});
