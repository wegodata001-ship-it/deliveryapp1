import "server-only";

import { Prisma } from "@prisma/client";
import { previewOrderIlsSummary } from "@/lib/order-capture-preview";
import {
  ORDER_RATE_SPLIT_ACTION,
  ORDER_RATE_SPLIT_REASON,
  planOrderRateSplits,
  rateSplitPlanKey,
  type RateSplitAction,
  type RateSplitPlan,
  type RateSplitSourceOrder,
} from "@/lib/payment-intake-rate-split";
import { requireExplicitCountryScope } from "@/lib/country-data-scope";
import { activePaidPaymentWhere } from "@/lib/payment-record-status";
import { roundMoney2 } from "@/lib/payment-updated";

type Tx = Prisma.TransactionClient;

export async function syncOrderBreakdownFromPaymentsInTx(
  tx: Tx,
  orderIds: string[],
  countryCode: string,
): Promise<void> {
  const ids = [...new Set(orderIds.filter(Boolean))];
  if (ids.length === 0) return;
  const scope = requireExplicitCountryScope(countryCode);
  const orders = await tx.order.findMany({
    where: { id: { in: ids }, deletedAt: null, countryCode: scope.workCountry },
    select: {
      id: true,
      totalUsd: true,
      totalIls: true,
      totalIlsWithVat: true,
      paymentMethod: true,
      paymentBreakdown: {
        select: {
          id: true,
          paymentMethod: true,
          amount: true,
          currency: true,
          paidAmount: true,
        },
        orderBy: { createdAt: "asc" },
      },
    },
  });
  const paidRows = await tx.payment.groupBy({
    by: ["orderId"],
    where: { orderId: { in: ids }, ...activePaidPaymentWhere },
    _sum: { amountUsd: true },
  });
  const paidByOrder = new Map(paidRows.map((row) => [row.orderId ?? "", Number(row._sum.amountUsd ?? 0)]));

  for (const order of orders) {
    const totalUsd = roundMoney2(Number(order.totalUsd ?? 0));
    const paidUsd = roundMoney2(Math.max(0, paidByOrder.get(order.id) ?? 0));
    const lines = order.paymentBreakdown;
    if (lines.length === 0) {
      const paid = Math.min(totalUsd, paidUsd);
      await tx.orderPaymentBreakdown.create({
        data: {
          orderId: order.id,
          paymentMethod: order.paymentMethod || "CASH",
          amount: dec(totalUsd),
          currency: "USD",
          paidAmount: dec(paid),
          remainingAmount: dec(Math.max(0, totalUsd - paid)),
        },
      });
      continue;
    }
    if (lines.length === 1) {
      const line = lines[0]!;
      const currency = line.currency?.toUpperCase() === "ILS" ? "ILS" : "USD";
      const amount =
        currency === "ILS"
          ? roundMoney2(Number(order.totalIlsWithVat ?? order.totalIls ?? line.amount ?? 0))
          : totalUsd;
      const paid =
        currency === "ILS"
          ? Math.min(amount, roundMoney2(Number(line.paidAmount ?? 0)))
          : Math.min(amount, paidUsd);
      await tx.orderPaymentBreakdown.update({
        where: { id: line.id },
        data: {
          amount: dec(amount),
          paidAmount: dec(paid),
          remainingAmount: dec(Math.max(0, amount - paid)),
        },
      });
      continue;
    }
    let remainingPaidUsd = paidUsd;
    for (const line of lines) {
      const currency = line.currency?.toUpperCase() === "ILS" ? "ILS" : "USD";
      const amount = roundMoney2(Number(line.amount ?? 0));
      if (currency !== "USD") continue;
      const paid = Math.min(amount, remainingPaidUsd);
      remainingPaidUsd = roundMoney2(Math.max(0, remainingPaidUsd - paid));
      await tx.orderPaymentBreakdown.update({
        where: { id: line.id },
        data: {
          paidAmount: dec(paid),
          remainingAmount: dec(Math.max(0, amount - paid)),
        },
      });
    }
  }
}

function dec(value: number, places = 4): Prisma.Decimal {
  return new Prisma.Decimal(roundMoney2(value).toFixed(places));
}

function moneyFields(amountUsd: number, commissionUsd: number, rate: number, vatPercent: number) {
  const preview = previewOrderIlsSummary(amountUsd, commissionUsd, rate, vatPercent);
  const totalUsd = roundMoney2(amountUsd + commissionUsd);
  const ils = preview?.totalIlsWithVat ?? roundMoney2(totalUsd * rate);
  return {
    amountUsd: dec(amountUsd),
    commissionUsd: dec(commissionUsd),
    totalUsd: dec(totalUsd),
    exchangeRate: new Prisma.Decimal(rate.toFixed(6)),
    usdRateUsed: new Prisma.Decimal(rate.toFixed(4)),
    snapshotFinalDollarRate: new Prisma.Decimal(rate.toFixed(4)),
    amountIls: dec(roundMoney2(amountUsd * rate), 2),
    commissionIls: dec(roundMoney2(commissionUsd * rate), 2),
    totalIls: dec(ils, 2),
    totalIlsWithVat: dec(ils, 2),
    totalIlsWithoutVat: dec(preview?.totalIlsWithoutVat ?? ils, 2),
    vatAmount: dec(preview?.vatAmount ?? 0, 2),
    amountWithoutVat: dec(preview?.totalIlsWithoutVat ?? ils, 2),
  };
}

export async function applyOrderRateSplitPlanInTx(
  tx: Tx,
  input: {
    customerId: string;
    workCountry: string;
    paymentRate: number;
    allocationEntries: Array<[string, number]>;
    saveRequestId: string;
    userId: string;
    paymentId?: string | null;
  },
): Promise<{ plan: RateSplitPlan; allocationEntries: Array<[string, number]> }> {
  const scope = requireExplicitCountryScope(input.workCountry);
  const orderIds = [...new Set(input.allocationEntries.map(([id]) => id))];
  if (orderIds.length === 0 || !(input.paymentRate > 0)) {
    return {
      plan: planOrderRateSplits({ orders: [], allocatedUsdByOrderId: {}, paymentRate: input.paymentRate }),
      allocationEntries: input.allocationEntries,
    };
  }
  const requestId = input.saveRequestId.trim();
  if (requestId) {
    const existing = await tx.auditLog.findFirst({
      where: {
        actionType: ORDER_RATE_SPLIT_ACTION,
        entityType: "Customer",
        entityId: input.customerId,
        newValue: { path: ["saveRequestId"], equals: requestId },
      },
      select: { id: true, newValue: true },
    });
    if (existing) {
      const value = existing.newValue as { allocationEntries?: Array<[string, number]> } | null;
      return {
        plan: planOrderRateSplits({ orders: [], allocatedUsdByOrderId: {}, paymentRate: input.paymentRate }),
        allocationEntries: value?.allocationEntries ?? input.allocationEntries,
      };
    }
  }

  const rows = await tx.order.findMany({
    where: { id: { in: orderIds }, customerId: input.customerId, deletedAt: null, countryCode: scope.workCountry },
    orderBy: [{ orderDate: "asc" }, { orderNumber: "asc" }],
  });
  const rootIds = [
    ...new Set(rows.map((row) => row.rateSplitRootOrderId || row.id).filter(Boolean)),
  ];
  for (const rootId of rootIds) {
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${rootId} FOR UPDATE`;
  }
  const paid = await tx.payment.groupBy({
    by: ["orderId"],
    where: { orderId: { in: orderIds }, ...activePaidPaymentWhere },
    _sum: { amountUsd: true },
  });
  const paidById = new Map(paid.map((row) => [row.orderId ?? "", Number(row._sum.amountUsd ?? 0)]));
  const numbers = await tx.order.findMany({
    where: { customerId: input.customerId, countryCode: scope.workCountry, orderNumber: { not: null } },
    select: { orderNumber: true },
  });
  const sources: RateSplitSourceOrder[] = rows
    .map((row) => {
      const totalUsd = Number(row.totalUsd ?? 0);
      const paidUsd = paidById.get(row.id) ?? 0;
      return {
        id: row.id,
        orderNumber: row.orderNumber?.trim() || row.id,
        totalUsd,
        paidUsd,
        remainingUsd: roundMoney2(Math.max(0, totalUsd - paidUsd)),
        commissionUsd: Number(row.commissionUsd ?? 0),
        rate: Number(row.usdRateUsed ?? row.exchangeRate ?? 0),
        vatPercent: Number(row.vatRate ?? 18),
        rootOrderId: row.rateSplitRootOrderId,
        splitSequence: row.rateSplitSequence,
      };
    })
    .filter((row) => row.remainingUsd > 0.001);
  const allocated = new Map(input.allocationEntries);
  const plan = planOrderRateSplits({
    orders: sources,
    allocatedUsdByOrderId: allocated,
    paymentRate: input.paymentRate,
    existingOrderNumbers: numbers.map((row) => row.orderNumber ?? "").filter(Boolean),
  });

  const openIds = new Set(sources.map((row) => row.id));
  const nextAllocation = new Map(input.allocationEntries.filter(([id]) => openIds.has(id)));
  const createdSplitIds: string[] = [];
  for (const action of plan.actions) {
    if (action.kind === "update-rate") {
      const source = rows.find((row) => row.id === action.orderId);
      if (!source) continue;
      await tx.order.update({
        where: { id: action.orderId },
        data: moneyFields(action.amountUsd, action.commissionUsd, action.toRate, Number(source.vatRate ?? 18)),
      });
      continue;
    }
    const createdId = await createSplitOrder(tx, action, rows.find((row) => row.id === action.orderId), scope.workCountry);
    createdSplitIds.push(createdId);
    const current = nextAllocation.get(action.orderId) ?? 0;
    const moved = roundMoney2(Math.min(current, action.splitAmountUsd));
    nextAllocation.set(action.orderId, roundMoney2(Math.max(0, current - moved)));
    if (moved > 0.001) nextAllocation.set(createdId, moved);
  }

  const allocationEntries = [...nextAllocation.entries()].filter(([, amount]) => amount > 0.001);
  const splitSyncIds = [
    ...orderIds,
    ...createdSplitIds,
    ...allocationEntries.map(([id]) => id),
    ...plan.actions.map((action) => action.orderId),
  ];
  if (plan.actions.length > 0) {
    await syncOrderBreakdownFromPaymentsInTx(tx, splitSyncIds, scope.workCountry);
  }
  if (plan.actions.length > 0) {
    await tx.auditLog.create({
      data: {
        userId: input.userId,
        actionType: ORDER_RATE_SPLIT_ACTION,
        entityType: "Customer",
        entityId: input.customerId,
        newValue: {
          saveRequestId: requestId || null,
          planKey: rateSplitPlanKey(plan),
          paymentRate: input.paymentRate,
          paymentId: input.paymentId ?? null,
          countryCode: scope.workCountry,
          actions: plan.actions,
          allocationEntries,
        } as Prisma.InputJsonValue,
      },
    });
  }
  return { plan, allocationEntries };
}

async function createSplitOrder(
  tx: Tx,
  action: Extract<RateSplitAction, { kind: "split" }>,
  source: Prisma.OrderGetPayload<object> | undefined,
  countryCode: string,
): Promise<string> {
  if (!source) throw new Error("הזמנת המקור לפיצול לא נמצאה");
  const duplicate = await tx.order.findFirst({
    where: { orderNumber: action.splitOrderNumber },
    select: { id: true },
  });
  if (duplicate) throw new Error("מספר ההזמנה המפוצלת כבר קיים");
  await tx.order.update({
    where: { id: source.id },
    data: moneyFields(action.originalAmountUsd, action.originalCommissionUsd, action.originalRate, Number(source.vatRate ?? 18)),
  });
  const created = await tx.order.create({
    data: {
      orderNumber: action.splitOrderNumber,
      customerId: source.customerId,
      customerCodeSnapshot: source.customerCodeSnapshot,
      customerNameSnapshot: source.customerNameSnapshot,
      customerTypeSnapshot: source.customerTypeSnapshot,
      weekCode: source.weekCode,
      sourceCountry: source.sourceCountry,
      countryCode: countryCode as typeof source.countryCode,
      orderDate: source.orderDate,
      orderExecutionDate: source.orderExecutionDate,
      intakeDateTime: source.intakeDateTime,
      status: "OPEN",
      paymentMethod: source.paymentMethod,
      paymentPointId: source.paymentPointId,
      commissionPercent: new Prisma.Decimal(0),
      vatRate: source.vatRate,
      notes: source.notes,
      locationId: source.locationId,
      createdById: source.createdById,
      rateSplitRootOrderId: action.rootOrderId,
      rateSplitSequence: action.sequence,
      rateSplitReason: ORDER_RATE_SPLIT_REASON,
      ...moneyFields(action.splitAmountUsd, 0, action.splitRate, Number(source.vatRate ?? 18)),
    },
    select: { id: true },
  });
  return created.id;
}
