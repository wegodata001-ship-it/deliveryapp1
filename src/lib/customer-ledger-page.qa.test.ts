import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import type { CustomerLedgerPayload, CustomerLedgerRow } from "@/lib/customer-account-ledger";
import {
  CUSTOMER_LEDGER_PAGE_SIZE,
  pageCustomerLedgerPayload,
  prepareLedgerRowsForDisplay,
} from "@/lib/customer-ledger-display";

function row(partial: Partial<CustomerLedgerRow> & Pick<CustomerLedgerRow, "id" | "kind" | "typeLabel">): CustomerLedgerRow {
  return {
    dateYmd: "2026-01-01",
    occurredAtMs: 1,
    chargeUsd: "10.00",
    paymentUsd: "0.00",
    balanceUsd: "10.00",
    document: partial.id,
    orderId: partial.kind === "ORDER" ? partial.id : null,
    paymentId: partial.kind === "PAYMENT" ? partial.id : null,
    ...partial,
  };
}

function payload(rows: CustomerLedgerRow[]): CustomerLedgerPayload {
  return {
    rows,
    totalChargesUsd: "100.00",
    totalPaymentsUsd: "0.00",
    totalWithdrawalsUsd: "0.00",
    balanceUsd: "100.00",
    openDebtUsd: "100.00",
    availableCreditUsd: "0.00",
    commissionBalanceUsd: "0.00",
  };
}

describe("customer ledger pagination", () => {
  it("returns the first 50 display rows and keeps each running balance", () => {
    const rows = Array.from({ length: 80 }, (_, index) =>
      row({
        id: `o-${index + 1}`,
        kind: "ORDER",
        typeLabel: "הזמנה",
        document: `LP-${String(index + 1).padStart(5, "0")}`,
        occurredAtMs: index + 1,
        balanceUsd: `${(index + 1) * 10}.00`,
      }),
    );
    const full = payload(rows);
    const page = pageCustomerLedgerPayload(full, { limit: CUSTOMER_LEDGER_PAGE_SIZE, offset: 0 });
    const prepared = prepareLedgerRowsForDisplay(rows, "all", "old_new");
    assert.equal(page.rows.length, 50);
    assert.equal(page.totalRows, 80);
    assert.equal(page.hasMore, true);
    assert.deepEqual(
      page.rows.map((item: CustomerLedgerRow) => item.balanceUsd),
      prepared.slice(0, 50).map((item: CustomerLedgerRow) => item.balanceUsd),
    );
  });

  it("loads the next page without changing running balances", () => {
    const rows = Array.from({ length: 80 }, (_, index) =>
      row({
        id: `o-${index + 1}`,
        kind: "ORDER",
        typeLabel: "הזמנה",
        document: `LP-${String(index + 1).padStart(5, "0")}`,
        occurredAtMs: index + 1,
        balanceUsd: `${(index + 1) * 10}.00`,
      }),
    );
    const page = pageCustomerLedgerPayload(payload(rows), {
      limit: CUSTOMER_LEDGER_PAGE_SIZE,
      offset: 50,
    });
    const prepared = prepareLedgerRowsForDisplay(rows, "all", "old_new");
    assert.equal(page.rows.length, 30);
    assert.equal(page.hasMore, false);
    assert.deepEqual(
      page.rows.map((item: CustomerLedgerRow) => item.id),
      prepared.slice(50, 80).map((item: CustomerLedgerRow) => item.id),
    );
    assert.equal(page.rows[0]?.balanceUsd, prepared[50]?.balanceUsd);
  });

  it("filters payments on the server and still exports every matching row", () => {
    const rows = [
      row({ id: "o-1", kind: "ORDER", typeLabel: "הזמנה", balanceUsd: "10.00" }),
      row({
        id: "p-1",
        kind: "PAYMENT",
        typeLabel: "תשלום",
        chargeUsd: "0.00",
        paymentUsd: "4.00",
        balanceUsd: "6.00",
      }),
      row({ id: "o-2", kind: "ORDER", typeLabel: "הזמנה", balanceUsd: "16.00" }),
    ];
    const filtered = pageCustomerLedgerPayload(payload(rows), {
      quickFilter: "payments",
      allRows: true,
    });
    assert.equal(filtered.rows.length, 1);
    assert.equal(filtered.rows[0]?.id, "p-1");
    assert.equal(filtered.rows[0]?.balanceUsd, "6.00");
    assert.equal(filtered.hasMore, false);
  });

  it("keeps cancelled payments in the payments filter without changing running balances", () => {
    const rows = [
      row({
        id: "p-active",
        kind: "PAYMENT",
        typeLabel: "תשלום",
        paymentUsd: "4.00",
        balanceUsd: "6.00",
      }),
      row({
        id: "p-cancel",
        kind: "PAYMENT",
        typeLabel: "ביטול חשבונית באישור מנהל",
        isPaymentCancelled: true,
        paymentId: "p-cancel",
        paymentUsd: "70.00",
        balanceUsd: "6.00",
      }),
    ];
    const filtered = pageCustomerLedgerPayload(payload(rows), {
      quickFilter: "payments",
      allRows: true,
    });
    assert.deepEqual(
      filtered.rows.map((item) => item.id),
      ["p-active", "p-cancel"],
    );
    assert.equal(filtered.rows[1]?.paymentUsd, "70.00");
    assert.equal(filtered.rows[1]?.balanceUsd, "6.00");
    assert.equal(filtered.totalPaymentsUsd, "0.00");
  });

  it("scopes order audit queries to the selected customer orders", () => {
    const source = readFileSync(new URL("./customer-account-ledger.ts", import.meta.url), "utf8");
    assert.match(source, /entityId: \{ in: customerOrderIds \}/);
    assert.doesNotMatch(
      source,
      /actionType: ORDER_CANCELLED_AUDIT_ACTION,\s*entityType: "Order",\s*createdAt/,
    );
  });
});
