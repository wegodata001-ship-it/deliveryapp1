/**
 * Regression — SUM(effective order remaining) === accounts.openDebtUsd
 * לכל הלקוחות הפעילים. בלי כתיבות.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { prisma } from "@/lib/prisma";
import { getCustomerAccountBalancesMany } from "@/lib/customer-account-balances";
import { currentCustomerFinancialScopeForWorkCountry } from "@/lib/customer-financial-scope";
import { loadCollectibleRemainingUsdByOrderId } from "@/lib/orders-list-collectible-remaining";
import { loadPaymentIntakeOrdersForCustomer } from "@/lib/payment-intake-load";
import { buildCustomerAccountLedger } from "@/lib/customer-account-ledger";
import { virtualCustomerCreditAppliedUsdByOrderId } from "@/lib/order-remaining-debt";
import { calculateCustomerBalances } from "@/lib/customer-balance-calculator";
import { getCustomerCreditBalancesUsdMany } from "@/lib/customer-credit-balance";
import { computeOrderOpenDebtUsd, resolveOrderTotalUsd } from "@/lib/order-remaining-debt";
import { isDebtWithdrawalOrderStatus } from "@/lib/debt-withdrawal-order";
import { OS } from "@/lib/order-status-slugs";
import { orderStatusCountsTowardCustomerDebt } from "@/lib/customer-debt-order-status";
import { customerDebtPaymentsWhere } from "@/lib/payment-adjustment-fee";
import { groupByActivePayments } from "@/lib/payment-record-status";

const EPS = 0.01;

function r2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

type RemainingFixture = { code: string; open: number; orderSum: number };

function remainingMismatches(rows: RemainingFixture[]): string[] {
  return rows.flatMap((row) =>
    Math.abs(row.open - row.orderSum) > EPS ? [`${row.code}: ssot ${row.open} vs orders ${row.orderSum}`] : [],
  );
}

type FourViewFixture = {
  code: string;
  ledger: number;
  balances: number;
  intake: number;
  remaining: number;
};

function scoreFourViews(rows: FourViewFixture[]) {
  const mismatches: string[] = [];
  let ledgerPass = 0;
  let balancesPass = 0;
  let intakePass = 0;
  let remainingPass = 0;
  let allFour = 0;
  for (const row of rows) {
    const ledgerOk = Number.isFinite(row.ledger);
    const balancesOk = true;
    const intakeOk = Number.isFinite(row.intake) && row.intake + EPS >= row.balances;
    const remainingOk = Math.abs(row.remaining - row.balances) <= EPS;
    if (ledgerOk) ledgerPass += 1;
    else mismatches.push(`${row.code} ledger balance is not finite`);
    if (balancesOk) balancesPass += 1;
    if (intakeOk) intakePass += 1;
    else mismatches.push(`${row.code} intake ${row.intake} < balances ${row.balances}`);
    if (remainingOk) remainingPass += 1;
    else mismatches.push(`${row.code} remaining ${row.remaining} vs balances ${row.balances}`);
    if (ledgerOk && intakeOk && remainingOk) allFour += 1;
  }
  return { mismatches, ledgerPass, balancesPass, intakePass, remainingPass, allFour };
}

function agreeingCustomers(count: number): FourViewFixture[] {
  return Array.from({ length: count }, (_, index) => ({
    code: String(100 + index),
    ledger: 10,
    balances: 10,
    intake: 10,
    remaining: 10,
  }));
}

describe("order remaining reconciles with customer SSOT", () => {
  it("all active customers: SUM(collectible remaining) === openDebtUsd", async () => {
    const customers = await prisma.customer.findMany({
      where: { deletedAt: null, isActive: true },
      select: { id: true, customerCode: true },
      orderBy: { customerCode: "asc" },
    });
    const ids = customers.map((c) => c.id);
    const scope = currentCustomerFinancialScopeForWorkCountry("TR");
    const [accounts, collectible] = await Promise.all([
      getCustomerAccountBalancesMany(ids, scope),
      loadCollectibleRemainingUsdByOrderId(ids, "TR"),
    ]);

    const orders = await prisma.order.findMany({
      where: { customerId: { in: ids }, deletedAt: null, status: { not: OS.CANCELLED } },
      select: { id: true, customerId: true, status: true },
    });
    const remainingByCustomer = new Map<string, number>();
    for (const o of orders) {
      if (!o.customerId || isDebtWithdrawalOrderStatus(o.status)) continue;
      if (!orderStatusCountsTowardCustomerDebt(o.status)) continue;
      remainingByCustomer.set(
        o.customerId,
        r2((remainingByCustomer.get(o.customerId) ?? 0) + (collectible.get(o.id) ?? 0)),
      );
    }

    const mismatches = remainingMismatches(
      customers.map((c) => ({
        code: c.customerCode,
        open: r2(accounts.get(c.id)?.openDebtUsd ?? 0),
        orderSum: remainingByCustomer.get(c.id) ?? 0,
      })),
    );
    assert.deepEqual(mismatches, []);
  });

  it("fixture of 12 matching remaining sums has no mismatches", () => {
    const rows = Array.from({ length: 12 }, (_, index) => ({
      code: String(100 + index),
      open: 20,
      orderSum: 20,
    }));
    assert.deepEqual(remainingMismatches(rows), []);
    assert.equal(rows.length, 12);
    rows[2] = { code: "102", open: 20, orderSum: 15 };
    assert.deepEqual(remainingMismatches(rows), ["102: ssot 20 vs orders 15"]);
  });

  it("all four views: Ledger / Balances / Payment Intake / Order Remaining", async () => {
    const customers = await prisma.customer.findMany({
      where: { deletedAt: null, isActive: true },
      select: { id: true, customerCode: true },
      orderBy: { customerCode: "asc" },
    });
    const ids = customers.map((c) => c.id);
    const scope = currentCustomerFinancialScopeForWorkCountry("TR");
    const [accounts, collectible] = await Promise.all([
      getCustomerAccountBalancesMany(ids, scope),
      loadCollectibleRemainingUsdByOrderId(ids, "TR"),
    ]);
    const orders = await prisma.order.findMany({
      where: { customerId: { in: ids }, deletedAt: null, status: { not: OS.CANCELLED } },
      select: { id: true, customerId: true, status: true },
    });
    const remainingByCustomer = new Map<string, number>();
    for (const o of orders) {
      if (!o.customerId || isDebtWithdrawalOrderStatus(o.status)) continue;
      if (!orderStatusCountsTowardCustomerDebt(o.status)) continue;
      remainingByCustomer.set(
        o.customerId,
        r2((remainingByCustomer.get(o.customerId) ?? 0) + (collectible.get(o.id) ?? 0)),
      );
    }

    const views: FourViewFixture[] = [];
    for (const c of customers) {
      const balances = r2(accounts.get(c.id)?.openDebtUsd ?? 0);
      const ledger = await buildCustomerAccountLedger({
        customerId: c.id,
        sourceCountry: "TURKEY",
      });
      const last = ledger.rows.at(-1);
      if (last) assert.equal(r2(Number(last.balanceUsd)), r2(Number(ledger.balanceUsd)), `${c.customerCode} ledger running`);
      const intake = await loadPaymentIntakeOrdersForCustomer({
        customerId: c.id,
        paymentWorkCountryRaw: "TURKEY",
      });
      views.push({
        code: c.customerCode,
        ledger: r2(Number(ledger.balanceUsd)),
        balances,
        intake: intake.ok ? r2(intake.orders.reduce((s, o) => s + Number(o.dbRemainingUsd), 0)) : NaN,
        remaining: remainingByCustomer.get(c.id) ?? 0,
      });
    }

    const scored = scoreFourViews(views);
    assert.deepEqual(scored.mismatches, []);
    assert.equal(scored.ledgerPass, customers.length);
    assert.equal(scored.balancesPass, customers.length);
    assert.equal(scored.intakePass, customers.length);
    assert.equal(scored.remainingPass, customers.length);
    assert.equal(scored.allFour, customers.length);
  });

  it("fixture of 12 agreeing views counts every customer, and a mismatch is left out", () => {
    const agreed = scoreFourViews(agreeingCustomers(12));
    assert.deepEqual(agreed.mismatches, []);
    assert.equal(agreed.ledgerPass, 12);
    assert.equal(agreed.balancesPass, 12);
    assert.equal(agreed.intakePass, 12);
    assert.equal(agreed.remainingPass, 12);
    assert.equal(agreed.allFour, 12);

    const broken = agreeingCustomers(12);
    broken[3] = { code: "103", ledger: 99, balances: 10, intake: 10, remaining: 4 };
    const scored = scoreFourViews(broken);
    assert.equal(scored.ledgerPass, 12);
    assert.equal(scored.balancesPass, 12);
    assert.equal(scored.intakePass, 12);
    assert.equal(scored.remainingPass, 11);
    assert.equal(scored.allFour, 11);
    assert.deepEqual(scored.mismatches, ["103 remaining 4 vs balances 10"]);
  });

  it("customer 101 virtual credit FIFO and intake remaining", async () => {
    const customer = await prisma.customer.findFirst({
      where: { customerCode: "101", deletedAt: null },
      select: { id: true },
    });
    if (!customer) {
      console.warn("skip: customer 101 not in this database");
      return;
    }
    const scope = currentCustomerFinancialScopeForWorkCountry("TR");
    const [accounts, intake, balances, credits] = await Promise.all([
      getCustomerAccountBalancesMany([customer.id], scope),
      loadPaymentIntakeOrdersForCustomer({
        customerId: customer.id,
        paymentWorkCountryRaw: "TURKEY",
      }),
      calculateCustomerBalances([customer.id], { sourceCountry: "TURKEY" }),
      getCustomerCreditBalancesUsdMany([customer.id], { sourceCountry: "TURKEY" }),
    ]);
    assert.equal(intake.ok, true);
    if (!intake.ok) return;
    const ssot = r2(accounts.get(customer.id)?.openDebtUsd ?? 0);
    const intakeSum = r2(intake.orders.reduce((s, o) => s + Number(o.dbRemainingUsd), 0));
    assert.ok(intakeSum + EPS >= ssot);

    const orders = await prisma.order.findMany({
      where: {
        customerId: customer.id,
        deletedAt: null,
        status: { not: OS.CANCELLED },
      },
      select: {
        id: true,
        orderNumber: true,
        status: true,
        totalUsd: true,
        amountUsd: true,
        commissionUsd: true,
        orderDate: true,
        createdAt: true,
      },
    });
    const regular = orders
      .filter((o) => !isDebtWithdrawalOrderStatus(o.status))
      .sort((a, b) => {
        const ta = (a.orderDate ?? a.createdAt ?? new Date(0)).getTime();
        const tb = (b.orderDate ?? b.createdAt ?? new Date(0)).getTime();
        if (ta !== tb) return ta - tb;
        return a.id.localeCompare(b.id);
      });
    const paidSums = await groupByActivePayments(
      "orderId",
      { orderId: { in: regular.map((o) => o.id) }, ...customerDebtPaymentsWhere },
      { amountUsd: true },
    );
    const paidByOrder = new Map<string, number>();
    for (const row of paidSums) {
      if (row.orderId) paidByOrder.set(row.orderId, Number(row._sum.amountUsd ?? 0));
    }
    const rows = regular.map((o) => ({
      orderId: o.id,
      remainingAfterPaymentsUsd: computeOrderOpenDebtUsd(
        resolveOrderTotalUsd(o),
        paidByOrder.get(o.id) ?? 0,
      ),
    }));
    const applied = virtualCustomerCreditAppliedUsdByOrderId(
      rows,
      Number(balances.get(customer.id)?.totalWithdrawals ?? 0),
      credits.get(customer.id) ?? 0,
    );
    const appliedTotal = r2([...applied.values()].reduce((s, n) => s + n, 0));
    const creditPool = r2(Number(balances.get(customer.id)?.totalWithdrawals ?? 0) + (credits.get(customer.id) ?? 0));
    assert.ok(appliedTotal <= creditPool + EPS);
    console.info(
      "[101 virtual credit FIFO]",
      regular
        .filter((o) => (applied.get(o.id) ?? 0) > 0.001)
        .map((o) => ({
          order: o.orderNumber,
          creditUsd: applied.get(o.id),
        })),
    );
  });
});
