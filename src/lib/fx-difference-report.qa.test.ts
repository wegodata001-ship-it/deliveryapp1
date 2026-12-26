import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { realizedFxFromAllocatedIls, type RealizedFxDifferenceRow } from "@/lib/realized-fx-difference";
import {
  filterFxDifferenceMovements,
  fxDifferenceDefaultDateRange,
  fxDifferenceReportPdfHtml,
  fxDifferenceReportSheet,
  fxDifferenceWeekCodes,
  summarizeFxDifferenceReport,
} from "@/lib/fx-difference-report";

function movement(partial: Partial<RealizedFxDifferenceRow> & Pick<RealizedFxDifferenceRow, "id">): RealizedFxDifferenceRow {
  return {
    purchaseDateYmd: "2026-12-21",
    weekCode: "AH-154",
    countryCode: "TR",
    track: "PS",
    customerId: "c1",
    customerCode: "100",
    customerName: "לקוח",
    orderId: "o1",
    orderNumber: "TR-154-0006",
    paymentId: "p1",
    paymentCode: "TR-P-000011",
    paymentNumber: 11,
    purchaseId: "fx-1",
    allocatedIls: 3600,
    paymentRate: 3.6,
    orderRate: 3.6,
    purchaseRate: 3.2,
    referenceUsd: 1000,
    purchasedUsd: 1125,
    rateDiff: 0.4,
    differenceIls: 400,
    differenceUsd: 125,
    missingReason: "",
    ...partial,
  };
}

describe("fx difference report", () => {
  it("uses payment intake rate against the actual purchase rate", () => {
    const calc = realizedFxFromAllocatedIls(3600, 3.6, 3.2);
    assert.equal(calc.differenceUsd, 125);
    assert.equal(calc.differenceIls, 400);
  });

  it("sums positive, negative, and net differences without changing row amounts", () => {
    const rows = [
      movement({ id: "a", differenceIls: 400, differenceUsd: 125 }),
      movement({ id: "b", differenceIls: -450, differenceUsd: -125 }),
      movement({ id: "c", differenceIls: 0, differenceUsd: 0 }),
    ];
    const summary = summarizeFxDifferenceReport(rows);
    assert.equal(summary.positiveIls, 400);
    assert.equal(summary.negativeIls, -450);
    assert.equal(summary.netIls, -50);
    assert.equal(summary.positiveUsd, 125);
    assert.equal(summary.negativeUsd, -125);
    assert.equal(summary.netUsd, 0);
    assert.equal(summary.count, 3);
    assert.equal(rows[0]?.differenceIls, 400);
  });

  it("filters by week, date, customer, payment capture, order, and purchase", () => {
    const rows = [
      movement({ id: "keep" }),
      movement({ id: "week", weekCode: "AH-153" }),
      movement({ id: "date", purchaseDateYmd: "2026-12-10" }),
      movement({ id: "customer", customerId: "c2" }),
      movement({ id: "payment", paymentCode: "TR-P-000010" }),
      movement({ id: "order", orderNumber: "TR-154-0005" }),
      movement({ id: "purchase", purchaseId: "fx-2" }),
    ];
    const filtered = filterFxDifferenceMovements(rows, {
      weekFrom: "AH-154",
      weekTo: "AH-154",
      dateFrom: "2026-12-19",
      dateTo: "2026-12-26",
      customerId: "c1",
      paymentQuery: "TR-P-000011",
      orderQuery: "TR-154-0006",
      purchaseQuery: "fx-1",
    });
    assert.deepEqual(filtered.map((row) => row.id), ["keep"]);
    assert.deepEqual(fxDifferenceWeekCodes({ weekFrom: "AH-154", weekTo: "AH-155" }), ["AH-154", "AH-155"]);
    assert.deepEqual(fxDifferenceDefaultDateRange("AH-154", "AH-154"), {
      dateFrom: "2026-12-19",
      dateTo: "2026-12-26",
    });
  });

  it("exports the same totals and detail columns", () => {
    const rows = [
      {
        ...movement({ id: "a" }),
        customerName: "לקוח",
      },
    ];
    const summary = summarizeFxDifferenceReport(rows);
    const sheet = fxDifferenceReportSheet(rows, summary, { weekFrom: "AH-154", weekTo: "AH-154" });
    const pdf = fxDifferenceReportPdfHtml(rows, summary, { weekFrom: "AH-154", weekTo: "AH-154" });
    assert.equal(sheet.some((row) => row[0] === "הפרש נטו ₪" && row[1] === 400), true);
    assert.equal(sheet.some((row) => row.includes("שער קליטה") && row.includes("שער רכישה")), true);
    assert.match(pdf, /סה״כ הפרשי שער חיוביים/);
    assert.match(pdf, /הפרש נטו בדולרים/);
    assert.match(pdf, /שער קליטה/);
    assert.match(pdf, /שער רכישה/);
  });
});
