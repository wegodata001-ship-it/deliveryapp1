import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fxDifferenceIls, fxDifferenceUsd, type FxDifferenceMovement } from "@/lib/payment-fx-difference";
import {
  filterFxDifferenceMovements,
  fxDifferenceDefaultDateRange,
  fxDifferenceReportPdfHtml,
  fxDifferenceReportSheet,
  fxDifferenceWeekCodes,
  summarizeFxDifferenceReport,
} from "@/lib/fx-difference-report";

function movement(partial: Partial<FxDifferenceMovement> & Pick<FxDifferenceMovement, "id">): FxDifferenceMovement {
  return {
    customerId: "c1",
    customerCode: "100",
    orderId: "o1",
    orderNumber: "500",
    paymentId: "p1",
    paymentCode: "P-1",
    paymentNumber: 1,
    dateYmd: "2026-12-21",
    weekCode: "AH-154",
    financialWeek: "AH-153",
    orderRate: 3.6,
    paymentRate: 3.7,
    rateDiff: 0.1,
    paidUsd: 100,
    paidIlsUsd: 100,
    differenceIls: 10,
    differenceUsd: 2.7,
    ...partial,
  };
}

describe("fx difference report", () => {
  it("keeps the existing difference formula", () => {
    assert.equal(fxDifferenceIls(1000, 3.7, 3.6), 100);
    assert.equal(fxDifferenceUsd(100, 3.7), 27.03);
    assert.equal(fxDifferenceIls(1000, 3.5, 3.6), -100);
  });

  it("sums positive, negative, and net differences without changing row amounts", () => {
    const rows = [
      movement({ id: "a", differenceIls: 100, differenceUsd: 27.03 }),
      movement({ id: "b", differenceIls: -40, differenceUsd: -10.81 }),
      movement({ id: "c", differenceIls: 0, differenceUsd: 0 }),
    ];
    const summary = summarizeFxDifferenceReport(rows);
    assert.equal(summary.positiveIls, 100);
    assert.equal(summary.negativeIls, -40);
    assert.equal(summary.netIls, 60);
    assert.equal(summary.positiveUsd, 27.03);
    assert.equal(summary.negativeUsd, -10.81);
    assert.equal(summary.netUsd, 16.22);
    assert.equal(summary.count, 3);
    assert.equal(rows[0]?.differenceIls, 100);
  });

  it("filters by week, date, customer, payment capture, and order", () => {
    const rows = [
      movement({ id: "keep", weekCode: "AH-154", dateYmd: "2026-12-19", customerId: "c1", paymentCode: "TR-P-000011", orderNumber: "TR-154-0006" }),
      movement({ id: "week", weekCode: "AH-153", dateYmd: "2026-12-19", customerId: "c1" }),
      movement({ id: "date", weekCode: "AH-154", dateYmd: "2026-12-10", customerId: "c1" }),
      movement({ id: "customer", weekCode: "AH-154", dateYmd: "2026-12-19", customerId: "c2" }),
      movement({ id: "payment", weekCode: "AH-154", dateYmd: "2026-12-19", customerId: "c1", paymentCode: "TR-P-000010" }),
      movement({ id: "order", weekCode: "AH-154", dateYmd: "2026-12-19", customerId: "c1", orderNumber: "TR-154-0005" }),
    ];
    const filtered = filterFxDifferenceMovements(rows, {
      weekFrom: "AH-154",
      weekTo: "AH-154",
      dateFrom: "2026-12-19",
      dateTo: "2026-12-26",
      customerId: "c1",
      paymentQuery: "TR-P-000011",
      orderQuery: "TR-154-0006",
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
        ...movement({ id: "a", differenceIls: 100, differenceUsd: 27.03 }),
        customerName: "לקוח",
      },
    ];
    const summary = summarizeFxDifferenceReport(rows);
    const sheet = fxDifferenceReportSheet(rows, summary, { weekFrom: "AH-154", weekTo: "AH-154" });
    const pdf = fxDifferenceReportPdfHtml(rows, summary, { weekFrom: "AH-154", weekTo: "AH-154" });
    assert.equal(sheet.some((row) => row[0] === "הפרש נטו ₪" && row[1] === 100), true);
    assert.equal(sheet.some((row) => row.includes("שער ייחוס") && row.includes("שער קליטה")), true);
    assert.match(pdf, /סה״כ הפרשים חיוביים/);
    assert.match(pdf, /הפרש נטו בדולרים/);
    assert.match(pdf, /שער ייחוס/);
    assert.match(pdf, /שער קליטה/);
  });
});
