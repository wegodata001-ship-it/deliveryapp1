import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  fxDifferenceIls,
  fxDifferenceUsd,
  projectFxDifferenceMovements,
  sumFxDifferenceIls,
  type FxDifferencePaymentRow,
} from "@/lib/payment-fx-difference";
import { sumActiveCommissionMovementUsd, type CommissionMovementRow } from "@/lib/customer-commission-movements";

function payment(partial: Partial<FxDifferencePaymentRow> & Pick<FxDifferencePaymentRow, "id">): FxDifferencePaymentRow {
  return {
    paymentCode: "TR-P-000001",
    paymentNumber: 1,
    customerId: "cust-1",
    customerCode: "101",
    orderId: "ord-1",
    weekCode: "AH-154",
    paymentDate: new Date("2026-12-19T00:00:00"),
    intakeDate: new Date("2026-12-19T00:00:00"),
    createdAt: new Date("2026-12-21T10:00:00"),
    amountUsd: 1000,
    amountIls: 3700,
    exchangeRate: 3.7,
    snapshotFinalDollarRate: 3.7,
    status: "ACTIVE",
    businessType: "STANDARD",
    methodAllocations: [{ method: "CASH", currency: "ILS", sourceAmount: 3700, amountUsd: 1000 }],
    order: {
      id: "ord-1",
      orderNumber: "TR-1",
      customerCode: "101",
      usdRateUsed: 3.6,
      snapshotFinalDollarRate: 3.6,
      exchangeRate: 3.6,
    },
    ...partial,
  };
}

describe("exchange rate difference formula", () => {
  it("matches the documented example: $1000 at 3.60 paid at 3.70 = +100 ILS", () => {
    assert.equal(fxDifferenceIls(1000, 3.7, 3.6), 100);
    assert.equal(fxDifferenceUsd(100, 3.7), 27.03);
  });

  it("records a negative difference when the payment rate is lower", () => {
    assert.equal(fxDifferenceIls(1000, 3.5, 3.6), -100);
  });
});

describe("exchange rate difference movements", () => {
  it("uses only the paid portion of a partial shekel payment", () => {
    const rows = projectFxDifferenceMovements([
      payment({
        id: "p1",
        amountUsd: 400,
        amountIls: 1480,
        methodAllocations: [{ method: "CASH", currency: "ILS", sourceAmount: 1480, amountUsd: 400 }],
      }),
    ]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.paidIlsUsd, 400);
    assert.equal(rows[0]?.differenceIls, 40);
  });

  it("calculates each order separately by that order rate", () => {
    const rows = projectFxDifferenceMovements([
      payment({
        id: "p1",
        paymentCode: "TR-P-000010",
        paymentNumber: 10,
        orderId: "ord-a",
        amountUsd: 600,
        amountIls: 3700,
        methodAllocations: [{ method: "CASH", currency: "ILS", sourceAmount: 3700, amountUsd: 1000 }],
        order: {
          id: "ord-a",
          orderNumber: "TR-A",
          customerCode: "101",
          usdRateUsed: 3.6,
          snapshotFinalDollarRate: 3.6,
          exchangeRate: 3.6,
        },
      }),
      payment({
        id: "p2",
        paymentCode: null,
        paymentNumber: 10,
        orderId: "ord-b",
        amountUsd: 400,
        amountIls: null,
        methodAllocations: [],
        createdAt: new Date("2026-12-21T10:00:01"),
        order: {
          id: "ord-b",
          orderNumber: "TR-B",
          customerCode: "101",
          usdRateUsed: 3.5,
          snapshotFinalDollarRate: 3.5,
          exchangeRate: 3.5,
        },
      }),
    ]);
    assert.equal(rows.length, 2);
    assert.equal(rows.find((row) => row.orderNumber === "TR-A")?.differenceIls, 60);
    assert.equal(rows.find((row) => row.orderNumber === "TR-B")?.differenceIls, 80);
    assert.equal(sumFxDifferenceIls(rows), 140);
  });

  it("counts only the shekel component of a combined payment", () => {
    const rows = projectFxDifferenceMovements([
      payment({
        id: "p1",
        amountUsd: 1000,
        amountIls: 1850,
        methodAllocations: [
          { method: "CASH", currency: "USD", sourceAmount: 500, amountUsd: 500 },
          { method: "CASH", currency: "ILS", sourceAmount: 1850, amountUsd: 500 },
        ],
      }),
    ]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.paidIlsUsd, 500);
    assert.equal(rows[0]?.differenceIls, 50);
  });

  it("creates no movement for a dollar-only payment", () => {
    const rows = projectFxDifferenceMovements([
      payment({
        id: "p1",
        amountIls: null,
        methodAllocations: [{ method: "CASH", currency: "USD", sourceAmount: 1000, amountUsd: 1000 }],
      }),
    ]);
    assert.equal(rows.length, 0);
  });

  it("drops cancelled payments so edit and cancel refresh the movement", () => {
    const active = projectFxDifferenceMovements([payment({ id: "p1" })]);
    const cancelled = projectFxDifferenceMovements([payment({ id: "p1", status: "CANCELLED" })]);
    assert.equal(active.length, 1);
    assert.equal(cancelled.length, 0);
  });

  it("does not add the difference into the commission balance", () => {
    const commission: CommissionMovementRow[] = [
      {
        id: "order-1",
        customerId: "cust-1",
        dateYmd: "2026-12-21",
        createdAt: "2026-12-21T10:00:00.000Z",
        type: "ORDER_COMMISSION",
        kind: "ORIGINAL",
        actionLabel: "עמלה מקורית",
        sourceType: "ORDER",
        sourceId: "ord-1",
        paymentId: null,
        paymentCode: null,
        orderId: "ord-1",
        orderNumber: "TR-1",
        sourceDocument: "TR-1",
        amountUsd: 15,
        direction: "CREDIT",
        reason: null,
        balanceAfterUsd: 15,
        createdById: null,
        createdByName: null,
      },
    ];
    assert.equal(sumActiveCommissionMovementUsd(commission), 15);
  });
});
