import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildLedgerPaymentDetail,
  formatLedgerPaymentMethodAmount,
  ledgerPaymentMethodDisplayLines,
  ledgerPaymentMethodsSummary,
  type LedgerPaymentBatchRow,
} from "@/lib/ledger-payment-detail";

function batchRow(partial: Partial<LedgerPaymentBatchRow> & Pick<LedgerPaymentBatchRow, "id">): LedgerPaymentBatchRow {
  return {
    paymentCode: "TR-P-00001",
    paymentNumber: 1,
    paymentDate: new Date("2026-12-19"),
    orderId: null,
    amountUsd: null,
    amountIls: null,
    exchangeRate: 3.6,
    paymentMethod: null,
    usdPaymentMethod: null,
    ilsPaymentMethod: null,
    notes: null,
    status: "ACTIVE",
    ...partial,
  };
}

describe("customer ledger payment breakdown", () => {
  it("keeps one capture row summary for cash, credit, and check", () => {
    const detail = buildLedgerPaymentDetail({
      batchRows: [
        batchRow({
          id: "p-mix",
          paymentCode: "TR-P-000010",
          methodAllocations: [
            { method: "CASH", currency: "USD", sourceAmount: 200, amountUsd: 200 },
            { method: "CREDIT", currency: "USD", sourceAmount: 100, amountUsd: 100 },
            { method: "CHECK", currency: "USD", sourceAmount: 250, amountUsd: 250 },
            { method: "BANK_TRANSFER", currency: "USD", sourceAmount: 300, amountUsd: 300 },
          ],
        }),
      ],
      orderNumberById: new Map(),
    });
    assert.ok(detail);
    assert.equal(detail.totalUsd, "850.00");
    assert.equal(ledgerPaymentMethodsSummary(detail), "מזומן + צ׳ק + העברה בנקאית + אשראי");
    assert.equal(ledgerPaymentMethodDisplayLines(detail).length, 4);
  });

  it("shows ILS native amount and saved USD equivalent without changing the capture total", () => {
    const detail = buildLedgerPaymentDetail({
      batchRows: [
        batchRow({
          id: "p-ils",
          paymentCode: "TR-P-000007",
          orderId: "o1",
          amountUsd: 400.19,
          methodAllocations: [
            { method: "BANK_TRANSFER", currency: "ILS", sourceAmount: 1800, amountUsd: 423.73 },
          ],
        }),
        batchRow({
          id: "p-credit",
          paymentCode: null,
          businessType: "CUSTOMER_CREDIT",
          amountUsd: 23.54,
        }),
      ],
      orderNumberById: new Map([["o1", "TR-154-0004"]]),
    });
    assert.ok(detail);
    assert.equal(detail.totalUsd, "423.73");
    assert.equal(detail.debtClosedUsd, "400.19");
    assert.equal(detail.creditSurplusUsd, "23.54");
    const bank = ledgerPaymentMethodDisplayLines(detail)[0];
    assert.ok(bank);
    const amount = formatLedgerPaymentMethodAmount(bank!, detail.exchangeRate);
    assert.ok(amount.native.includes("1,800") || amount.native.includes("1800"));
    assert.ok(amount.usdEquivalent?.includes("423.73"));
    assert.equal(ledgerPaymentMethodsSummary(detail), "העברה בנקאית");
  });

  it("keeps an ILS check as shekels and does not duplicate the saved check line", () => {
    const detail = buildLedgerPaymentDetail({
      batchRows: [
        batchRow({
          id: "p-check-ils",
          paymentCode: "TR-P-000005",
          methodAllocations: [
            { method: "CASH", currency: "ILS", sourceAmount: 300, amountUsd: 83.33 },
            { method: "BANK_TRANSFER", currency: "ILS", sourceAmount: 400, amountUsd: 94.16 },
            { method: "CREDIT", currency: "ILS", sourceAmount: 100, amountUsd: 27.78 },
            { method: "CHECK", currency: "ILS", sourceAmount: 200, amountUsd: 55.56 },
          ],
        }),
      ],
      orderNumberById: new Map(),
      checkAmountUsdByPaymentId: new Map([["p-check-ils", 200]]),
      checksByPaymentId: new Map([["p-check-ils", [{ checkNumber: "1002", amountUsd: "200.00" }]]]),
    });
    assert.ok(detail);
    assert.equal(detail.totalUsd, "260.83");
    const lines = ledgerPaymentMethodDisplayLines(detail);
    assert.equal(lines.filter((line) => line.method === "CHECK").length, 1);
    const check = lines.find((line) => line.method === "CHECK");
    assert.ok(check);
    assert.equal(check?.amountIls, "200.00");
    assert.equal(check?.amountUsd, "55.56");
    const amount = formatLedgerPaymentMethodAmount(check!, detail.exchangeRate);
    assert.ok(amount.native.includes("200"));
    assert.ok(amount.usdEquivalent?.includes("55.56"));
    assert.equal(ledgerPaymentMethodsSummary(detail), "מזומן + צ׳ק + העברה בנקאית + אשראי");
  });
});
