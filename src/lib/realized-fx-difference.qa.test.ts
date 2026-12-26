import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  projectRealizedFxDifferences,
  realizedFxFromAllocatedIls,
  realizedFxRowsForReport,
  type RealizedFxPayment,
  type RealizedFxPurchase,
} from "@/lib/realized-fx-difference";
import { requireExplicitCountryScope } from "@/lib/country-data-scope";

function payment(partial: Partial<RealizedFxPayment> & Pick<RealizedFxPayment, "id">): RealizedFxPayment {
  return {
    paymentCode: "TR-P-000001",
    paymentNumber: 1,
    customerId: "cust-1",
    customerCode: "101",
    customerName: "לקוח",
    orderId: "ord-1",
    orderNumber: "TR-154-0001",
    weekCode: "AH-154",
    paymentDate: new Date("2026-12-20T10:00:00.000Z"),
    intakeDate: new Date("2026-12-20T10:00:00.000Z"),
    createdAt: new Date("2026-12-20T10:00:00.000Z"),
    amountIls: 3600,
    amountUsd: 1000,
    exchangeRate: 3.6,
    snapshotFinalDollarRate: 3.6,
    paymentMethod: "CASH",
    usdPaymentMethod: null,
    ilsPaymentMethod: "CASH",
    status: "ACTIVE",
    businessType: "STANDARD",
    countryCode: "TR",
    methodAllocations: [{ method: "CASH", currency: "ILS", sourceAmount: 3600, amountUsd: 1000 }],
    orderRate: 3.6,
    ...partial,
  };
}

function purchase(partial: Partial<RealizedFxPurchase> & Pick<RealizedFxPurchase, "id">): RealizedFxPurchase {
  return {
    weekCode: "AH-154",
    countryCode: "TR",
    track: "PS",
    ilsAmount: 3600,
    usdReceived: 1125,
    rate: 3.2,
    createdAt: "2026-12-21T10:00:00.000Z",
    ...partial,
  };
}

describe("realized FX differences", () => {
  it("TEST 01: intake 3.60 and purchase 3.20 is a profit", () => {
    const calc = realizedFxFromAllocatedIls(3600, 3.6, 3.2);
    assert.equal(calc.referenceUsd, 1000);
    assert.equal(calc.purchasedUsd, 1125);
    assert.equal(calc.differenceUsd, 125);
    assert.equal(calc.differenceIls, 400);
    assert.equal(calc.rateDiff, 0.4);
    const projected = projectRealizedFxDifferences({
      countryCode: "TR",
      payments: [payment({ id: "p1" })],
      purchases: [purchase({ id: "fx1" })],
    });
    const rows = realizedFxRowsForReport(projected.rows);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.differenceUsd, 125);
    assert.equal(rows[0]?.differenceIls, 400);
    assert.equal(projected.missing.length, 0);
  });

  it("TEST 02: intake 3.20 and purchase 3.60 is a loss", () => {
    const calc = realizedFxFromAllocatedIls(3600, 3.2, 3.6);
    assert.equal(calc.referenceUsd, 1125);
    assert.equal(calc.purchasedUsd, 1000);
    assert.equal(calc.differenceUsd, -125);
    assert.equal(calc.differenceIls, -450);
    const projected = projectRealizedFxDifferences({
      countryCode: "TR",
      payments: [payment({ id: "p1", exchangeRate: 3.2, snapshotFinalDollarRate: 3.2, amountUsd: 1125 })],
      purchases: [purchase({ id: "fx1", usdReceived: 1000, rate: 3.6 })],
    });
    assert.equal(realizedFxRowsForReport(projected.rows)[0]?.differenceUsd, -125);
  });

  it("TEST 03: identical intake and purchase rates give zero", () => {
    const calc = realizedFxFromAllocatedIls(3600, 3.6, 3.6);
    assert.equal(calc.differenceUsd, 0);
    assert.equal(calc.differenceIls, 0);
    const projected = projectRealizedFxDifferences({
      countryCode: "TR",
      payments: [payment({ id: "p1" })],
      purchases: [purchase({ id: "fx1", usdReceived: 1000, rate: 3.6 })],
    });
    const rows = realizedFxRowsForReport(projected.rows);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.differenceUsd, 0);
    assert.equal(rows[0]?.differenceIls, 0);
  });

  it("TEST 04: a partial purchase uses only the purchased shekels", () => {
    const projected = projectRealizedFxDifferences({
      countryCode: "TR",
      payments: [payment({ id: "p1" })],
      purchases: [purchase({ id: "fx1", ilsAmount: 1800, usdReceived: 562.5, rate: 3.2 })],
    });
    const rows = realizedFxRowsForReport(projected.rows);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.allocatedIls, 1800);
    assert.equal(rows[0]?.referenceUsd, 500);
    assert.equal(rows[0]?.purchasedUsd, 562.5);
    assert.equal(rows[0]?.differenceUsd, 62.5);
  });

  it("TEST 05: one purchase can consume several payments FIFO", () => {
    const projected = projectRealizedFxDifferences({
      countryCode: "TR",
      payments: [
        payment({
          id: "p1",
          paymentCode: "TR-P-000001",
          paymentNumber: 1,
          amountIls: 1800,
          methodAllocations: [{ method: "CASH", currency: "ILS", sourceAmount: 1800, amountUsd: 500 }],
        }),
        payment({
          id: "p2",
          paymentCode: "TR-P-000002",
          paymentNumber: 2,
          createdAt: new Date("2026-12-20T11:00:00.000Z"),
          amountIls: 1800,
          methodAllocations: [{ method: "CASH", currency: "ILS", sourceAmount: 1800, amountUsd: 500 }],
        }),
      ],
      purchases: [purchase({ id: "fx1" })],
    });
    const rows = realizedFxRowsForReport(projected.rows);
    assert.equal(rows.length, 2);
    assert.equal(rows[0]?.paymentId, "p1");
    assert.equal(rows[1]?.paymentId, "p2");
    assert.equal(rows[0]?.allocatedIls, 1800);
    assert.equal(rows[1]?.allocatedIls, 1800);
    assert.equal(round(rows[0]!.differenceUsd + rows[1]!.differenceUsd), 125);
  });

  it("TEST 06: several purchases can consume the same payment", () => {
    const projected = projectRealizedFxDifferences({
      countryCode: "TR",
      payments: [payment({ id: "p1" })],
      purchases: [
        purchase({ id: "fx1", ilsAmount: 1800, usdReceived: 562.5, createdAt: "2026-12-21T10:00:00.000Z" }),
        purchase({ id: "fx2", ilsAmount: 1800, usdReceived: 562.5, createdAt: "2026-12-22T10:00:00.000Z" }),
      ],
    });
    const rows = realizedFxRowsForReport(projected.rows);
    assert.equal(rows.length, 2);
    assert.equal(rows[0]?.purchaseId, "fx1");
    assert.equal(rows[1]?.purchaseId, "fx2");
    assert.equal(rows[0]?.allocatedIls, 1800);
    assert.equal(rows[1]?.allocatedIls, 1800);
    assert.equal(round(rows[0]!.differenceUsd + rows[1]!.differenceUsd), 125);
  });

  it("TEST 07: a dollar-only payment creates no FX purchase difference", () => {
    const projected = projectRealizedFxDifferences({
      countryCode: "TR",
      payments: [
        payment({
          id: "p-usd",
          amountIls: 0,
          amountUsd: 1000,
          paymentMethod: "CASH",
          usdPaymentMethod: "CASH",
          ilsPaymentMethod: null,
          methodAllocations: [{ method: "CASH", currency: "USD", sourceAmount: 1000, amountUsd: 1000 }],
        }),
      ],
      purchases: [purchase({ id: "fx1" })],
    });
    assert.equal(realizedFxRowsForReport(projected.rows).length, 0);
    assert.equal(projected.missing.length, 1);
  });

  it("TEST 08: IL and PS purchases stay on their own cash boxes", () => {
    const projected = projectRealizedFxDifferences({
      countryCode: "TR",
      payments: [
        payment({ id: "ps", methodAllocations: [{ method: "CASH", currency: "ILS", sourceAmount: 3600 }] }),
        payment({
          id: "il",
          paymentCode: "TR-P-000002",
          paymentNumber: 2,
          paymentMethod: "BANK_TRANSFER",
          ilsPaymentMethod: "BANK_TRANSFER",
          methodAllocations: [{ method: "BANK_TRANSFER", currency: "ILS", sourceAmount: 3600 }],
        }),
      ],
      purchases: [
        purchase({ id: "fx-ps", track: "PS" }),
        purchase({ id: "fx-il", track: "IL", createdAt: "2026-12-21T11:00:00.000Z" }),
      ],
    });
    const rows = realizedFxRowsForReport(projected.rows);
    assert.equal(rows.find((row) => row.purchaseId === "fx-ps")?.paymentId, "ps");
    assert.equal(rows.find((row) => row.purchaseId === "fx-il")?.paymentId, "il");
    assert.equal(rows.find((row) => row.purchaseId === "fx-ps")?.track, "PS");
    assert.equal(rows.find((row) => row.purchaseId === "fx-il")?.track, "IL");
  });

  it("TEST 09: country isolation keeps Turkey and China books apart", () => {
    const turkey = projectRealizedFxDifferences({
      countryCode: "TR",
      payments: [payment({ id: "tr", countryCode: "TR" }), payment({ id: "cn", countryCode: "CN", paymentCode: "CN-P-1" })],
      purchases: [purchase({ id: "fx-tr", countryCode: "TR" }), purchase({ id: "fx-cn", countryCode: "CN" })],
    });
    const china = projectRealizedFxDifferences({
      countryCode: "CN",
      payments: [payment({ id: "tr", countryCode: "TR" }), payment({ id: "cn", countryCode: "CN", paymentCode: "CN-P-1" })],
      purchases: [purchase({ id: "fx-tr", countryCode: "TR" }), purchase({ id: "fx-cn", countryCode: "CN" })],
    });
    assert.deepEqual(realizedFxRowsForReport(turkey.rows).map((row) => row.purchaseId), ["fx-tr"]);
    assert.deepEqual(realizedFxRowsForReport(china.rows).map((row) => row.purchaseId), ["fx-cn"]);
    assert.throws(() => requireExplicitCountryScope(null));
  });

  it("TEST 10: the same shekels are not counted twice", () => {
    const projected = projectRealizedFxDifferences({
      countryCode: "TR",
      payments: [payment({ id: "p1" })],
      purchases: [
        purchase({ id: "fx1", ilsAmount: 3600 }),
        purchase({ id: "fx2", ilsAmount: 3600, createdAt: "2026-12-22T10:00:00.000Z" }),
      ],
    });
    const rows = realizedFxRowsForReport(projected.rows);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.purchaseId, "fx1");
    assert.equal(projected.missing.some((row) => row.purchaseId === "fx2"), true);
  });

  it("TEST 11: the projection does not invent cash or customer balance changes", () => {
    const payments = [payment({ id: "p1" })];
    const purchases = [purchase({ id: "fx1" })];
    const beforePayments = JSON.stringify(payments);
    const beforePurchases = JSON.stringify(purchases);
    projectRealizedFxDifferences({ countryCode: "TR", payments, purchases });
    assert.equal(JSON.stringify(payments), beforePayments);
    assert.equal(JSON.stringify(purchases), beforePurchases);
  });

  it("does not invent a missing historical payment rate", () => {
    const projected = projectRealizedFxDifferences({
      countryCode: "TR",
      payments: [payment({ id: "p1", exchangeRate: null, snapshotFinalDollarRate: null })],
      purchases: [purchase({ id: "fx1" })],
    });
    assert.equal(realizedFxRowsForReport(projected.rows).length, 0);
    assert.equal(projected.missing[0]?.reason.includes("שער"), true);
  });

  it("uses saved purchase allocations when they exist", () => {
    const projected = projectRealizedFxDifferences({
      countryCode: "TR",
      payments: [payment({ id: "p1" })],
      purchases: [
        purchase({
          id: "fx1",
          intakeAllocations: [
            {
              paymentId: "p1",
              orderId: "ord-1",
              orderNumber: "TR-154-0001",
              dateYmd: "2026-12-20",
              dateLabel: "20/12/2026",
              sourceLabel: "TR-154-0001",
              ilsAmount: 3600,
              intakeRate: 3.6,
              purchaseRate: 3.2,
              profitIls: -450,
            },
          ],
        }),
      ],
    });
    const rows = realizedFxRowsForReport(projected.rows);
    assert.equal(rows[0]?.differenceUsd, 125);
    assert.equal(rows[0]?.differenceIls, 400);
  });
});

function round(n: number): number {
  return Math.round(n * 100) / 100;
}
