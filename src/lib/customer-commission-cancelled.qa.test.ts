/**
 * הזמנה מבוטלת אינה מייצרת עמלה פעילה.
 * היסטוריית העמלה נשמרת; עמלות עצמאיות נשארות.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { prisma } from "@/lib/prisma";
import { getCustomerAccountBalances } from "@/lib/customer-account-balances";
import { buildCustomerAccountLedger } from "@/lib/customer-account-ledger";
import { buildCustomerCommissionLedger } from "@/lib/customer-commission-ledger";
import { getCustomerCommissionBalanceUsd } from "@/lib/customer-commission-balance";
import { sumActiveCommissionMovementUsd } from "@/lib/customer-commission-movements";

describe("cancelled order commission SSOT", () => {
  it("customer with only cancelled orders has commission balance 0", async () => {
    const customer = await prisma.customer.findFirst({
      where: { customerCode: "TR0100", deletedAt: null },
      select: { id: true },
    });
    if (!customer) {
      console.warn("skip: TR0100 not in this database");
      return;
    }

    const cancelled = await prisma.order.findMany({
      where: { customerId: customer.id, deletedAt: null, status: "CANCELLED" },
      select: { commissionUsd: true },
    });
    const cancelledCommission = cancelled.reduce((s, o) => s + Number(o.commissionUsd ?? 0), 0);
    if (cancelledCommission <= 0.001) {
      console.warn("skip: TR0100 has no cancelled commission");
      return;
    }

    const [balance, accounts, ledger, commissionLedger] = await Promise.all([
      getCustomerCommissionBalanceUsd(customer.id, { sourceCountry: "TURKEY" }),
      getCustomerAccountBalances(customer.id, { sourceCountry: "TURKEY" }),
      buildCustomerAccountLedger({ customerId: customer.id, sourceCountry: "TURKEY" }),
      buildCustomerCommissionLedger(customer.id, { sourceCountry: "TURKEY" }),
    ]);

    assert.equal(balance, 0);
    assert.equal(accounts.commissionBalanceUsd, 0);
    assert.equal(Number(ledger.commissionBalanceUsd), 0);
    assert.equal(commissionLedger.currentBalanceUsd, 0);
    assert.equal(sumActiveCommissionMovementUsd(commissionLedger.movements), 0);
    assert.ok(
      commissionLedger.movements.some((m) => m.type === "ORDER_COMMISSION" && m.isCancelled),
      "cancelled order commission stays in history",
    );
  });
});
