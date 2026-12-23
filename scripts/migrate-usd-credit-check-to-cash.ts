/**
 * USD credit / USD check → USD cash (PS).
 *
 * Dry run (default):
 *   node -r ./scripts/shims/register-server-only.cjs --import tsx scripts/migrate-usd-credit-check-to-cash.ts
 *
 * Apply after backup:
 *   node -r ./scripts/shims/register-server-only.cjs --import tsx scripts/migrate-usd-credit-check-to-cash.ts --apply
 */
import "dotenv/config";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { loadSimpleWeekFacts } from "../src/lib/flow-control/simple-cash-flow-load";
import {
  emptyBooks,
  projectWeek,
  roundMoney,
} from "../src/lib/flow-control/simple-cash-flow";
import { resolveCountryScopeFromCode } from "../src/lib/country-data-scope";
import { DEFAULT_WORK_COUNTRY } from "../src/lib/work-country";

const FORBIDDEN = ["CREDIT", "CREDIT_CARD", "CARD", "CHECK", "CHEQUE"] as const;
const APPLY = process.argv.includes("--apply");
const WEEK = "AH-154";

const prisma = new PrismaClient();

function money(n: unknown): number {
  const v = Number(n ?? 0);
  return Number.isFinite(v) ? Math.round(v * 10000) / 10000 : 0;
}

function isForbidden(method: string | null | undefined): boolean {
  const v = (method ?? "").trim().toUpperCase();
  return (FORBIDDEN as readonly string[]).includes(v);
}

function isUsd(currency: string | null | undefined): boolean {
  return (currency ?? "").trim().toUpperCase() === "USD";
}

function ilsNativeForBreakdown(
  row: {
    paymentMethod: string;
    amount: unknown;
    paidAmount: unknown;
    remainingAmount: unknown;
    order: {
      snapshotFinalDollarRate: unknown;
      payments: Array<{
        methodAllocations: Array<{ method: string; currency: string; sourceAmount: unknown; amountUsd: unknown }>;
      }>;
    };
  },
): { amount: number; paidAmount: number; remainingAmount: number | null; rate: number } {
  const rate = money(row.order.snapshotFinalDollarRate);
  const method = (row.paymentMethod ?? "").trim().toUpperCase();
  const ilsPaid = row.order.payments
    .flatMap((payment) => payment.methodAllocations)
    .filter((alloc) => !isUsd(alloc.currency) && (alloc.method ?? "").trim().toUpperCase() === method)
    .reduce((sum, alloc) => sum + money(alloc.sourceAmount), 0);
  if (ilsPaid > 0 && money(row.remainingAmount) <= 0.001) {
    return { amount: roundMoney(ilsPaid), paidAmount: roundMoney(ilsPaid), remainingAmount: 0, rate };
  }
  if (!(rate > 0)) throw new Error("Missing dollar rate for ILS planned conversion");
  return {
    amount: roundMoney(money(row.amount) * rate),
    paidAmount: roundMoney(money(row.paidAmount) * rate),
    remainingAmount: row.remainingAmount == null ? null : roundMoney(money(row.remainingAmount) * rate),
    rate,
  };
}

function stamp(): string {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

async function snapshotAh154() {
  const scope = resolveCountryScopeFromCode(DEFAULT_WORK_COUNTRY);
  const loaded = await loadSimpleWeekFacts([WEEK], scope, new Map());
  const facts = loaded.facts[0];
  if (!facts) return null;
  const projected = projectWeek(facts, emptyBooks());
  const intake = facts.intake;
  return {
    week: WEEK,
    intake: {
      CASH_USD: roundMoney(Number(intake.CASH_USD ?? 0)),
      BANK_TRANSFER_USD: roundMoney(Number(intake.BANK_TRANSFER_USD ?? 0)),
      CREDIT_CARD_USD: roundMoney(Number(intake.CREDIT_CARD_USD ?? 0)),
      CHECK_USD: roundMoney(Number(intake.CHECK_USD ?? 0)),
      OTHER_USD: roundMoney(Number(intake.OTHER_USD ?? 0)),
    },
    receipts: {
      receivedUsd: projected.receipts.receivedUsd,
      transferUsd: projected.receipts.transfer.usd,
      creditUsd: projected.receipts.credit.usd,
      checksUsd: projected.receipts.checks.usd,
    },
    books: {
      PS_USD: projected.books.PS_USD.closing,
      IL_USD: projected.books.IL_USD.closing,
    },
    totalUsdReceipts: roundMoney(
      Number(intake.CASH_USD ?? 0) +
        Number(intake.BANK_TRANSFER_USD ?? 0) +
        Number(intake.CREDIT_CARD_USD ?? 0) +
        Number(intake.CHECK_USD ?? 0) +
        Number(intake.OTHER_USD ?? 0),
    ),
  };
}

async function main() {
  const allocations = await prisma.paymentMethodAllocation.findMany({
    where: {
      currency: { equals: "USD", mode: "insensitive" },
      method: { in: [...FORBIDDEN] },
    },
    include: {
      payment: {
        select: {
          id: true,
          paymentCode: true,
          paymentNumber: true,
          customerId: true,
          orderId: true,
          weekCode: true,
          paymentDate: true,
          amountUsd: true,
          amountIls: true,
          currency: true,
          paymentMethod: true,
          usdPaymentMethod: true,
          ilsPaymentMethod: true,
          exchangeRate: true,
          commissionPercent: true,
          status: true,
          businessType: true,
        },
      },
    },
    orderBy: { createdAt: "asc" },
  });

  const paymentsByUsdMethod = await prisma.payment.findMany({
    where: {
      OR: [
        { usdPaymentMethod: { in: [...FORBIDDEN] } },
        {
          AND: [
            { paymentMethod: { in: [...FORBIDDEN] } },
            { amountUsd: { gt: 0 } },
            { OR: [{ amountIls: null }, { amountIls: { lte: 0 } }] },
          ],
        },
      ],
    },
    select: {
      id: true,
      paymentCode: true,
      paymentNumber: true,
      customerId: true,
      orderId: true,
      weekCode: true,
      paymentDate: true,
      amountUsd: true,
      amountIls: true,
      currency: true,
      paymentMethod: true,
      usdPaymentMethod: true,
      ilsPaymentMethod: true,
      exchangeRate: true,
      commissionPercent: true,
      status: true,
      businessType: true,
      methodAllocations: {
        select: { id: true, method: true, currency: true, sourceAmount: true, amountUsd: true },
      },
    },
    orderBy: { paymentNumber: "asc" },
  });

  const breakdowns = await prisma.orderPaymentBreakdown.findMany({
    where: {
      currency: { equals: "USD", mode: "insensitive" },
      paymentMethod: { in: [...FORBIDDEN] },
    },
    include: {
      order: {
        select: {
          id: true,
          orderNumber: true,
          customerId: true,
          weekCode: true,
          paymentMethod: true,
          totalUsd: true,
          snapshotFinalDollarRate: true,
          payments: {
            where: { status: "ACTIVE" },
            select: {
              methodAllocations: {
                select: { method: true, currency: true, sourceAmount: true, amountUsd: true },
              },
            },
          },
        },
      },
    },
    orderBy: { createdAt: "asc" },
  });

  const usdCheckPayments = paymentsByUsdMethod.filter(
    (p) => isForbidden(p.usdPaymentMethod) && (p.usdPaymentMethod ?? "").toUpperCase().includes("CHECK"),
  );
  const checks = usdCheckPayments.length
    ? await prisma.paymentCheck.findMany({
        where: { paymentId: { in: usdCheckPayments.map((p) => p.id) } },
      })
    : [];

  const customerIds = [
    ...new Set(
      [
        ...allocations.map((a) => a.payment.customerId),
        ...paymentsByUsdMethod.map((p) => p.customerId),
        ...breakdowns.map((b) => b.order.customerId),
      ].filter((id): id is string => Boolean(id)),
    ),
  ];
  const customers = customerIds.length
    ? await prisma.customer.findMany({
        where: { id: { in: customerIds } },
        select: { id: true, customerCode: true, displayName: true, balanceUsd: true },
      })
    : [];

  const cashWeek = await prisma.cashWeekFlow.findFirst({
    where: { weekCode: WEEK },
    select: {
      weekCode: true,
      countedCashUsd: true,
      countedCashIls: true,
      countedCreditIls: true,
      countedChecksIls: true,
      countedTransferIls: true,
    },
  });
  const dailyCounts = await prisma.cashDailyDrawerCount.findMany({
    where: { weekCode: WEEK },
    select: {
      countDate: true,
      cashUsd: true,
      cashIls: true,
      creditUsd: true,
      checksUsd: true,
      transferUsd: true,
      creditIls: true,
      checksIls: true,
    },
  });

  const ah154 = await snapshotAh154();
  const dir = join(process.cwd(), "backups", `usd-credit-check-${stamp()}`);
  mkdirSync(dir, { recursive: true });

  const backup = {
    createdAt: new Date().toISOString(),
    apply: APPLY,
    allocations,
    paymentsByUsdMethod,
    breakdowns,
    checks,
    customers,
    cashWeek,
    dailyCounts,
    ah154,
  };
  writeFileSync(join(dir, "backup.json"), JSON.stringify(backup, null, 2));

  const allocationUsd = allocations.reduce((sum, row) => sum + money(row.amountUsd), 0);
  const breakdownUsd = breakdowns.reduce((sum, row) => sum + money(row.amount), 0);

  const dryRun = {
    backupDir: dir,
    allocationCount: allocations.length,
    allocationUsd: roundMoney(allocationUsd),
    paymentHeaderCount: paymentsByUsdMethod.length,
    breakdownCount: breakdowns.length,
    breakdownUsd: roundMoney(breakdownUsd),
    checkCount: checks.length,
    customerCount: customers.length,
    ah154Before: ah154,
    cashWeek,
    dailyCounts,
    allocations: allocations.map((row) => ({
      allocationId: row.id,
      paymentId: row.paymentId,
      paymentCode: row.payment.paymentCode,
      paymentNumber: row.payment.paymentNumber,
      weekCode: row.payment.weekCode,
      customerId: row.payment.customerId,
      orderId: row.payment.orderId,
      status: row.payment.status,
      originalMethod: row.method,
      originalCurrency: row.currency,
      sourceAmount: money(row.sourceAmount),
      amountUsd: money(row.amountUsd),
      originalUsdPaymentMethod: row.payment.usdPaymentMethod,
      originalPaymentMethod: row.payment.paymentMethod,
      destinationMethod: "CASH",
      destinationCurrency: "USD",
      destinationBook: "PS",
    })),
    paymentsWithoutForbiddenAllocation: paymentsByUsdMethod
      .filter((p) => !p.methodAllocations.some((a) => isUsd(a.currency) && isForbidden(a.method)))
      .map((p) => ({
        paymentId: p.id,
        paymentCode: p.paymentCode,
        paymentNumber: p.paymentNumber,
        weekCode: p.weekCode,
        amountUsd: money(p.amountUsd),
        originalPaymentMethod: p.paymentMethod,
        originalUsdPaymentMethod: p.usdPaymentMethod,
        allocations: p.methodAllocations,
        destinationMethod: "CASH",
        destinationBook: "PS",
      })),
    breakdowns: breakdowns.map((row) => {
      const paidByUsdForbidden = row.order.payments.some((payment) =>
        payment.methodAllocations.some(
          (alloc) => isUsd(alloc.currency) && isForbidden(alloc.method) && money(alloc.amountUsd) > 0,
        ),
      );
      const rate = money(row.order.snapshotFinalDollarRate) || 3.6;
      if (paidByUsdForbidden) {
        return {
          breakdownId: row.id,
          orderId: row.orderId,
          orderNumber: row.order.orderNumber,
          weekCode: row.order.weekCode,
          originalMethod: row.paymentMethod,
          originalCurrency: row.currency,
          amount: money(row.amount),
          paidAmount: money(row.paidAmount),
          remainingAmount: money(row.remainingAmount),
          destinationMethod: "CASH",
          destinationCurrency: "USD",
          destinationAmount: money(row.amount),
        };
      }
      return {
        breakdownId: row.id,
        orderId: row.orderId,
        orderNumber: row.order.orderNumber,
        weekCode: row.order.weekCode,
        originalMethod: row.paymentMethod,
        originalCurrency: row.currency,
        amount: money(row.amount),
        paidAmount: money(row.paidAmount),
        remainingAmount: money(row.remainingAmount),
        destinationMethod: (row.paymentMethod ?? "").toUpperCase().includes("CHECK") ? "CHECK" : "CREDIT",
        destinationCurrency: "ILS",
        destinationAmount: ilsNativeForBreakdown(row).amount,
        rate,
      };
    }),
    checks: checks.map((row) => ({
      checkId: row.id,
      paymentId: row.paymentId,
      checkNumber: row.checkNumber,
      amount: money(row.amount),
      status: row.status,
    })),
    customers: customers.map((c) => ({
      id: c.id,
      customerCode: c.customerCode,
      displayName: c.displayName,
      balanceUsd: money(c.balanceUsd),
    })),
  };
  writeFileSync(join(dir, "dry-run.json"), JSON.stringify(dryRun, null, 2));
  console.log(JSON.stringify(dryRun, null, 2));

  if (!APPLY) {
    console.log("DRY_RUN_ONLY");
    return;
  }

  const result = await prisma.$transaction(async (tx) => {
    const allocationUpdate = await tx.paymentMethodAllocation.updateMany({
      where: {
        currency: { equals: "USD", mode: "insensitive" },
        method: { in: [...FORBIDDEN] },
      },
      data: { method: "CASH" },
    });

    const usdMethodUpdate = await tx.payment.updateMany({
      where: { usdPaymentMethod: { in: [...FORBIDDEN] } },
      data: { usdPaymentMethod: "CASH" },
    });

    const headerOnly = paymentsByUsdMethod.filter((p) => {
      const usdForbidden = isForbidden(p.usdPaymentMethod) || (isForbidden(p.paymentMethod) && money(p.amountUsd) > 0);
      const ilsSide = money(p.amountIls) > 0 || Boolean(p.ilsPaymentMethod);
      return usdForbidden && !ilsSide;
    });
    let paymentMethodUpdate = 0;
    for (const payment of headerOnly) {
      if (!isForbidden(payment.paymentMethod) && payment.paymentMethod !== "CASH") continue;
      await tx.payment.update({
        where: { id: payment.id },
        data: { paymentMethod: "CASH", usdPaymentMethod: "CASH" },
      });
      paymentMethodUpdate += 1;
    }

    let breakdownUpdate = 0;
    for (const row of breakdowns) {
      const paidByUsdForbidden = row.order.payments.some((payment) =>
        payment.methodAllocations.some(
          (alloc) => isUsd(alloc.currency) && isForbidden(alloc.method) && money(alloc.amountUsd) > 0,
        ),
      );
      if (paidByUsdForbidden) {
        await tx.orderPaymentBreakdown.update({
          where: { id: row.id },
          data: { paymentMethod: "CASH", currency: "USD" },
        });
      } else {
        const ils = ilsNativeForBreakdown(row);
        await tx.orderPaymentBreakdown.update({
          where: { id: row.id },
          data: {
            currency: "ILS",
            amount: ils.amount,
            paidAmount: ils.paidAmount,
            remainingAmount: ils.remainingAmount,
          },
        });
      }
      breakdownUpdate += 1;
    }

    const leftoverAlloc = await tx.paymentMethodAllocation.count({
      where: {
        currency: { equals: "USD", mode: "insensitive" },
        method: { in: [...FORBIDDEN] },
      },
    });
    const leftoverUsdMethod = await tx.payment.count({
      where: { usdPaymentMethod: { in: [...FORBIDDEN] } },
    });
    const leftoverBreakdown = await tx.orderPaymentBreakdown.count({
      where: {
        currency: { equals: "USD", mode: "insensitive" },
        paymentMethod: { in: [...FORBIDDEN] },
      },
    });
    if (leftoverAlloc || leftoverUsdMethod || leftoverBreakdown) {
      throw new Error(
        `Migration leftover forbidden methods: alloc=${leftoverAlloc} usdMethod=${leftoverUsdMethod} breakdown=${leftoverBreakdown}`,
      );
    }

    return {
      allocationUpdate: allocationUpdate.count,
      usdMethodUpdate: usdMethodUpdate.count,
      paymentMethodUpdate,
      breakdownUpdate,
    };
  });

  const customersAfter = customerIds.length
    ? await prisma.customer.findMany({
        where: { id: { in: customerIds } },
        select: { id: true, customerCode: true, balanceUsd: true },
      })
    : [];
  const ah154After = await snapshotAh154();
  const after = {
    result,
    customersAfter: customersAfter.map((c) => ({
      id: c.id,
      customerCode: c.customerCode,
      balanceUsd: money(c.balanceUsd),
    })),
    ah154After,
  };
  writeFileSync(join(dir, "after.json"), JSON.stringify(after, null, 2));
  console.log(JSON.stringify(after, null, 2));
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
