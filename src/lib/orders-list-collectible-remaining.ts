import { getCustomerCreditBalancesUsdMany } from "@/lib/customer-credit-balance";
import { isDebtWithdrawalOrderStatus } from "@/lib/debt-withdrawal-order";
import {
  collectibleRemainingUsdByOrderId,
  computeOrderOpenDebtUsd,
  resolveOrderTotalUsd,
} from "@/lib/order-remaining-debt";
import { OS } from "@/lib/order-status-slugs";
import { customerDebtPaymentsWhere } from "@/lib/payment-adjustment-fee";
import { groupByActivePayments } from "@/lib/payment-record-status";
import { prisma } from "@/lib/prisma";

/**
 * יתרה לגבייה לפי הזמנה — אחרי תשלומים + משיכת חוב FIFO + זכות לקוח זמינה.
 * בלי משיכה ובלי זכות היתרה נשארת total−paid. המפה ממולאת לכל הזמנה פתוחה.
 */
const COLLECTIBLE_CACHE_TTL_MS = 45_000;
const collectibleCache = new Map<string, { expiresAt: number; value: Map<string, number> }>();

export function invalidateCollectibleRemainingCache(): void {
  collectibleCache.clear();
}

function withdrawalUsd(order: {
  debtWithdrawalUsd: unknown;
  totalUsd: unknown;
  amountUsd: unknown;
  commissionUsd: unknown;
}): number {
  const stored = Number(order.debtWithdrawalUsd ?? 0);
  if (Number.isFinite(stored) && stored > 0) return stored;
  return resolveOrderTotalUsd(order);
}

export async function loadCollectibleRemainingUsdByOrderId(
  customerIds: string[],
  workCountry?: string | null,
): Promise<Map<string, number>> {
  const ids = [...new Set(customerIds.map((id) => id.trim()).filter(Boolean))];
  const out = new Map<string, number>();
  if (ids.length === 0) return out;
  const { requireExplicitCountryScope } = await import("@/lib/country-data-scope");
  const scope = requireExplicitCountryScope(workCountry);
  const cacheKey = `${scope.workCountry}|${[...ids].sort().join(",")}`;
  const cached = collectibleCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return new Map(cached.value);

  const [credits, orders, paidSums] = await Promise.all([
    getCustomerCreditBalancesUsdMany(ids, { sourceCountry: scope.sourceCountry }),
    prisma.order.findMany({
      where: {
        customerId: { in: ids },
        deletedAt: null,
        status: { not: OS.CANCELLED },
        countryCode: scope.workCountry,
        sourceCountry: scope.sourceCountry,
      },
      select: {
        id: true,
        customerId: true,
        status: true,
        totalUsd: true,
        amountUsd: true,
        commissionUsd: true,
        debtWithdrawalUsd: true,
        orderDate: true,
        createdAt: true,
      },
    }),
    groupByActivePayments(
      "orderId",
      {
        customerId: { in: ids },
        orderId: { not: null },
        countryCode: scope.workCountry,
        ...customerDebtPaymentsWhere,
      },
      { amountUsd: true },
    ),
  ]);

  const withdrawalsByCustomer = new Map<string, number>();
  for (const order of orders) {
    if (!order.customerId || !isDebtWithdrawalOrderStatus(order.status)) continue;
    withdrawalsByCustomer.set(
      order.customerId,
      (withdrawalsByCustomer.get(order.customerId) ?? 0) + withdrawalUsd(order),
    );
  }

  const regular = orders.filter((o) => !isDebtWithdrawalOrderStatus(o.status));
  if (regular.length === 0) {
    collectibleCache.set(cacheKey, { expiresAt: Date.now() + COLLECTIBLE_CACHE_TTL_MS, value: new Map(out) });
    return out;
  }
  const paidByOrder = new Map<string, number>();
  for (const row of paidSums) {
    if (row.orderId) paidByOrder.set(row.orderId, Number(row._sum.amountUsd ?? 0));
  }

  const byCustomer = new Map<string, typeof regular>();
  for (const order of regular) {
    if (!order.customerId) continue;
    const list = byCustomer.get(order.customerId) ?? [];
    list.push(order);
    byCustomer.set(order.customerId, list);
  }

  for (const [customerId, list] of byCustomer) {
    const sorted = [...list].sort((a, b) => {
      const ta = (a.orderDate ?? a.createdAt ?? new Date(0)).getTime();
      const tb = (b.orderDate ?? b.createdAt ?? new Date(0)).getTime();
      if (ta !== tb) return ta - tb;
      return a.id.localeCompare(b.id);
    });
    const remaining = collectibleRemainingUsdByOrderId(
      sorted.map((order) => ({
        orderId: order.id,
        remainingAfterPaymentsUsd: computeOrderOpenDebtUsd(
          resolveOrderTotalUsd(order),
          paidByOrder.get(order.id) ?? 0,
        ),
      })),
      withdrawalsByCustomer.get(customerId) ?? 0,
      credits.get(customerId) ?? 0,
    );
    for (const [orderId, usd] of remaining) out.set(orderId, usd);
  }

  collectibleCache.set(cacheKey, { expiresAt: Date.now() + COLLECTIBLE_CACHE_TTL_MS, value: new Map(out) });
  if (collectibleCache.size > 80) {
    const first = collectibleCache.keys().next().value;
    if (first) collectibleCache.delete(first);
  }
  return out;
}
