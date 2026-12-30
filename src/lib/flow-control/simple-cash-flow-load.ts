import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { cashControlExcludeInternalPaymentsWhere } from "@/lib/cash-control-internal-payments";
import { emptyDailyIntake, paymentDayKeyJerusalem, type CashDailyIntakeTotals } from "@/lib/cash-control-daily";
import { activePaidPaymentWhere } from "@/lib/payment-record-status-shared";
import { mergeOrderWhere, mergePaymentWhere, type CountryScope } from "@/lib/country-data-scope";
import { aggregateFlowIntakesByDay, parseFxPurchasesJson } from "@/lib/flow-control/flow-calculation-service";
import { FLOW_WEEK_PAYMENT_SELECT, type FlowWeekPaymentRow } from "@/lib/flow-control/flow-week-payments-cache";
import type { SimpleExpense, SimpleFx, SimpleTurkey, WeekFacts } from "@/lib/flow-control/simple-cash-flow";
import { accumulateTurkeySettlement, emptyTurkeySettlement, roundMoney, type TurkeySettlement } from "@/lib/flow-control/simple-cash-flow";
import { orderActiveNetUsd } from "@/lib/debt-withdrawal-order";
import { OS } from "@/lib/order-status-slugs";
import {
  buildTurkeyBalanceResult,
  computeOpeningBalanceBeforeWeek,
  signedMovementAmount,
} from "@/lib/flow-control/turkey-transfer-balance-service";
import type { TurkeyTransferMovementDto } from "@/lib/flow-control/turkey-transfer-balance-types";
import { listAhWeekCodesUpTo, parseAhWeekNumber } from "@/lib/weeks/ah-week-nav";
import {
  assignPaymentWeek,
  cashflowWeekPaymentsWhere,
  rangesFor,
  type CashflowWeekRange,
} from "@/lib/flow-control/simple-cash-flow-week";

export type WeekRange = CashflowWeekRange;
export { assignPaymentWeek, rangesFor };

export type FlowDrillPaymentRow = FlowWeekPaymentRow & { weekCode: string | null; intakeDate: Date | null };

type PaymentRow = FlowDrillPaymentRow;

export function intakeTotalsForFlowPayments(rows: PaymentRow[]): CashDailyIntakeTotals {
  const byDay = aggregateFlowIntakesByDay(rows, paymentDayKeyJerusalem);
  const intake = emptyDailyIntake();
  for (const totals of byDay.values()) {
    for (const key of Object.keys(intake) as (keyof CashDailyIntakeTotals)[]) {
      intake[key] = Math.round((intake[key] + totals[key]) * 100) / 100;
    }
  }
  return intake;
}

function fxForJson(raw: Prisma.JsonValue | null): SimpleFx[] {
  return parseFxPurchasesJson(raw).map((row) => ({
    id: row.id,
    track: row.track === "IL" ? "IL" : "PS",
    ilsAmount: Number(row.ilsAmount) || 0,
    usdReceived: Number(row.usdReceived) || 0,
    rate: Number(row.rate) || 0,
    commissionUsd: Number(row.commissionUsd) || 0,
    commissionIls: Number(row.commissionIls) || 0,
    remainderBankIls: Number(row.remainderBankIls) || 0,
    note: row.note ?? null,
    turkeyTransferId: row.turkeyTransferId ?? null,
    allocationTracked: row.allocationTracked === true,
    usdToCash: Number(row.usdToCash) || 0,
  }));
}

function turkeyDto(row: {
  id: string;
  weekCode: string;
  type: string;
  currency: string;
  amount: Prisma.Decimal;
  reference: string | null;
  metadata?: Prisma.JsonValue | null;
}): TurkeyTransferMovementDto & { metadata?: SimpleTurkey["metadata"] } {
  const amount = Number(row.amount);
  const type = row.type as TurkeyTransferMovementDto["type"];
  const currency = (row.currency === "ILS" ? "ILS" : "USD") as TurkeyTransferMovementDto["currency"];
  return {
    id: row.id,
    weekCode: row.weekCode,
    type,
    currency,
    amount,
    signedAmount: signedMovementAmount(type, amount),
    balanceBefore: null,
    balanceAfter: null,
    reference: row.reference,
    notes: null,
    createdByName: null,
    createdAtIso: "",
    createdAtDisplay: "",
    metadata: turkeyAssignment(row.metadata),
  };
}

function turkeyAssignment(raw: Prisma.JsonValue | null | undefined): SimpleTurkey["metadata"] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  const assignedFxIds = Array.isArray(value.assignedFxIds)
    ? value.assignedFxIds.map((id) => String(id)).filter(Boolean)
    : undefined;
  return {
    assignedFxIds,
    assignedFxUsd: Number.isFinite(Number(value.assignedFxUsd)) ? Number(value.assignedFxUsd) : undefined,
    assignedCommissionUsd: Number.isFinite(Number(value.assignedCommissionUsd))
      ? Number(value.assignedCommissionUsd)
      : undefined,
    fromUsd: Number.isFinite(Number(value.fromUsd)) ? Number(value.fromUsd) : undefined,
    commissionDeducted: value.commissionDeducted === true,
    reversedMovementId: typeof value.reversedMovementId === "string" ? value.reversedMovementId : undefined,
  };
}

function turkeyFact(row: TurkeyTransferMovementDto & { metadata?: SimpleTurkey["metadata"] }): SimpleTurkey {
  return {
    id: row.id,
    type: row.type,
    currency: row.currency === "ILS" ? "ILS" : "USD",
    amount: row.amount,
    reference: row.reference,
    metadata: row.metadata ?? null,
  };
}

export async function loadSimpleWeekFacts(
  weekCodes: string[],
  scope: CountryScope,
  expensesByWeek: Map<string, SimpleExpense[]>,
): Promise<{ facts: WeekFacts[]; turkeyObligationUsd: Map<string, number | null>; turkeyByWeek: Map<string, SimpleTurkey[]> }> {
  const codes = [...new Set(weekCodes.map((code) => code.trim()).filter(Boolean))];
  const codeSet = new Set(codes);
  const ranges = rangesFor(codes);
  const maxCode = [...codes].sort((a, b) => (parseAhWeekNumber(a) ?? 0) - (parseAhWeekNumber(b) ?? 0)).at(-1);
  const spanStart = ranges[0] ? new Date(ranges[0].gte) : null;
  const spanEnd = ranges.length > 0 ? new Date(ranges[ranges.length - 1]!.lt) : null;
  const turkeyCodes = maxCode ? listAhWeekCodesUpTo(maxCode) : [];

  const [payments, flowRows, turkeyRows] = await Promise.all([
    codes.length
      ? prisma.payment.findMany({
          where: mergePaymentWhere(
            {
              AND: [
                activePaidPaymentWhere,
                cashControlExcludeInternalPaymentsWhere,
                cashflowWeekPaymentsWhere(codes, spanStart, spanEnd),
              ],
            },
            scope,
          ),
          select: { ...FLOW_WEEK_PAYMENT_SELECT, weekCode: true },
        })
      : Promise.resolve([]),
    codes.length
      ? prisma.cashWeekFlow.findMany({
          where: { countryCode: scope.workCountry, weekCode: { in: codes } },
          select: { weekCode: true, fxPurchases: true, countedCashUsd: true, countedCashIls: true },
        })
      : Promise.resolve([]),
    turkeyCodes.length
      ? prisma.turkeyTransferMovement.findMany({
          where: { countryCode: scope.workCountry, weekCode: { in: turkeyCodes } },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          select: { id: true, weekCode: true, type: true, currency: true, amount: true, reference: true, metadata: true },
        })
      : Promise.resolve([]),
  ]);

  const paymentsByWeek = new Map<string, PaymentRow[]>();
  for (const row of payments as PaymentRow[]) {
    const week = assignPaymentWeek(row, ranges, codeSet);
    if (!week) continue;
    const list = paymentsByWeek.get(week) ?? [];
    list.push(row);
    paymentsByWeek.set(week, list);
  }

  const flowByWeek = new Map(flowRows.map((row) => [row.weekCode, row]));
  const movements = turkeyRows.map(turkeyDto);
  const movementsByWeek = new Map<string, TurkeyTransferMovementDto[]>();
  for (const move of movements) {
    const list = movementsByWeek.get(move.weekCode) ?? [];
    list.push(move);
    movementsByWeek.set(move.weekCode, list);
  }

  const turkeyByWeek = new Map<string, SimpleTurkey[]>();
  for (const move of movements) {
    const list = turkeyByWeek.get(move.weekCode) ?? [];
    list.push(turkeyFact(move));
    turkeyByWeek.set(move.weekCode, list);
  }

  const turkeyObligationUsd = new Map<string, number | null>();
  const facts: WeekFacts[] = codes.map((code) => {
    const flow = flowByWeek.get(code);
    const weekMovements = movementsByWeek.get(code) ?? [];
    const hasCashCount =
      flow?.countedCashUsd != null ||
      flow?.countedCashIls != null ||
      weekMovements.some((move) => move.type === "CASH_COUNT_ALLOCATION");
    const balance = buildTurkeyBalanceResult({
      weekCode: code,
      openingUsd: computeOpeningBalanceBeforeWeek(movements, code, "USD"),
      openingIls: computeOpeningBalanceBeforeWeek(movements, code, "ILS"),
      movements,
      hasCashCount,
    });
    turkeyObligationUsd.set(
      code,
      balance.usd.status !== "NO_COUNT" ? roundMoney(balance.usd.closingBalance) : null,
    );
    return {
      week: code,
      intake: intakeTotalsForFlowPayments(paymentsByWeek.get(code) ?? []),
      expenses: expensesByWeek.get(code) ?? [],
      fx: fxForJson(flow?.fxPurchases ?? null),
      turkey: weekMovements.map(turkeyFact),
    };
  });

  return { facts, turkeyObligationUsd, turkeyByWeek };
}

export async function loadCumulativeTurkeySettlement(week: string, scope: CountryScope): Promise<TurkeySettlement> {
  const history = listAhWeekCodesUpTo(week);
  if (history.length === 0) return emptyTurkeySettlement();
  const [orders, turkeyRows] = await Promise.all([
    prisma.order.findMany({
      where: mergeOrderWhere(
        { weekCode: { in: history }, deletedAt: null, status: { not: OS.CANCELLED } },
        scope,
      ),
      select: {
        weekCode: true,
        status: true,
        totalUsd: true,
        amountUsd: true,
        commissionUsd: true,
        debtWithdrawalUsd: true,
      },
    }),
    prisma.turkeyTransferMovement.findMany({
      where: { countryCode: scope.workCountry, weekCode: { in: history } },
      select: { id: true, weekCode: true, type: true, currency: true, amount: true, reference: true },
    }),
  ]);
  const ordersByWeek: Record<string, number> = {};
  for (const order of orders) {
    const code = order.weekCode?.trim();
    if (!code) continue;
    ordersByWeek[code] = roundMoney((ordersByWeek[code] ?? 0) + orderActiveNetUsd(order));
  }
  const turkeyByWeek = new Map<string, SimpleTurkey[]>();
  for (const row of turkeyRows) {
    const code = row.weekCode.trim();
    const list = turkeyByWeek.get(code) ?? [];
    list.push({
      id: row.id,
      type: row.type,
      currency: row.currency === "ILS" ? "ILS" : "USD",
      amount: Number(row.amount),
      reference: row.reference,
    });
    turkeyByWeek.set(code, list);
  }
  return accumulateTurkeySettlement(history, ordersByWeek, turkeyByWeek).get(week) ?? emptyTurkeySettlement();
}
