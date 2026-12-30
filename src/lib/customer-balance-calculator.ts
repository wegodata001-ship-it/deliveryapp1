import { Prisma, type OrderSourceCountry } from "@prisma/client";
import {
  isDebtWithdrawalOrderStatus,
  orderBeforeCommissionUsd,
} from "@/lib/debt-withdrawal-order";
import { prisma } from "@/lib/prisma";
import { findActiveCustomerPayments } from "@/lib/payment-record-status";
import { paymentRecordUsdEquivalent as paymentUsd } from "@/lib/payment-usd-equivalent";
import { workCountryFromOrderSourceCountry } from "@/lib/work-country";
import { CountryScopeError } from "@/lib/country-data-scope";
import { recordWeekOnOrBeforeSelected } from "@/lib/ah-week-slice";
import {
  customerDebtPaymentsWhere,
} from "@/lib/payment-adjustment-fee";
import {
  paymentCountsTowardCustomerDebt,
  resolveCustomerDebtOrderStatuses,
} from "@/lib/customer-debt-order-status";

export type CustomerBalanceScope = {
  from?: Date | null;
  to?: Date | null;
  sourceCountry?: OrderSourceCountry | null;
  /** כשמוגדר — רשומות עם weekCode מאוחר מהשבוע הזה לא נכללות */
  weekCode?: string | null;
  /** כשמוגדר — רק הזמנות בסטטוסים אלה נספרות בחיוב/משיכה */
  orderStatuses?: string[] | null;
  metrics?: {
    onQuery?: (kind: "orders" | "payments", ms: number) => void;
    onTransform?: (kind: "orders" | "payments", ms: number) => void;
  };
};

export type CustomerBalanceCalculation = {
  customerId: string;
  ordersCount: number;
  /** Σ amountUsd — הזמנות רגילות בלבד */
  totalOrdersBeforeCommission: Prisma.Decimal;
  /** Σ totalUsd (אחרי עמלה) — הזמנות רגילות בלבד */
  totalOrders: Prisma.Decimal;
  /** Σ משיכה מקוד (DEBT_WITHDRAWAL) */
  totalWithdrawals: Prisma.Decimal;
  totalPayments: Prisma.Decimal;
  balance: Prisma.Decimal;
};

function dateWhere(field: "orderDate" | "paymentDate", scope: CustomerBalanceScope) {
  const range =
    scope.from || scope.to
      ? {
          ...(scope.from ? { gte: scope.from } : {}),
          ...(scope.to ? { lte: scope.to } : {}),
        }
      : undefined;
  return range ? { [field]: range } : {};
}

function orderUsd(o: {
  totalUsd: Prisma.Decimal | null;
  amountUsd: Prisma.Decimal | null;
  commissionUsd: Prisma.Decimal | null;
}): Prisma.Decimal {
  if (o.totalUsd) return o.totalUsd;
  return (o.amountUsd ?? new Prisma.Decimal(0)).add(o.commissionUsd ?? new Prisma.Decimal(0));
}

function withdrawalUsd(o: {
  debtWithdrawalUsd: Prisma.Decimal | null;
  totalUsd: Prisma.Decimal | null;
  amountUsd: Prisma.Decimal | null;
  commissionUsd: Prisma.Decimal | null;
}): Prisma.Decimal {
  if (o.debtWithdrawalUsd && o.debtWithdrawalUsd.gt(0)) return o.debtWithdrawalUsd;
  return orderUsd(o);
}

export async function calculateCustomerBalances(
  customerIds: string[],
  scope: CustomerBalanceScope = {},
): Promise<Map<string, CustomerBalanceCalculation>> {
  const ids = Array.from(new Set(customerIds.map((id) => id.trim()).filter(Boolean)));
  const out = new Map<string, CustomerBalanceCalculation>();
  for (const id of ids) {
    out.set(id, {
      customerId: id,
      ordersCount: 0,
      totalOrdersBeforeCommission: new Prisma.Decimal(0),
      totalOrders: new Prisma.Decimal(0),
      totalWithdrawals: new Prisma.Decimal(0),
      totalPayments: new Prisma.Decimal(0),
      balance: new Prisma.Decimal(0),
    });
  }
  if (ids.length === 0) return out;

  if (!scope.sourceCountry) {
    throw new CountryScopeError("חישוב יתרת לקוח דורש מדינה");
  }
  const wc = workCountryFromOrderSourceCountry(scope.sourceCountry);

  const debtStatuses = resolveCustomerDebtOrderStatuses(scope.orderStatuses);
  const orderWhere = {
    customerId: { in: ids },
    deletedAt: null,
    status: { in: debtStatuses },
    ...dateWhere("orderDate", scope),
    sourceCountry: scope.sourceCountry,
    countryCode: wc,
  } satisfies Prisma.OrderWhereInput;

  const paymentDateFilter = dateWhere("paymentDate", scope);
  const paymentBaseWhere = {
    customerId: { in: ids },
    ...(paymentDateFilter ?? {}),
    countryCode: wc,
    ...customerDebtPaymentsWhere,
  } satisfies Prisma.PaymentWhereInput;

  const [orders, payments] = await Promise.all([
    (async () => {
      const t0 = Date.now();
      try {
        return await prisma.order.findMany({
          where: orderWhere,
          select: {
            customerId: true,
            status: true,
            weekCode: true,
            totalUsd: true,
            amountUsd: true,
            commissionUsd: true,
            debtWithdrawalUsd: true,
          },
        });
      } finally {
        scope.metrics?.onQuery?.("orders", Date.now() - t0);
      }
    })(),
    (async () => {
      const t0 = Date.now();
      try {
        return await findActiveCustomerPayments({
          where: paymentBaseWhere,
          select: {
            customerId: true,
            amountUsd: true,
            amountIls: true,
            exchangeRate: true,
            weekCode: true,
            orderId: true,
            order: { select: { status: true, deletedAt: true } },
          },
        });
      } finally {
        scope.metrics?.onQuery?.("payments", Date.now() - t0);
      }
    })(),
  ]);

  const ordersTransformT0 = Date.now();
  for (const o of orders) {
    if (!o.customerId) continue;
    if (!recordWeekOnOrBeforeSelected(o.weekCode, scope.weekCode)) continue;
    const row = out.get(o.customerId);
    if (!row) continue;
    if (isDebtWithdrawalOrderStatus(o.status)) {
      row.totalWithdrawals = row.totalWithdrawals.add(withdrawalUsd(o));
    } else {
      row.ordersCount += 1;
      row.totalOrdersBeforeCommission = row.totalOrdersBeforeCommission.add(
        new Prisma.Decimal(orderBeforeCommissionUsd(o).toFixed(4)),
      );
      row.totalOrders = row.totalOrders.add(orderUsd(o));
    }
  }
  scope.metrics?.onTransform?.("orders", Date.now() - ordersTransformT0);

  const paymentsTransformT0 = Date.now();
  for (const p of payments) {
    if (!p.customerId) continue;
    if (!recordWeekOnOrBeforeSelected(p.weekCode, scope.weekCode)) continue;
    const row = out.get(p.customerId);
    if (!row) continue;
    if (
      !paymentCountsTowardCustomerDebt({
        orderId: p.orderId,
        orderStatus: p.order?.status ?? null,
        orderDeletedAt: p.order?.deletedAt ?? null,
        allowedStatuses: debtStatuses,
      })
    ) {
      continue;
    }
    row.totalPayments = row.totalPayments.add(paymentUsd(p));
  }
  scope.metrics?.onTransform?.("payments", Date.now() - paymentsTransformT0);

  for (const row of out.values()) {
    row.balance = row.totalOrders.sub(row.totalWithdrawals).sub(row.totalPayments);
  }

  return out;
}

export async function calculateCustomerBalance(
  customerId: string,
  scope: CustomerBalanceScope = {},
): Promise<CustomerBalanceCalculation> {
  const id = customerId.trim();
  const map = await calculateCustomerBalances(id ? [id] : [], scope);
  return (
    map.get(id) ?? {
      customerId: id,
      ordersCount: 0,
      totalOrdersBeforeCommission: new Prisma.Decimal(0),
      totalOrders: new Prisma.Decimal(0),
      totalWithdrawals: new Prisma.Decimal(0),
      totalPayments: new Prisma.Decimal(0),
      balance: new Prisma.Decimal(0),
    }
  );
}
