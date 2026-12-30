import "server-only";

import type { Prisma } from "@prisma/client";
import { OS } from "@/lib/order-status-slugs";
import { computeOrderLedgerView } from "@/lib/order-remaining-debt";
import { activePaidPaymentWhere } from "@/lib/payment-record-status-shared";
import { prisma } from "@/lib/prisma";
import { requireExplicitCountryScope } from "@/lib/country-data-scope";
import type { WorkCountryCode } from "@/lib/work-country";
import {
  ORDER_AUTO_COMPLETION_ACTION,
  ORDER_AUTO_REOPEN_ACTION,
  shouldAutoCompleteFullyPaidOrder,
  shouldReopenCompletedOrderAfterDebtReturn,
} from "@/lib/order-auto-completion-policy";

type Tx = Prisma.TransactionClient;

function money(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

async function loadPaidUsdByOrderId(
  db: Pick<Tx, "payment">,
  orderIds: string[],
): Promise<Map<string, number>> {
  const paid = new Map<string, number>();
  if (orderIds.length === 0) return paid;
  const rows = await db.payment.groupBy({
    by: ["orderId"],
    where: {
      orderId: { in: orderIds },
      amountUsd: { not: null },
      ...activePaidPaymentWhere,
    },
    _sum: { amountUsd: true },
  });
  for (const row of rows) {
    if (!row.orderId) continue;
    paid.set(row.orderId, money(row._sum.amountUsd));
  }
  return paid;
}

export async function completeFullyPaidOrdersInTx(
  tx: Tx,
  input: {
    orderIds: readonly string[];
    customerId: string;
    workCountry: WorkCountryCode;
    actorUserId?: string | null;
    actorName?: string | null;
  },
): Promise<number> {
  const scope = requireExplicitCountryScope(input.workCountry);
  const orderIds = [...new Set(input.orderIds.map((id) => id.trim()).filter(Boolean))];
  if (orderIds.length === 0) return 0;

  const orders = await tx.order.findMany({
    where: {
      id: { in: orderIds },
      customerId: input.customerId,
      countryCode: scope.workCountry,
      deletedAt: null,
    },
    select: {
      id: true,
      orderNumber: true,
      status: true,
      isCompleted: true,
      totalUsd: true,
      amountUsd: true,
      commissionUsd: true,
    },
  });
  const paidByOrder = await loadPaidUsdByOrderId(
    tx,
    orders.map((order) => order.id),
  );

  let completed = 0;
  for (const order of orders) {
    const paidUsd = paidByOrder.get(order.id) ?? 0;
    const ledger = computeOrderLedgerView({
      orderId: order.id,
      totalUsd: order.totalUsd,
      amountUsd: order.amountUsd,
      commissionUsd: order.commissionUsd,
      paidUsd,
    });
    if (
      !shouldAutoCompleteFullyPaidOrder({
        status: order.status,
        isCompleted: order.isCompleted,
        remainingUsd: ledger.remainingUsd,
        paidUsd: ledger.paidUsd,
      })
    ) {
      continue;
    }

    const nextStatus = order.status === OS.OPEN ? OS.COMPLETED : order.status;
    await tx.order.update({
      where: { id: order.id },
      data: {
        isCompleted: true,
        ...(nextStatus !== order.status ? { status: nextStatus } : {}),
      },
    });
    await tx.auditLog.create({
      data: {
        userId: input.actorUserId ?? null,
        actionType: ORDER_AUTO_COMPLETION_ACTION,
        entityType: "Order",
        entityId: order.id,
        oldValue: {
          status: order.status,
          isCompleted: order.isCompleted,
        },
        newValue: {
          status: nextStatus,
          isCompleted: true,
          remainingUsd: ledger.remainingUsd,
          paidUsd: ledger.paidUsd,
        },
        metadata: {
          orderNumber: order.orderNumber,
          customerId: input.customerId,
          countryCode: scope.workCountry,
          actor: input.actorName ?? "system",
        },
      },
    });
    completed += 1;
  }
  return completed;
}

export async function reopenCompletedOrdersIfDebtRemains(
  orderIds: readonly string[],
  actor?: { userId?: string | null; fullName?: string | null },
): Promise<number> {
  const ids = [...new Set(orderIds.map((id) => id.trim()).filter(Boolean))];
  if (ids.length === 0) return 0;

  const orders = await prisma.order.findMany({
    where: { id: { in: ids }, deletedAt: null, isCompleted: true },
    select: {
      id: true,
      orderNumber: true,
      status: true,
      isCompleted: true,
      totalUsd: true,
      amountUsd: true,
      commissionUsd: true,
      countryCode: true,
    },
  });
  const paidByOrder = await loadPaidUsdByOrderId(
    prisma,
    orders.map((order) => order.id),
  );

  let reopened = 0;
  for (const order of orders) {
    const paidUsd = paidByOrder.get(order.id) ?? 0;
    const ledger = computeOrderLedgerView({
      orderId: order.id,
      totalUsd: order.totalUsd,
      amountUsd: order.amountUsd,
      commissionUsd: order.commissionUsd,
      paidUsd,
    });
    if (
      !shouldReopenCompletedOrderAfterDebtReturn({
        isCompleted: order.isCompleted,
        remainingUsd: ledger.remainingUsd,
      })
    ) {
      continue;
    }
    await prisma.order.update({
      where: { id: order.id },
      data: { isCompleted: false },
    });
    await prisma.auditLog.create({
      data: {
        userId: actor?.userId ?? null,
        actionType: ORDER_AUTO_REOPEN_ACTION,
        entityType: "Order",
        entityId: order.id,
        oldValue: { isCompleted: true, status: order.status },
        newValue: {
          isCompleted: false,
          remainingUsd: ledger.remainingUsd,
          paidUsd: ledger.paidUsd,
        },
        metadata: {
          orderNumber: order.orderNumber,
          countryCode: order.countryCode,
          actor: actor?.fullName ?? "system",
        },
      },
    });
    reopened += 1;
  }
  return reopened;
}

export async function completeFullyPaidOrdersForCustomer(input: {
  customerId: string;
  workCountry: WorkCountryCode;
  orderIds?: readonly string[];
  actorUserId?: string | null;
  actorName?: string | null;
}): Promise<number> {
  const scope = requireExplicitCountryScope(input.workCountry);
  if (input.orderIds && input.orderIds.length === 0) return 0;
  const orders = await prisma.order.findMany({
    where: {
      customerId: input.customerId,
      countryCode: scope.workCountry,
      deletedAt: null,
      isCompleted: false,
      status: { not: OS.CANCELLED },
      ...(input.orderIds?.length ? { id: { in: [...input.orderIds] } } : {}),
    },
    select: { id: true },
  });
  if (orders.length === 0) return 0;
  return prisma.$transaction((tx) =>
    completeFullyPaidOrdersInTx(tx, {
      orderIds: orders.map((order) => order.id),
      customerId: input.customerId,
      workCountry: scope.workCountry,
      actorUserId: input.actorUserId,
      actorName: input.actorName,
    }),
  );
}

export type FullyPaidIncompleteOrder = {
  id: string;
  orderNumber: string | null;
  status: string;
  countryCode: string;
  remainingUsd: number;
  paidUsd: number;
  totalUsd: number;
};

export async function listFullyPaidIncompleteOrders(input?: {
  workCountry?: WorkCountryCode;
  orderIds?: readonly string[];
}): Promise<FullyPaidIncompleteOrder[]> {
  const orders = await prisma.order.findMany({
    where: {
      deletedAt: null,
      isCompleted: false,
      status: { not: OS.CANCELLED },
      ...(input?.workCountry ? { countryCode: input.workCountry } : {}),
      ...(input?.orderIds?.length ? { id: { in: [...input.orderIds] } } : {}),
    },
    select: {
      id: true,
      orderNumber: true,
      status: true,
      isCompleted: true,
      countryCode: true,
      totalUsd: true,
      amountUsd: true,
      commissionUsd: true,
    },
  });
  const paidByOrder = await loadPaidUsdByOrderId(
    prisma,
    orders.map((order) => order.id),
  );
  const eligible: FullyPaidIncompleteOrder[] = [];
  for (const order of orders) {
    const paidUsd = paidByOrder.get(order.id) ?? 0;
    const ledger = computeOrderLedgerView({
      orderId: order.id,
      totalUsd: order.totalUsd,
      amountUsd: order.amountUsd,
      commissionUsd: order.commissionUsd,
      paidUsd,
    });
    if (
      !shouldAutoCompleteFullyPaidOrder({
        status: order.status,
        isCompleted: order.isCompleted,
        remainingUsd: ledger.remainingUsd,
        paidUsd: ledger.paidUsd,
      })
    ) {
      continue;
    }
    eligible.push({
      id: order.id,
      orderNumber: order.orderNumber,
      status: order.status,
      countryCode: order.countryCode,
      remainingUsd: ledger.remainingUsd,
      paidUsd: ledger.paidUsd,
      totalUsd: ledger.totalUsd,
    });
  }
  return eligible;
}

export async function repairFullyPaidIncompleteOrders(input?: {
  workCountry?: WorkCountryCode;
  orderIds?: readonly string[];
  actorUserId?: string | null;
}): Promise<{ repaired: number; orderNumbers: string[] }> {
  const eligible = await listFullyPaidIncompleteOrders(input);
  const byCustomer = new Map<string, { countryCode: string; ids: string[] }>();
  const rows = await prisma.order.findMany({
    where: { id: { in: eligible.map((row) => row.id) } },
    select: { id: true, customerId: true, countryCode: true },
  });
  for (const row of rows) {
    if (!row.customerId) continue;
    const key = `${row.customerId}|${row.countryCode}`;
    const current = byCustomer.get(key) ?? { countryCode: row.countryCode, ids: [] };
    current.ids.push(row.id);
    byCustomer.set(key, current);
  }

  let repaired = 0;
  for (const [key, group] of byCustomer) {
    const customerId = key.split("|")[0] ?? "";
    repaired += await completeFullyPaidOrdersForCustomer({
      customerId,
      workCountry: group.countryCode as WorkCountryCode,
      orderIds: group.ids,
      actorUserId: input?.actorUserId,
      actorName: "audit-repair",
    });
  }
  return {
    repaired,
    orderNumbers: eligible.map((row) => row.orderNumber ?? row.id),
  };
}
