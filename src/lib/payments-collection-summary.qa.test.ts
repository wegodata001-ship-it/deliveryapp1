import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildPaymentsListMethodBreakdown,
  sumPaymentsListMethodBreakdowns,
} from "@/lib/payments-source-breakdown";
import {
  paymentsCollectionCardFilter,
  paymentsCollectionExportLines,
  paymentsCollectionSummaryFromBreakdown,
} from "@/lib/payments-collection-summary";

describe("payments collection summary", () => {
  it("totals original currency receipts and ignores converted USD equivalent", () => {
    const breakdown = buildPaymentsListMethodBreakdown({
      paymentMethod: "OTHER",
      allocations: [
        { method: "CASH", currency: "ILS", sourceAmount: 350, amountUsd: 100 },
        { method: "BANK_TRANSFER", currency: "ILS", sourceAmount: 700, amountUsd: 200 },
        { method: "CREDIT", currency: "ILS", sourceAmount: 118, amountUsd: 30 },
        { method: "CHECK", currency: "ILS", sourceAmount: 200, amountUsd: 50 },
        { method: "CASH", currency: "USD", sourceAmount: 40, amountUsd: 40 },
        { method: "BANK_TRANSFER", currency: "USD", sourceAmount: 25, amountUsd: 25 },
      ],
    });
    const summary = paymentsCollectionSummaryFromBreakdown(breakdown, 1);
    assert.equal(summary.cashIls, 350);
    assert.equal(summary.bankIls, 700);
    assert.equal(summary.creditIls, 118);
    assert.equal(summary.checkIls, 200);
    assert.equal(summary.cashUsd, 40);
    assert.equal(summary.bankUsd, 25);
    assert.equal(summary.totalIls, 1368);
    assert.equal(summary.totalUsd, 65);
    assert.equal(breakdown.totalUsd, 445);
  });

  it("counts each combined-method component once", () => {
    const totals = sumPaymentsListMethodBreakdowns([
      buildPaymentsListMethodBreakdown({
        allocations: [
          { method: "CASH", currency: "USD", sourceAmount: 10, amountUsd: 10 },
          { method: "CASH", currency: "ILS", sourceAmount: 80, amountUsd: 22 },
          { method: "BANK_TRANSFER", currency: "USD", sourceAmount: 15, amountUsd: 15 },
        ],
      }),
      buildPaymentsListMethodBreakdown({
        allocations: [{ method: "CHECK", currency: "ILS", sourceAmount: 50, amountUsd: 14 }],
      }),
    ]);
    const summary = paymentsCollectionSummaryFromBreakdown(totals, 2);
    assert.equal(summary.captureCount, 2);
    assert.equal(summary.cashUsd, 10);
    assert.equal(summary.cashIls, 80);
    assert.equal(summary.bankUsd, 15);
    assert.equal(summary.checkIls, 50);
    assert.equal(summary.totalUsd, 25);
    assert.equal(summary.totalIls, 130);
  });

  it("maps card clicks to method and currency filters", () => {
    assert.deepEqual(paymentsCollectionCardFilter("cashIls"), {
      paymentMethod: "CASH",
      currency: "ILS",
    });
    assert.deepEqual(paymentsCollectionCardFilter("totalUsd"), {
      collectionScope: "usd",
      currency: "USD",
    });
    assert.deepEqual(paymentsCollectionCardFilter("captures"), {});
  });

  it("includes collection totals in export lines", () => {
    const lines = paymentsCollectionExportLines(
      paymentsCollectionSummaryFromBreakdown(
        buildPaymentsListMethodBreakdown({
          allocations: [{ method: "CASH", currency: "USD", sourceAmount: 12.5, amountUsd: 12.5 }],
        }),
        1,
      ),
      { countryLabel: "טורקיה", weekCode: "AH-155" },
    );
    assert.equal(lines[1]?.[1], "1");
    assert.equal(lines[3]?.[1], "$12.50");
    assert.equal(lines[5]?.[0], "מזומן דולר");
    assert.equal(lines[5]?.[1], "$12.50");
  });
});
