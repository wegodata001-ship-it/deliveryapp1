import { PaymentMethod, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { calculateCustomerBalances } from "@/lib/customer-balance-calculator";
import { getCustomerAccountBalancesMany } from "@/lib/customer-account-balances";
import {
  currentCustomerFinancialScope,
  historicalCustomerFinancialScope,
} from "@/lib/customer-financial-scope";
import { primaryCustomerDisplayName } from "@/lib/customer-names";
import { isDebtWithdrawalOrderStatus, orderCustomerCreditUsd } from "@/lib/debt-withdrawal-order";
import { orderStatusCountsTowardCustomerDebt } from "@/lib/customer-debt-order-status";
import { normalizeOrderSourceCountry } from "@/lib/order-countries";
import { workCountryFromOrderSourceCountry } from "@/lib/work-country";
import { endOfLocalDay, parseLocalDate } from "@/lib/work-week";

/** פילטרים משותפים ל־KPI דוחות + דוח יתרות לקוחות + ייצוא */
export type CustomerBalancesReportFilters = {
  dateFrom?: string;
  dateTo?: string;
  customerId?: string;
  status?: string;
  paymentMethod?: string;
  workWeek?: string;
  /** TURKEY | CHINA | UAE — כמו Order.sourceCountry */
  sourceCountry?: string;
};

export type CustomerBalanceReportRow = {
  customerId: string | null;
  label: string;
  customerCode: string | null;
  expected: Prisma.Decimal;
  received: Prisma.Decimal;
  remaining: Prisma.Decimal;
  remainingUsd: Prisma.Decimal;
  /** תווית לייצוא */
  paymentStatus: string;
};

function dateRange(filters: CustomerBalancesReportFilters) {
  const from = filters.dateFrom?.trim() ? parseLocalDate(filters.dateFrom.trim()) : new Date(2000, 0, 1);
  const to = filters.dateTo?.trim() ? endOfLocalDay(filters.dateTo.trim()) : new Date(2999, 11, 31, 23, 59, 59, 999);
  return { from, to };
}

/** תנאי Prisma זהים לחישוב דוח יתרות לקוחות (הזמנות + תשלומים קשורים) */
export function getCustomerBalancesReportWhereClauses(filters: CustomerBalancesReportFilters): {
  from: Date;
  to: Date;
  orderWhere: Prisma.OrderWhereInput;
  paymentWhereLinked: Prisma.PaymentWhereInput;
} {
  const { from, to } = dateRange(filters);
  const countryEnum = filters.sourceCountry?.trim()
    ? normalizeOrderSourceCountry(filters.sourceCountry.trim())
    : null;

  const wc = countryEnum ? workCountryFromOrderSourceCountry(countryEnum) : null;

  const orderWhere: Prisma.OrderWhereInput = {
    deletedAt: null,
    orderDate: { gte: from, lte: to },
    ...(filters.customerId ? { customerId: filters.customerId } : {}),
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.workWeek ? { weekCode: filters.workWeek } : {}),
    ...(countryEnum ? { sourceCountry: countryEnum, countryCode: wc! } : {}),
  };

  const paymentWhereLinked: Prisma.PaymentWhereInput = {
    isPaid: true,
    orderId: { not: null },
    order: { deletedAt: null, status: { in: ["COMPLETED", "DEBT_WITHDRAWAL"] } },
    paymentDate: { gte: from, lte: to },
    ...(filters.customerId ? { customerId: filters.customerId } : {}),
    ...(filters.workWeek ? { weekCode: filters.workWeek } : {}),
    ...(filters.paymentMethod ? { paymentMethod: filters.paymentMethod as PaymentMethod } : {}),
    ...(wc ? { countryCode: wc } : {}),
  };

  return { from, to, orderWhere, paymentWhereLinked };
}

function paymentIls(p: {
  totalIlsWithVat: Prisma.Decimal | null;
  amountIls: Prisma.Decimal | null;
  amountUsd: Prisma.Decimal | null;
  exchangeRate: Prisma.Decimal | null;
}): Prisma.Decimal {
  if (p.totalIlsWithVat) return p.totalIlsWithVat;
  if (p.amountIls) return p.amountIls;
  if (p.amountUsd && p.exchangeRate) return p.amountUsd.mul(p.exchangeRate);
  return new Prisma.Decimal(0);
}

function orderUsd(o: {
  totalUsd: Prisma.Decimal | null;
  amountUsd: Prisma.Decimal | null;
  commissionUsd: Prisma.Decimal | null;
}): Prisma.Decimal {
  return (o.totalUsd ?? (o.amountUsd ?? new Prisma.Decimal(0)).add(o.commissionUsd ?? new Prisma.Decimal(0))) as Prisma.Decimal;
}

function paymentUsd(p: { amountUsd: Prisma.Decimal | null }): Prisma.Decimal {
  return p.amountUsd ?? new Prisma.Decimal(0);
}

function orderIls(o: { totalIlsWithVat: Prisma.Decimal | null; totalIls: Prisma.Decimal | null }): Prisma.Decimal {
  return (o.totalIlsWithVat ?? o.totalIls ?? new Prisma.Decimal(0)) as Prisma.Decimal;
}

function autoPayStatus(expected: Prisma.Decimal, received: Prisma.Decimal): "NOT_PAID" | "PARTIAL" | "PAID" {
  if (expected.lte(new Prisma.Decimal("0.01"))) return "PAID";
  if (received.lte(new Prisma.Decimal("0.01"))) return "NOT_PAID";
  if (received.lt(expected.sub(new Prisma.Decimal("0.01")))) return "PARTIAL";
  return "PAID";
}

function paymentStatusLabel(debtUsd: Prisma.Decimal): string {
  const u = Number(debtUsd.toFixed(2));
  if (u > 0.01) return "חוב פתוח";
  if (u < -0.01) return "יתרת זכות";
  return "מאוזן";
}

/**
 * מקור אמת יחיד: כל הלקוחות הפעילים + יתרה (הזמנות בטווח − תשלומים בטווח),
 * כולל לקוחות עם יתרה 0; הזמנות ללא customerId (שורה סינתטית).
 */
export async function getCustomerBalancesReport(filters: CustomerBalancesReportFilters): Promise<{
  rows: CustomerBalanceReportRow[];
  /** סכום יתרות חיוביות בלבד — חייב להתאים לסכום עמודת "יתרה" בדוח */
  totalDebt: Prisma.Decimal;
  totalExpectedOnRows: Prisma.Decimal;
  totalReceivedOnRows: Prisma.Decimal;
}> {
  const { from, to, orderWhere, paymentWhereLinked } = getCustomerBalancesReportWhereClauses(filters);

  const countryEnum = filters.sourceCountry?.trim()
    ? normalizeOrderSourceCountry(filters.sourceCountry.trim())
    : null;
  if (!countryEnum) throw new Error("דוח יתרות לקוחות דורש מדינה");
  const orphanOrderWhere: Prisma.OrderWhereInput = {
    ...orderWhere,
    customerId: null,
  };
  const [customers, orphanOrders] = await Promise.all([
    prisma.customer.findMany({
      where: {
        deletedAt: null,
        isActive: true,
        ...(filters.customerId ? { id: filters.customerId } : {}),
        countryCode: workCountryFromOrderSourceCountry(countryEnum),
      },
      orderBy: { displayName: "asc" },
      select: {
        id: true,
        displayName: true,
        nameAr: true,
        nameEn: true,
        nameHe: true,
        customerCode: true,
        orders: {
          where: orderWhere,
          select: {
            status: true,
            debtWithdrawalUsd: true,
            totalIlsWithVat: true,
            totalIls: true,
            totalUsd: true,
            amountUsd: true,
            commissionUsd: true,
            exchangeRate: true,
            usdRateUsed: true,
            snapshotFinalDollarRate: true,
          },
        },
        payments: {
          where: paymentWhereLinked,
          select: { totalIlsWithVat: true, amountIls: true, amountUsd: true, exchangeRate: true },
        },
      },
    }),
    prisma.order.findMany({
      where: orphanOrderWhere,
      select: {
        id: true,
        status: true,
        debtWithdrawalUsd: true,
        totalIlsWithVat: true,
        totalIls: true,
        totalUsd: true,
        amountUsd: true,
        commissionUsd: true,
        exchangeRate: true,
        usdRateUsed: true,
        snapshotFinalDollarRate: true,
      },
    }),
  ]);
  const customerIds = customers.map((c) => c.id);
  const toYmd = filters.dateTo?.trim() || "";
  const fromYmd = filters.dateFrom?.trim() || "";
  const looksUnbounded = !toYmd || (to && to.getFullYear() >= 2900);
  const [accountsByCustomer, sharedBalances] = await Promise.all([
    getCustomerAccountBalancesMany(
      customerIds,
      looksUnbounded
        ? currentCustomerFinancialScope(countryEnum)
        : historicalCustomerFinancialScope({
            cutoffYmd: toYmd,
            fromYmd: fromYmd || null,
            sourceCountry: countryEnum,
          }),
    ),
    calculateCustomerBalances(customerIds, {
      from,
      to,
      sourceCountry: countryEnum,
    }),
  ]);

  const rows: CustomerBalanceReportRow[] = [];

  for (const c of customers) {
    const shared = sharedBalances.get(c.id);
    let expected = new Prisma.Decimal(0);
    let expectedUsd = shared?.totalOrders ?? new Prisma.Decimal(0);
    let withdrawalReceived = new Prisma.Decimal(0);
    let withdrawalReceivedUsd = new Prisma.Decimal(0);
    for (const o of c.orders) {
      if (!orderStatusCountsTowardCustomerDebt(o.status)) continue;
      if (isDebtWithdrawalOrderStatus(o.status)) {
        const creditUsd = orderCustomerCreditUsd(o);
        if (creditUsd > 0) {
          withdrawalReceivedUsd = withdrawalReceivedUsd.add(new Prisma.Decimal(creditUsd.toFixed(4)));
          const rate = o.exchangeRate ?? o.snapshotFinalDollarRate ?? o.usdRateUsed;
          if (rate) {
            withdrawalReceived = withdrawalReceived.add(
              new Prisma.Decimal(creditUsd).mul(rate).toDecimalPlaces(2, 4),
            );
          }
        }
        continue;
      }
      expected = expected.add(orderIls(o));
      if (!shared) expectedUsd = expectedUsd.add(orderUsd(o));
    }
    const received = c.payments
      .reduce((sum, p) => sum.add(paymentIls(p)), new Prisma.Decimal(0))
      .add(withdrawalReceived);
    const remaining = expected.sub(received);
    const receivedUsd = shared
      ? shared.totalPayments.add(shared.totalWithdrawals)
      : c.payments
          .reduce((sum, p) => sum.add(paymentUsd(p)), new Prisma.Decimal(0))
          .add(withdrawalReceivedUsd);
    const accounts = accountsByCustomer.get(c.id);
    const remainingUsd = accounts
      ? new Prisma.Decimal(accounts.openDebtUsd.toFixed(2))
      : (shared?.balance ?? expectedUsd.sub(receivedUsd));
    if (c.customerCode === "90006") {
      console.info("[getCustomerBalancesReport.balance]", {
        customerId: c.id,
        customerCode: c.customerCode,
        sourceCountry: countryEnum ?? null,
        fromYmd: filters.dateFrom || null,
        toYmd: filters.dateTo || null,
        ordersCount: shared?.ordersCount ?? c.orders.filter((o) => o.status === "COMPLETED").length,
        ordersTotal: expectedUsd.toFixed(2),
        withdrawalsTotal: (shared?.totalWithdrawals ?? withdrawalReceivedUsd).toFixed(2),
        paymentsTotal: (shared?.totalPayments ?? receivedUsd).toFixed(2),
        balance: remainingUsd.toFixed(2),
      });
    }
    const debtUsdDisplay = remainingUsd.gt(0) ? remainingUsd : new Prisma.Decimal(0);
    const paymentStatus = paymentStatusLabel(debtUsdDisplay);

    rows.push({
      customerId: c.id,
      label: primaryCustomerDisplayName({
        nameAr: c.nameAr,
        nameEn: c.nameEn,
        nameHe: c.nameHe,
        displayName: c.displayName,
      }),
      customerCode: c.customerCode,
      expected,
      received,
      remaining,
      remainingUsd,
      paymentStatus,
    });
  }

  if (orphanOrders.length > 0) {
    const ids = orphanOrders.map((o) => o.id);
    const orphanPayments = await prisma.payment.findMany({
      where: {
        ...paymentWhereLinked,
        orderId: { in: ids },
      },
      select: { totalIlsWithVat: true, amountIls: true, amountUsd: true, exchangeRate: true },
    });

    let expectedOrphan = new Prisma.Decimal(0);
    let expectedOrphanUsd = new Prisma.Decimal(0);
    let withdrawalOrphanIls = new Prisma.Decimal(0);
    let withdrawalOrphanUsd = new Prisma.Decimal(0);
    for (const o of orphanOrders) {
      if (!orderStatusCountsTowardCustomerDebt(o.status)) continue;
      if (isDebtWithdrawalOrderStatus(o.status)) {
        const creditUsd = orderCustomerCreditUsd(o);
        if (creditUsd > 0) {
          withdrawalOrphanUsd = withdrawalOrphanUsd.add(new Prisma.Decimal(creditUsd.toFixed(4)));
          const rate = o.exchangeRate ?? o.snapshotFinalDollarRate ?? o.usdRateUsed;
          if (rate) {
            withdrawalOrphanIls = withdrawalOrphanIls.add(
              new Prisma.Decimal(creditUsd).mul(rate).toDecimalPlaces(2, 4),
            );
          }
        }
        continue;
      }
      expectedOrphan = expectedOrphan.add(orderIls(o));
      expectedOrphanUsd = expectedOrphanUsd.add(orderUsd(o));
    }
    const receivedOrphan = orphanPayments
      .reduce((s, p) => s.add(paymentIls(p)), new Prisma.Decimal(0))
      .add(withdrawalOrphanIls);
    const remainingOrphan = expectedOrphan.sub(receivedOrphan);
    const receivedOrphanUsd = orphanPayments
      .reduce((s, p) => s.add(paymentUsd(p)), new Prisma.Decimal(0))
      .add(withdrawalOrphanUsd);
    const remainingOrphanUsd = expectedOrphanUsd.sub(receivedOrphanUsd);
    const debtOrphanUsd = remainingOrphanUsd.gt(0) ? remainingOrphanUsd : new Prisma.Decimal(0);
    const paymentStatusOrphan = paymentStatusLabel(debtOrphanUsd);
    rows.push({
      customerId: null,
      label: "הזמנות ללא שיוך לקוח",
      customerCode: null,
      expected: expectedOrphan,
      received: receivedOrphan,
      remaining: remainingOrphan,
      remainingUsd: remainingOrphanUsd,
      paymentStatus: paymentStatusOrphan,
    });
  }

  const totalDebt = rows.reduce((s, r) => s.add(r.remaining), new Prisma.Decimal(0));
  const totalExpectedOnRows = rows.reduce((s, r) => s.add(r.expected), new Prisma.Decimal(0));
  const totalReceivedOnRows = rows.reduce((s, r) => s.add(r.received), new Prisma.Decimal(0));


  return {
    rows,
    totalDebt,
    totalExpectedOnRows,
    totalReceivedOnRows,
  };
}
