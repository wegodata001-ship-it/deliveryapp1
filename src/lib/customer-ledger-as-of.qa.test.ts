/**
 * כרטסת: CURRENT מול AS_OF_DATE.
 * קריאה בלבד. לקוח 111 נבדק כשהוא קיים במסד.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { prisma } from "@/lib/prisma";
import { buildCustomerAccountLedger } from "@/lib/customer-account-ledger";
import { getCustomerAccountBalances } from "@/lib/customer-account-balances";
import { currentCustomerFinancialScope } from "@/lib/customer-financial-scope";
import {
  ledgerBooksFromSignedBalance,
  ledgerOrderCountsTowardPosition,
  ledgerPaymentCountsTowardPosition,
} from "@/lib/customer-ledger-position";
import { OS } from "@/lib/order-status-slugs";
import { buildCustomerLedgerPdfHtml } from "@/lib/customer-ledger-pdf-html";

const COUNTRY = "TURKEY";

function money(value: string | number): number {
  return Number(Number(value).toFixed(2));
}

describe("customer ledger as-of position", () => {
  it("counts an open order and a payment on that order in the ledger position", () => {
    assert.equal(ledgerOrderCountsTowardPosition(OS.OPEN), true);
    assert.equal(ledgerOrderCountsTowardPosition(OS.COMPLETED), true);
    assert.equal(ledgerOrderCountsTowardPosition(OS.CANCELLED), false);
    assert.equal(
      ledgerPaymentCountsTowardPosition({ orderId: "open-1", orderStatus: OS.OPEN }),
      true,
    );
    assert.equal(
      ledgerPaymentCountsTowardPosition({ orderId: "done-1", orderStatus: OS.CANCELLED }),
      false,
    );
    assert.equal(
      ledgerPaymentCountsTowardPosition({ businessType: "ADJUSTMENT_FEE" }),
      false,
    );
  });

  it("turns payments above charges into customer credit", () => {
    const books = ledgerBooksFromSignedBalance(1515 - 9494);
    assert.equal(books.openDebtUsd, 0);
    assert.equal(books.availableCreditUsd, 7979);
    assert.equal(books.balanceUsd, -7979);
  });

  it("customer 111 cutoffs reconcile orders, net payments, and credit", async () => {
    const customer = await prisma.customer.findFirst({
      where: { customerCode: "111", deletedAt: null },
      select: { id: true },
    });
    if (!customer) {
      console.warn("skip: customer 111 not in this database");
      return;
    }

    const orders = await prisma.order.findMany({
      where: { customerId: customer.id, deletedAt: null, sourceCountry: COUNTRY },
      select: { orderNumber: true, orderDate: true, totalUsd: true, status: true },
    });
    const hasCase =
      orders.some((o) => o.orderNumber === "TR-154-0007") &&
      orders.some((o) => o.orderNumber === "TR-155-0016") &&
      orders.some((o) => o.orderNumber === "TR-156-0001");
    if (!hasCase) {
      console.warn("skip: customer 111 is not the Abdullah cutoff case");
      return;
    }

    const [through26, through28, current, ranged] = await Promise.all([
      buildCustomerAccountLedger({
        customerId: customer.id,
        toYmd: "2026-12-26",
        sourceCountry: COUNTRY,
      }),
      buildCustomerAccountLedger({
        customerId: customer.id,
        toYmd: "2026-12-28",
        sourceCountry: COUNTRY,
      }),
      buildCustomerAccountLedger({ customerId: customer.id, sourceCountry: COUNTRY }),
      buildCustomerAccountLedger({
        customerId: customer.id,
        fromYmd: "2026-12-27",
        toYmd: "2026-12-28",
        sourceCountry: COUNTRY,
      }),
    ]);

    assert.equal(money(through26.totalChargesUsd), 1515);
    assert.equal(money(through26.totalPaymentsUsd), 9494);
    assert.equal(money(through26.availableCreditUsd), 7979);
    assert.equal(money(through26.openDebtUsd), 0);
    assert.equal(money(through26.balanceUsd), -7979);
    assert.equal(money(through26.rows.at(-1)?.balanceUsd ?? ""), -7979);
    assert.equal(through26.rows.some((row) => row.document === "TR-156-0001"), false);
    assert.equal(through26.rows.some((row) => row.document === "TR-155-0016"), false);

    const payment26 = through26.rows.find((row) => row.document === "TR-P-000014");
    assert.ok(payment26);
    assert.equal(money(payment26!.paymentUsd), 9494.29);

    assert.equal(money(through28.totalChargesUsd), 7979);
    assert.equal(money(through28.totalPaymentsUsd), 9494);
    assert.equal(money(through28.availableCreditUsd), 1515);
    assert.equal(money(through28.balanceUsd), -1515);
    assert.equal(through28.rows.some((row) => row.document === "TR-156-0001"), false);

    assert.equal(money(current.totalChargesUsd), 9494);
    assert.equal(money(current.totalPaymentsUsd), 9494);
    assert.equal(money(current.balanceUsd), 0);
    assert.equal(money(current.openDebtUsd), 0);
    assert.equal(money(current.availableCreditUsd), 0);

    assert.equal(ranged.rows[0]?.kind, "OPENING_BALANCE");
    assert.equal(money(ranged.rows[0]?.balanceUsd ?? ""), -7979);
    assert.equal(money(ranged.balanceUsd), -1515);
    assert.equal(money(ranged.availableCreditUsd), 1515);
    assert.equal(money(ranged.totalChargesUsd), 7979);
    assert.equal(money(ranged.totalPaymentsUsd), 9494);

    const collectible = await getCustomerAccountBalances(
      customer.id,
      currentCustomerFinancialScope(COUNTRY),
    );
    assert.equal(collectible.openDebtUsd, 0);

    const pdf = buildCustomerLedgerPdfHtml({
      meta: {
        displayName: "111",
        customerCode: "111",
        phone: null,
        email: null,
        fromYmd: "",
        toYmd: "2026-12-26",
      },
      ledger: through26,
      font: { family: "Arial", mimeType: "font/ttf", base64: "" },
    });
    assert.equal(pdf.includes("7,979.00"), true);
    assert.equal(pdf.includes("עד 2026-12-26"), true);
  });
});
