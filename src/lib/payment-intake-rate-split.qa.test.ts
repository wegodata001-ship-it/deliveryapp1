import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  nextRateSplitOrderNumber,
  planOrderRateSplits,
  type RateSplitSourceOrder,
} from "@/lib/payment-intake-rate-split";

function order(partial: Partial<RateSplitSourceOrder> & Pick<RateSplitSourceOrder, "id" | "orderNumber" | "totalUsd" | "rate">): RateSplitSourceOrder {
  const paidUsd = partial.paidUsd ?? 0;
  return {
    paidUsd,
    remainingUsd: partial.remainingUsd ?? partial.totalUsd - paidUsd,
    commissionUsd: partial.commissionUsd ?? 0,
    ...partial,
  };
}

describe("order rate split", () => {
  it("TEST 01: a full payment at a new rate updates the order rate without a split", () => {
    const plan = planOrderRateSplits({
      orders: [order({ id: "o1", orderNumber: "TR-1", totalUsd: 1000, rate: 3.6 })],
      allocatedUsdByOrderId: { o1: 1000 },
      paymentRate: 3.8,
    });
    assert.equal(plan.requiresSplit, false);
    assert.equal(plan.actions[0]?.kind, "update-rate");
    assert.equal(plan.orders[0]?.after[0]?.rate, 3.8);
    assert.equal(plan.orders[0]?.after[0]?.amountUsd, 1000);
    assert.equal(plan.orders[0]?.after[0]?.ilsValue, 3800);
    assert.equal(plan.totalUsdAfter, 1000);
  });

  it("TEST 02: a partial payment splits the allocated amount and keeps the original rate", () => {
    const plan = planOrderRateSplits({
      orders: [order({ id: "o1", orderNumber: "TR-1", totalUsd: 5000, rate: 3.6 })],
      allocatedUsdByOrderId: { o1: 2500 },
      paymentRate: 3.8,
    });
    assert.equal(plan.requiresSplit, true);
    assert.equal(plan.message, "התשלום מכסה חלק מההזמנה בשער חדש. המערכת תפצל את ההזמנה בהתאם.");
    const after = plan.orders[0]?.after ?? [];
    assert.equal(after[0]?.orderNumber, "TR-1");
    assert.equal(after[0]?.amountUsd, 2500);
    assert.equal(after[0]?.rate, 3.6);
    assert.equal(after[0]?.ilsValue, 9000);
    assert.equal(after[1]?.orderNumber, "TR-1-1");
    assert.equal(after[1]?.amountUsd, 2500);
    assert.equal(after[1]?.rate, 3.8);
    assert.equal(after[1]?.ilsValue, 9500);
    assert.equal(plan.totalUsdBefore, 5000);
    assert.equal(plan.totalUsdAfter, 5000);
    assert.equal(plan.actions[0] && plan.actions[0].kind === "split" ? plan.actions[0].differenceIls : 0, 500);
  });

  it("TEST 03: a second partial payment creates the next split and leaves paid parts unchanged", () => {
    const first = planOrderRateSplits({
      orders: [order({ id: "o1", orderNumber: "TR-1", totalUsd: 5000, rate: 3.6 })],
      allocatedUsdByOrderId: { o1: 2000 },
      paymentRate: 3.8,
    });
    const originalAfter = first.orders[0]?.after[0];
    const second = planOrderRateSplits({
      orders: [
        order({
          id: "o1",
          orderNumber: "TR-1",
          totalUsd: originalAfter?.amountUsd ?? 0,
          rate: 3.6,
        }),
        order({
          id: "o2",
          orderNumber: "TR-1-1",
          totalUsd: 2000,
          paidUsd: 2000,
          remainingUsd: 0,
          rate: 3.8,
          rootOrderId: "o1",
        }),
      ],
      allocatedUsdByOrderId: { o1: 1000 },
      paymentRate: 3.7,
      existingOrderNumbers: ["TR-1", "TR-1-1"],
    });
    assert.equal(second.orders[0]?.after[0]?.amountUsd, 2000);
    assert.equal(second.orders[0]?.after[0]?.rate, 3.6);
    assert.equal(second.orders[0]?.after[1]?.orderNumber, "TR-1-2");
    assert.equal(second.orders[0]?.after[1]?.amountUsd, 1000);
    assert.equal(second.orders[0]?.after[1]?.rate, 3.7);
    assert.equal(second.orders.some((row) => row.orderId === "o2"), false);
    assert.equal(
      (second.orders[0]?.after[0]?.amountUsd ?? 0) + 2000 + (second.orders[0]?.after[1]?.amountUsd ?? 0),
      5000,
    );
  });

  it("TEST 04: a previously paid order splits only the unpaid allocation", () => {
    const plan = planOrderRateSplits({
      orders: [order({ id: "o1", orderNumber: "TR-1", totalUsd: 5000, paidUsd: 2000, remainingUsd: 3000, rate: 3.6 })],
      allocatedUsdByOrderId: { o1: 1000 },
      paymentRate: 3.8,
    });
    assert.equal(plan.orders[0]?.after[0]?.amountUsd, 4000);
    assert.equal(plan.orders[0]?.after[0]?.rate, 3.6);
    assert.equal(plan.orders[0]?.after[1]?.amountUsd, 1000);
    assert.equal(plan.totalUsdAfter, 5000);
  });

  it("TEST 07: FIFO allocations split each covered order separately", () => {
    const plan = planOrderRateSplits({
      orders: [
        order({ id: "o1", orderNumber: "TR-1", totalUsd: 1000, rate: 3.6 }),
        order({ id: "o2", orderNumber: "TR-2", totalUsd: 2000, rate: 3.6 }),
      ],
      allocatedUsdByOrderId: { o1: 1000, o2: 500 },
      paymentRate: 3.8,
    });
    assert.equal(plan.orders[0]?.action, "update-rate");
    assert.equal(plan.orders[1]?.action, "split");
    assert.equal(plan.orders[1]?.after[1]?.orderNumber, "TR-2-1");
    assert.equal(plan.totalUsdAfter, 3000);
  });

  it("TEST 08 and TEST 11: commission stays on the original order and is not copied", () => {
    const plan = planOrderRateSplits({
      orders: [order({ id: "o1", orderNumber: "TR-1", totalUsd: 5100, commissionUsd: 100, rate: 3.6 })],
      allocatedUsdByOrderId: { o1: 2500 },
      paymentRate: 3.8,
    });
    const split = plan.actions[0];
    assert.equal(split?.kind, "split");
    if (split?.kind === "split") {
      assert.equal(split.originalCommissionUsd, 100);
      assert.equal(split.originalAmountUsd, 2500);
      assert.equal(split.splitAmountUsd, 2500);
    }
    assert.equal(plan.totalUsdAfter, 5100);
  });

  it("TEST 10: a split number continues from the commercial root and is not duplicated", () => {
    assert.equal(nextRateSplitOrderNumber("TR-154-0005-1", ["TR-154-0005", "TR-154-0005-1"]), "TR-154-0005-2");
    const plan = planOrderRateSplits({
      orders: [
        order({
          id: "child",
          orderNumber: "TR-154-0005-1",
          totalUsd: 1000,
          rate: 3.8,
          rootOrderId: "root",
        }),
      ],
      allocatedUsdByOrderId: { child: 400 },
      paymentRate: 3.7,
      existingOrderNumbers: ["TR-154-0005", "TR-154-0005-1"],
    });
    assert.equal(plan.orders[0]?.after[1]?.orderNumber, "TR-154-0005-2");
    assert.equal(plan.actions[0] && plan.actions[0].kind === "split" ? plan.actions[0].rootOrderId : "", "root");
  });

  it("numbers additional splits from the commercial root TR-154-0006", () => {
    assert.equal(nextRateSplitOrderNumber("TR-154-0006", ["TR-154-0006"]), "TR-154-0006-1");
    assert.equal(
      nextRateSplitOrderNumber("TR-154-0006-4", [
        "TR-154-0006",
        "TR-154-0006-1",
        "TR-154-0006-2",
        "TR-154-0006-3",
        "TR-154-0006-4",
      ]),
      "TR-154-0006-5",
    );
  });

  it("continues split numbering from the commercial root through -5", () => {
    assert.equal(
      nextRateSplitOrderNumber("TR-154-0005-2", [
        "TR-154-0005",
        "TR-154-0005-1",
        "TR-154-0005-2",
        "TR-154-0005-3",
        "TR-154-0005-4",
      ]),
      "TR-154-0005-5",
    );
    const plan = planOrderRateSplits({
      orders: [
        order({
          id: "child",
          orderNumber: "TR-154-0005-4",
          totalUsd: 400,
          rate: 3.7,
          rootOrderId: "root",
        }),
      ],
      allocatedUsdByOrderId: { child: 150 },
      paymentRate: 3.8,
      existingOrderNumbers: [
        "TR-154-0005",
        "TR-154-0005-1",
        "TR-154-0005-2",
        "TR-154-0005-3",
        "TR-154-0005-4",
      ],
    });
    assert.equal(plan.orders[0]?.after[1]?.orderNumber, "TR-154-0005-5");
    assert.equal(plan.orders[0]?.after[1]?.rate, 3.8);
    assert.equal(plan.orders[0]?.after[0]?.rate, 3.7);
  });

  it("does not recycle a previously used split number", () => {
    assert.equal(
      nextRateSplitOrderNumber("TR-154-0005", ["TR-154-0005", "TR-154-0005-1", "TR-154-0005-3"]),
      "TR-154-0005-4",
    );
  });

  it("TEST 15: the dollar total of related orders stays unchanged", () => {
    const plan = planOrderRateSplits({
      orders: [order({ id: "o1", orderNumber: "TR-1", totalUsd: 5000, rate: 3.6 })],
      allocatedUsdByOrderId: { o1: 2500 },
      paymentRate: 3.8,
    });
    assert.equal(plan.totalUsdBefore, plan.totalUsdAfter);
  });
});
