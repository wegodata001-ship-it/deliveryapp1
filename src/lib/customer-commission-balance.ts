/**
 * SSOT — יתרת עמלות ללקוח (חיובי / שלילי / אפס).
 * סכום commissionUsd מהזמנות + תנועות עמלה עצמאיות (עודף→עמלות וכו').
 * תנועות fee_adjustment_negative (legacy) — כבר משוקפות ב-commissionUsd; לא מכפילים.
 * תנועות commission_pool_debit (חדש) — מקוזזות מיתרת העמלה בלבד; כלולות בסכום.
 */
import { prisma } from "@/lib/prisma";
import type { CustomerBalanceScope } from "@/lib/customer-balance-calculator";
import { activePaidPaymentWhere } from "@/lib/payment-record-status-shared";
import { computeOrderOpenDebtUsd, roundOrderMoney2 } from "@/lib/order-remaining-debt";
import { computeCommissionResetPreviewNumbers } from "@/lib/customer-commission-reset-preview";
import { isLegacyCommissionOrderMutationFee } from "@/lib/customer-commission-balance-shared";
import { OrderStatus as OS } from "@prisma/client";
import { recordWeekOnOrBeforeSelected } from "@/lib/ah-week-slice";
import {
  commissionCountryScope,
  commissionFeeBusinessDateWhere,
  commissionFeeCountryWhere,
  feeBelongsToCancelledOrder,
} from "@/lib/customer-commission-scope";

function commissionDateFilter(scope: CustomerBalanceScope = {}): { gte?: Date; lte?: Date } | undefined {
  if (!scope.from && !scope.to) return undefined;
  return {
    ...(scope.from ? { gte: scope.from } : {}),
    ...(scope.to ? { lte: scope.to } : {}),
  };
}

export type CustomerOpenDebtOrderRow = {
  orderId: string;
  orderNumber: string;
  remainingUsd: number;
  commissionUsd: number;
  orderDateYmd: string;
};

export type CustomerCommissionResetPreview = {
  customerId: string;
  openDebtUsd: number;
  commissionBalanceUsd: number;
  resetUsd: number;
  commissionAfterUsd: number;
  orders: CustomerOpenDebtOrderRow[];
};

const EPS = 0.01;

export { computeCommissionResetPreviewNumbers } from "@/lib/customer-commission-reset-preview";

export async function getCustomerCommissionBalanceUsd(
  customerId: string,
  scope: CustomerBalanceScope = {},
): Promise<number> {
  const cid = customerId.trim();
  if (!cid) return 0;
  if (!scope.sourceCountry) throw new Error("חישוב יתרת עמלות דורש מדינה");
  const many = await getCustomerCommissionBalancesUsdMany([cid], scope);
  return many.get(cid) ?? 0;
}

export async function getCustomerCommissionBalancesUsdMany(
  customerIds: string[],
  scope: CustomerBalanceScope = {},
): Promise<Map<string, number>> {
  const ids = Array.from(new Set(customerIds.map((id) => id.trim()).filter(Boolean)));
  const out = new Map<string, number>();
  for (const id of ids) out.set(id, 0);
  if (ids.length === 0) return out;

  if (!scope.sourceCountry) throw new Error("חישוב יתרת עמלות דורש מדינה");
  const commissionCountry = commissionCountryScope(scope.sourceCountry).workCountry;
  const dateFilter = commissionDateFilter(scope);
  const weekCode = scope.weekCode?.trim() || null;
  const [orderAggs, feeRows] = await Promise.all([
    weekCode
      ? prisma.order.findMany({
          where: {
            customerId: { in: ids },
            deletedAt: null,
            status: { not: "CANCELLED" },
            countryCode: commissionCountry,
            ...(dateFilter ? { orderDate: dateFilter } : {}),
          },
          select: { customerId: true, commissionUsd: true, weekCode: true },
        })
      : prisma.order.groupBy({
          by: ["customerId"],
          where: {
            customerId: { in: ids },
            deletedAt: null,
            status: { not: "CANCELLED" },
            countryCode: commissionCountry,
            ...(dateFilter ? { orderDate: dateFilter } : {}),
          },
          _sum: { commissionUsd: true },
        }),
    prisma.paymentAdjustmentFee.findMany({
      where: {
        customerId: { in: ids },
        status: { not: "CANCELLED" },
        AND: [
          commissionFeeCountryWhere(scope.sourceCountry),
          commissionFeeBusinessDateWhere(scope),
        ],
      },
      select: {
        customerId: true,
        amountUsd: true,
        userChoice: true,
        orderId: true,
        order: { select: { status: true, weekCode: true } },
        payment: { select: { weekCode: true } },
      },
    }),
  ]);

  if (weekCode) {
    for (const row of orderAggs as Array<{ customerId: string | null; commissionUsd: unknown; weekCode: string | null }>) {
      if (!recordWeekOnOrBeforeSelected(row.weekCode, weekCode)) continue;
      const cid = row.customerId?.trim();
      if (!cid) continue;
      out.set(cid, (out.get(cid) ?? 0) + Number(row.commissionUsd ?? 0));
    }
  } else {
    for (const row of orderAggs as Array<{ customerId: string | null; _sum: { commissionUsd: unknown } }>) {
      const cid = row.customerId?.trim();
      if (!cid) continue;
      out.set(cid, Number(row._sum.commissionUsd ?? 0));
    }
  }
  for (const row of feeRows) {
    if (isLegacyCommissionOrderMutationFee(row.userChoice)) continue;
    if (feeBelongsToCancelledOrder(row.order?.status)) continue;
    if (!recordWeekOnOrBeforeSelected(row.payment?.weekCode ?? row.order?.weekCode, weekCode)) continue;
    const cid = row.customerId?.trim();
    if (!cid) continue;
    out.set(cid, (out.get(cid) ?? 0) + Number(row.amountUsd ?? 0));
  }
  for (const [id, value] of out) {
    out.set(id, roundOrderMoney2(value));
  }
  return out;
}

export async function loadCustomerOpenDebtOrdersFifo(
  customerId: string,
  workCountry?: string | null,
): Promise<CustomerOpenDebtOrderRow[]> {
  const cid = customerId.trim();
  if (!cid) return [];
  const { requireExplicitCountryScope } = await import("@/lib/country-data-scope");
  const scope = requireExplicitCountryScope(workCountry);

  const orders = await prisma.order.findMany({
    where: {
      customerId: cid,
      deletedAt: null,
      status: { notIn: [OS.DEBT_WITHDRAWAL, OS.CANCELLED] },
      countryCode: scope.workCountry,
    },
    orderBy: [{ orderDate: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      orderNumber: true,
      orderDate: true,
      amountUsd: true,
      commissionUsd: true,
      totalUsd: true,
    },
  });
  if (orders.length === 0) return [];

  const orderIds = orders.map((o) => o.id);
  const { customerDebtPaymentsWhere } = await import("@/lib/payment-adjustment-fee");
  const paidAgg = await prisma.payment.groupBy({
    by: ["orderId"],
    where: {
      orderId: { in: orderIds },
      amountUsd: { not: null },
      ...activePaidPaymentWhere,
      ...customerDebtPaymentsWhere,
    },
    _sum: { amountUsd: true },
  });
  const paidByOrder = new Map<string, number>();
  for (const row of paidAgg) {
    if (row.orderId) paidByOrder.set(row.orderId, Number(row._sum.amountUsd ?? 0));
  }
  const { loadCollectibleRemainingUsdByOrderId } = await import(
    "@/lib/orders-list-collectible-remaining"
  );
  const collectibleByOrder = await loadCollectibleRemainingUsdByOrderId([cid], scope.workCountry);

  const open: CustomerOpenDebtOrderRow[] = [];
  for (const o of orders) {
    const deal = Number(o.amountUsd ?? 0);
    const com = Number(o.commissionUsd ?? 0);
    const total = Number(o.totalUsd ?? deal + com);
    const paid = paidByOrder.get(o.id) ?? 0;
    const remaining = roundOrderMoney2(
      collectibleByOrder.get(o.id) ?? computeOrderOpenDebtUsd(total, paid),
    );
    if (remaining <= EPS) continue;
    open.push({
      orderId: o.id,
      orderNumber: o.orderNumber?.trim() || o.id.slice(0, 8),
      remainingUsd: remaining,
      commissionUsd: com,
      orderDateYmd: o.orderDate ? o.orderDate.toISOString().slice(0, 10) : "—",
    });
  }
  return open;
}

export async function buildCustomerCommissionResetPreview(
  customerId: string,
  workCountry?: string | null,
): Promise<CustomerCommissionResetPreview | null> {
  const cid = customerId.trim();
  if (!cid) return null;
  const customer = await prisma.customer.findFirst({
    where: { id: cid, deletedAt: null },
    select: { countryCode: true },
  });
  const country = workCountry ?? customer?.countryCode ?? null;
  const { requireExplicitCountryScope } = await import("@/lib/country-data-scope");
  const scope = requireExplicitCountryScope(country);

  const [commissionBalanceUsd, orders] = await Promise.all([
    getCustomerCommissionBalanceUsd(cid, { sourceCountry: scope.sourceCountry }),
    loadCustomerOpenDebtOrdersFifo(cid, scope.workCountry),
  ]);

  const openDebtUsd = roundOrderMoney2(orders.reduce((s, o) => s + o.remainingUsd, 0));
  const { resetUsd, commissionAfterUsd } = computeCommissionResetPreviewNumbers(
    openDebtUsd,
    commissionBalanceUsd,
  );

  return {
    customerId: cid,
    openDebtUsd,
    commissionBalanceUsd,
    resetUsd,
    commissionAfterUsd,
    orders,
  };
}
