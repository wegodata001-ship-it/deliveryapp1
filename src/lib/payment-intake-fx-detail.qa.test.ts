import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  buildPaymentIntakeFxDetail,
  selectPaymentIntakeFxOrders,
} from "@/lib/payment-intake-fx-detail";

const orders = [
  { id: "o1", orderNumber: "A-1", dateYmd: "2026-12-01", rate: "3.6000" },
  { id: "o2", orderNumber: "A-2", dateYmd: "2026-12-08", rate: "3.7200" },
];

describe("Payment intake FX detail display", () => {
  it("lists each associated order with its original rate", () => {
    const view = buildPaymentIntakeFxDetail({
      orders,
      includedIds: ["o1", "o2"],
      intakeRate: 3.7,
      intakeDateYmd: "2026-12-23",
      amountUsd: 150,
    });
    assert.equal(view.kind, "orders");
    if (view.kind !== "orders") return;
    assert.equal(view.rows.length, 2);
    assert.equal(view.rows[0]?.orderRate, 3.6);
    assert.equal(view.rows[1]?.orderRate, 3.72);
    assert.equal(view.rows[0]?.intakeRate, 3.7);
    assert.equal(view.rows[0]?.rateDiff, 0.1);
    assert.equal(view.rows[1]?.rateDiff, -0.02);
    assert.equal(view.hasRateDifference, true);
    assert.equal(
      view.rows.some((row) => row.orderRate === 3.66),
      false,
    );
  });

  it("marks the icon idle when every associated order rate matches the intake rate", () => {
    const view = buildPaymentIntakeFxDetail({
      orders: [orders[0]!],
      includedIds: ["o1"],
      intakeRate: 3.6,
      intakeDateYmd: "2026-12-23",
      amountUsd: 80,
    });
    assert.equal(view.kind, "orders");
    if (view.kind !== "orders") return;
    assert.equal(view.hasRateDifference, false);
    assert.equal(view.rows[0]?.rateDiff, 0);
  });

  it("shows intake details when no orders are associated", () => {
    const view = buildPaymentIntakeFxDetail({
      orders: [],
      includedIds: null,
      intakeRate: 3.65,
      defaultRate: 3.65,
      intakeDateYmd: "2026-12-23",
      amountUsd: 500,
    });
    assert.equal(view.kind, "intake");
    if (view.kind !== "intake") return;
    assert.equal(view.actionType, "קליטת תשלום");
    assert.equal(view.intakeDateYmd, "2026-12-23");
    assert.equal(view.intakeRate, 3.65);
    assert.equal(view.referenceRate, 3.65);
    assert.equal(view.amountUsd, 500);
    assert.equal(view.hasRateDifference, false);
    assert.equal(view.rateDiff, 0);
  });

  it("marks a no-order capture when the intake rate differs from the saved default", () => {
    const view = buildPaymentIntakeFxDetail({
      orders: [],
      includedIds: null,
      intakeRate: 3.8,
      defaultRate: 3.6,
      intakeDateYmd: "2026-12-19",
      amountUsd: 263.16,
    });
    assert.equal(view.kind, "intake");
    if (view.kind !== "intake") return;
    assert.equal(view.hasRateDifference, true);
    assert.equal(view.referenceRate, 3.6);
    assert.equal(view.rateDiff, 0.2);
  });

  it("updates associated rows when order assignment changes", () => {
    const all = selectPaymentIntakeFxOrders({ orders, includedIds: null });
    const one = selectPaymentIntakeFxOrders({ orders, includedIds: ["o2"] });
    assert.deepEqual(
      all.map((row) => row.id),
      ["o1", "o2"],
    );
    assert.deepEqual(
      one.map((row) => row.id),
      ["o2"],
    );
    const view = buildPaymentIntakeFxDetail({
      orders,
      includedIds: ["o2"],
      intakeRate: 3.7,
      intakeDateYmd: "2026-12-23",
      amountUsd: 40,
    });
    assert.equal(view.kind, "orders");
    if (view.kind !== "orders") return;
    assert.equal(view.rows.length, 1);
    assert.equal(view.rows[0]?.orderNumber, "A-2");
    assert.equal(view.rows[0]?.orderRate, 3.72);
  });

  it("uses saved capture allocations when no orders are checked", () => {
    const selected = selectPaymentIntakeFxOrders({
      orders,
      includedIds: null,
      allocatedOrderIds: ["o1"],
    });
    assert.deepEqual(
      selected.map((row) => row.id),
      ["o1"],
    );
  });

  it("wires the payment screen to the compact FX detail and keeps method alerts", () => {
    const modal = readFileSync("src/components/admin/PaymentModalUpdated.tsx", "utf8");
    assert.equal(modal.includes("PaymentIntakeFxDetailControl"), true);
    assert.equal(modal.includes("buildPaymentIntakeFxDetail"), true);
    const detail = readFileSync("src/lib/payment-intake-fx-detail.ts", "utf8");
    assert.equal(detail.includes("fxRatesDiffer"), true);
    assert.equal(detail.includes("@/lib/payment-fx-difference"), true);
    assert.equal(modal.includes("payment-upd-fx-diff"), false);
    assert.equal(modal.includes("הפרשי שער מול שער ההזמנה"), false);
    assert.equal(modal.includes("PaymentIntakeCorrectionAlertButton"), true);
    assert.equal(modal.includes("PaymentIntakeCorrectionPopup"), true);
    assert.equal(modal.includes("<PaymentIntakeCorrectionBanner"), false);
    assert.equal(modal.includes("payment-intake-correction-banner"), false);
    assert.equal(modal.includes("התאמת שער דולר"), false);
    assert.equal(modal.includes("PaymentRateReconciliationModal"), false);
  });
});
