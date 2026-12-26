/**
 * FlowWeeksOverviewService — סיכום שבועי לבקרת תזרים.
 * הזמנות/יתרות: Order + Payment ledger.
 * ספירת מנהל (מזומן/העברות/אשראי/צ'קים): CashWeekFlow.counted* בלבד.
 */

import { prisma } from "@/lib/prisma";
import { loadFlowWeekCached } from "@/lib/flow-control/flow-week-load-cache";
import { sumFxPurchases, normalizeFxTrack } from "@/lib/flow-control/flow-calculation-service";
import type { FlowWeekOverviewRow } from "@/app/admin/cash-flow/flow-types";
import type { CashDailyMethodId } from "@/lib/cash-control-daily";
import { allCashControlChannels } from "@/lib/cash-control-channel";
import { formatAhWeekLabel } from "@/lib/weeks/ah-week";
import { CASH_WEEK_FLOW_LINE_IDS } from "@/lib/cash-control-week-flow";
import { groupByActivePayments } from "@/lib/payment-record-status";
import { computeOrderLedgerView, resolveOrderTotalUsd } from "@/lib/order-remaining-debt";
import { loadCollectibleRemainingUsdByOrderId } from "@/lib/orders-list-collectible-remaining";
import { summarizeCustomerBooks } from "@/lib/flow-control/customer-books-display";
import { OrderStatus as OS } from "@prisma/client";
import {
  mergeOrderWhere,
  requireExplicitCountryScope,
  type CountryScope,
} from "@/lib/country-data-scope";
import type { WorkCountryCode } from "@/lib/work-country";

function money(n: number): string {
  return (Math.round(n * 100) / 100).toFixed(2);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

type OverviewOrderRow = {
  id: string;
  customerId: string | null;
  totalUsd: unknown;
  amountUsd: unknown;
  commissionUsd: unknown;
  status: string;
  weekCode: string | null;
};

async function loadOneWeekOverview(
  weekCode: string,
  scope: CountryScope,
  shared?: {
    flow: Awaited<ReturnType<typeof loadFlowWeekCached>>;
    orderRows: OverviewOrderRow[];
    paidByOrder: Map<string, number>;
    collectibleByOrder: Map<string, number>;
  },
): Promise<FlowWeekOverviewRow | null> {
  const wk = weekCode.trim();
  const flow = shared?.flow ?? (await loadFlowWeekCached(wk, scope.workCountry));
  const orderRows =
    shared?.orderRows ??
    (await prisma.order.findMany({
      where: mergeOrderWhere({ weekCode: wk, deletedAt: null }, scope),
      select: {
        id: true,
        customerId: true,
        totalUsd: true,
        amountUsd: true,
        commissionUsd: true,
        status: true,
        weekCode: true,
      },
    }));
  if (!flow) return null;

  const paymentWeekTotal = flow.weekPaymentIntake;
  const paymentIntakeIls = flow.kpis.totalReceivedIls;
  const totalReceivedIls = paymentIntakeIls;

  const orderIds = orderRows.map((o) => o.id);
  let paidByOrder = shared?.paidByOrder;
  if (!paidByOrder) {
    const paySums =
      orderIds.length > 0
        ? ((await groupByActivePayments(
            "orderId",
            {
              orderId: { in: orderIds },
              amountUsd: { not: null },
              NOT: { businessType: { in: ["ADJUSTMENT_FEE", "CUSTOMER_CREDIT"] } },
            },
            { amountUsd: true },
          )) as Array<{ orderId: string | null; _sum: { amountUsd: unknown } }>)
        : [];
    paidByOrder = new Map<string, number>();
    for (const p of paySums) {
      if (p.orderId) paidByOrder.set(p.orderId, Number(p._sum.amountUsd ?? 0));
    }
  }

  const customerIds = [
    ...new Set(orderRows.map((o) => o.customerId).filter((id): id is string => Boolean(id))),
  ];
  const collectibleByOrder =
    shared?.collectibleByOrder ?? (await loadCollectibleRemainingUsdByOrderId(customerIds, scope.workCountry));

  let totalOrdersUsd = 0;
  let remainingToPayUsd = 0;
  let collectibleAfterFifoUsd = 0;
  const signedDebts: number[] = [];
  for (const o of orderRows) {
    const orderTotal = resolveOrderTotalUsd({
      totalUsd: o.totalUsd,
      amountUsd: o.amountUsd,
      commissionUsd: o.commissionUsd,
    });
    totalOrdersUsd += orderTotal;
    if (o.status === OS.DEBT_WITHDRAWAL) continue;
    const ledger = computeOrderLedgerView({
      orderId: o.id,
      totalUsd: o.totalUsd,
      amountUsd: o.amountUsd,
      commissionUsd: o.commissionUsd,
      paidUsd: paidByOrder.get(o.id) ?? 0,
    });
    remainingToPayUsd += ledger.remainingUsd;
    signedDebts.push(ledger.openDebtUsd);
    if (o.status === OS.CANCELLED) continue;
    const fifoRemaining = collectibleByOrder.get(o.id);
    collectibleAfterFifoUsd += fifoRemaining != null ? fifoRemaining : ledger.remainingUsd;
  }
  remainingToPayUsd = round2(remainingToPayUsd);
  collectibleAfterFifoUsd = round2(collectibleAfterFifoUsd);
  totalOrdersUsd = round2(totalOrdersUsd);
  const books = summarizeCustomerBooks(signedDebts);

  const drawerDto = Object.fromEntries(
    allCashControlChannels().map((k) => [k, money(flow.drawerChannelTotals[k])]),
  ) as Record<CashDailyMethodId, string>;

  let maxDays = 0;
  for (const line of Object.values(flow.received)) {
    if (line.paymentCount > maxDays) maxDays = line.paymentCount;
  }

  const fxPs = sumFxPurchases(flow.fxPurchases, "PS");
  const fxIl = sumFxPurchases(flow.fxPurchases, "IL");
  const lastPsFx = [...flow.fxPurchases].reverse().find((p) => normalizeFxTrack(p.track) === "PS") ?? null;
  const lastIlFx = [...flow.fxPurchases].reverse().find((p) => normalizeFxTrack(p.track) === "IL") ?? null;
  const lastFx = flow.fxPurchases.length > 0 ? flow.fxPurchases[flow.fxPurchases.length - 1] : null;
  const hasPaymentData = Object.values(flow.weekPaymentIntake).some((v) => v > 0);
  const hasManagerCount = CASH_WEEK_FLOW_LINE_IDS.some(
    (id) => flow.counted[id] != null,
  );
  const turkeyBalance = flow.turkeyBalance;

  return {
    week: wk,
    weekLabel: formatAhWeekLabel(wk),
    hasData: orderRows.length > 0 || hasPaymentData || maxDays > 0 || hasManagerCount,
    totalOrders: orderRows.length,
    totalOrdersUsd: money(totalOrdersUsd),
    remainingToPayUsd: money(remainingToPayUsd),
    collectibleAfterFifoUsd: money(collectibleAfterFifoUsd),
    customerCreditUsd: money(books.creditUsd),
    booksNetUsd: money(round2(remainingToPayUsd - books.creditUsd)),
    receivedCashUsd: money(Number(paymentWeekTotal.CASH_USD ?? 0)),
    receivedCashIls: money(Number(paymentWeekTotal.CASH_ILS ?? 0)),
    receivedBankTransferIls: money(Number(paymentWeekTotal.BANK_TRANSFER_ILS ?? 0)),
    receivedBankTransferUsd: money(Number(paymentWeekTotal.BANK_TRANSFER_USD ?? 0)),
    receivedCreditCardIls: money(Number(paymentWeekTotal.CREDIT_CARD_ILS ?? 0)),
    receivedCreditCardUsd: money(Number(paymentWeekTotal.CREDIT_CARD_USD ?? 0)),
    receivedChecksIls: money(Number(paymentWeekTotal.CHECK_ILS ?? 0)),
    receivedChecksUsd: money(Number(paymentWeekTotal.CHECK_USD ?? 0)),
    paymentIntakeIls,
    receivedOtherIls: money(Number(paymentWeekTotal.OTHER_ILS ?? 0)),
    receivedOtherUsd: money(Number(paymentWeekTotal.OTHER_USD ?? 0)),
    drawer: drawerDto,
    totalReceivedIls,
    daysCounted: maxDays,
    manager: flow.counted,
    commissionUsd: flow.commissionUsd,
    commissionIls: flow.commissionIls,
    turkeyTransferUsd: flow.turkeyTransferUsd,
    turkeyTransferIls: flow.turkeyTransferIls,
    turkeyOpeningUsd: money(turkeyBalance.usd.openingBalance),
    turkeyAddedUsd: money(turkeyBalance.usd.addedFromCashCount + turkeyBalance.usd.adjusted),
    turkeyTransferredUsd: money(turkeyBalance.usd.transferred - turkeyBalance.usd.reversed),
    turkeyClosingUsd: money(turkeyBalance.usd.closingBalance),
    turkeyBalanceStatus: turkeyBalance.usd.status,
    fxPurchaseIls: fxPs.ils > 0 ? money(fxPs.ils) : null,
    fxPurchaseUsd: fxPs.usd > 0 ? money(fxPs.usd) : null,
    ilFxPurchaseIls: fxIl.ils > 0 ? money(fxIl.ils) : null,
    ilFxPurchaseUsd: fxIl.usd > 0 ? money(fxIl.usd) : null,
    fxPsRate: lastPsFx ? lastPsFx.rate.toFixed(4) : null,
    fxIlRate: lastIlFx ? lastIlFx.rate.toFixed(4) : null,
    fxRemainderCashIls: lastFx ? money(lastFx.remainderCashIls) : flow.fxRemainderCashIls,
    fxRemainderBankIls: lastFx ? money(lastFx.remainderBankIls) : flow.fxRemainderBankIls,
    fxPurchaseCount: flow.fxPurchases.length,
    expensesIls: flow.expensesIls,
    expensesUsd: flow.expensesUsd,
    drawerRemainingIls: flow.drawerRemainingIls,
    drawerRemainingUsd: flow.drawerRemainingUsd,
    bankBalanceIls: flow.bankBalanceIls,
    fxProfitIls: flow.kpis.fxProfitIls,
    fxLossIls: flow.kpis.fxLossIls,
  };
}

export async function loadFlowWeeksOverview(
  weekCodes: string[],
  workCountry: WorkCountryCode,
): Promise<FlowWeekOverviewRow[]> {
  const scope = requireExplicitCountryScope(workCountry);
  const unique = [...new Set(weekCodes.map((w) => w.trim()).filter(Boolean))];
  const [flows, orderRows] = await Promise.all([
    Promise.all(unique.map((week) => loadFlowWeekCached(week, scope.workCountry))),
    prisma.order.findMany({
      where: mergeOrderWhere({ weekCode: { in: unique }, deletedAt: null }, scope),
      select: {
        id: true,
        customerId: true,
        totalUsd: true,
        amountUsd: true,
        commissionUsd: true,
        status: true,
        weekCode: true,
      },
    }),
  ]);
  const orderIds = orderRows.map((order) => order.id);
  const paySums =
    orderIds.length > 0
      ? ((await groupByActivePayments(
          "orderId",
          {
            orderId: { in: orderIds },
            amountUsd: { not: null },
            NOT: { businessType: { in: ["ADJUSTMENT_FEE", "CUSTOMER_CREDIT"] } },
          },
          { amountUsd: true },
        )) as Array<{ orderId: string | null; _sum: { amountUsd: unknown } }>)
      : [];
  const paidByOrder = new Map<string, number>();
  for (const payment of paySums) {
    if (payment.orderId) paidByOrder.set(payment.orderId, Number(payment._sum.amountUsd ?? 0));
  }
  const customerIds = [
    ...new Set(orderRows.map((order) => order.customerId).filter((id): id is string => Boolean(id))),
  ];
  const collectibleByOrder = await loadCollectibleRemainingUsdByOrderId(customerIds, scope.workCountry);
  const ordersByWeek = new Map<string, OverviewOrderRow[]>();
  for (const order of orderRows) {
    const week = order.weekCode?.trim();
    if (!week) continue;
    const list = ordersByWeek.get(week) ?? [];
    list.push(order);
    ordersByWeek.set(week, list);
  }
  const results = await Promise.all(
    unique.map((week, index) =>
      loadOneWeekOverview(week, scope, {
        flow: flows[index] ?? null,
        orderRows: ordersByWeek.get(week) ?? [],
        paidByOrder,
        collectibleByOrder,
      }),
    ),
  );
  return results.filter((r): r is FlowWeekOverviewRow => r != null);
}
