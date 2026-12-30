import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildPaymentsListMethodBreakdown,
  formatPaymentsListMixedMoney,
  paymentsListDisplayDateYmd,
  sumPaymentsListMethodBreakdowns,
} from "@/lib/payments-source-breakdown";

describe("payments list method breakdown", () => {
  it("sums same-method components and keeps combined receipts out of OTHER", () => {
    const breakdown = buildPaymentsListMethodBreakdown({
      paymentMethod: "OTHER",
      allocations: [
        { method: "CASH", currency: "USD", sourceAmount: 40, amountUsd: 40 },
        { method: "CASH", currency: "USD", sourceAmount: 10, amountUsd: 10 },
        { method: "CASH", currency: "ILS", sourceAmount: 350, amountUsd: 100 },
        { method: "BANK_TRANSFER", currency: "ILS", sourceAmount: 700, amountUsd: 200 },
        { method: "BANK_TRANSFER", currency: "USD", sourceAmount: 25, amountUsd: 25 },
        { method: "CREDIT", currency: "ILS", sourceAmount: 118, amountUsd: 30 },
        { method: "CHECK", currency: "ILS", sourceAmount: 200, amountUsd: 50 },
        { method: "CHECK", currency: "ILS", sourceAmount: 100, amountUsd: 25 },
      ],
    });
    assert.equal(breakdown.cashUsd, 50);
    assert.equal(breakdown.cashIls, 350);
    assert.equal(breakdown.bankIls, 700);
    assert.equal(breakdown.bankUsd, 25);
    assert.equal(breakdown.creditIls, 118);
    assert.equal(breakdown.checkIls, 300);
    assert.equal(breakdown.otherUsd, 0);
    assert.equal(breakdown.otherIls, 0);
    assert.equal(breakdown.totalUsd, 480);
    assert.equal(formatPaymentsListMixedMoney(breakdown.creditUsd, breakdown.creditIls), "₪118.00");
  });

  it("displays the intake-week Saturday without changing the stored payment date", () => {
    assert.equal(paymentsListDisplayDateYmd("AH-154", "2026-12-22"), "2026-12-26");
    assert.equal(paymentsListDisplayDateYmd("AH-155", "2026-12-29"), "2027-01-02");
    assert.equal(paymentsListDisplayDateYmd("AH-156", "2027-01-05"), "2027-01-09");
  });

  it("adds column totals from the original receipt breakdown", () => {
    const totals = sumPaymentsListMethodBreakdowns([
      buildPaymentsListMethodBreakdown({
        allocations: [{ method: "CASH", currency: "USD", sourceAmount: 10, amountUsd: 10 }],
      }),
      buildPaymentsListMethodBreakdown({
        allocations: [
          { method: "CASH", currency: "USD", sourceAmount: 5, amountUsd: 5 },
          { method: "BANK_TRANSFER", currency: "USD", sourceAmount: 5, amountUsd: 5 },
        ],
      }),
    ]);
    assert.equal(totals.cashUsd, 15);
    assert.equal(totals.bankUsd, 5);
    assert.equal(totals.totalUsd, 20);
  });
});
