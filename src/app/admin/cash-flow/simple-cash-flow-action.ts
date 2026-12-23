"use server";

import { isAdminUser, requireAuth, userHasAnyPermission } from "@/lib/admin-auth";
import { persistFxPurchase, persistTurkeyActualTransfer } from "@/app/admin/cash-flow/flow-persist-service";
import { syncIlTurkeyFromSavedWork, syncPsTurkeyFromSavedWork } from "@/lib/flow-control/work-screen-persist";
import { ilTurkeyUsd, reconstructFromUsd } from "@/lib/flow-control/work-screen-plan";
import { createCashExpenseAction } from "@/app/admin/cash-expenses/actions";
import { previewFxPurchaseFromDb } from "@/lib/flow-control/fx-purchase/service";
import { invalidateFlowWeekLoadCache } from "@/lib/flow-control/flow-week-load-cache";
import { loadSimpleWeekFacts } from "@/lib/flow-control/simple-cash-flow-load";
import { loadFinanceSettingsSerialized } from "@/lib/financial-settings.server";
import { buildWeekWorkState } from "@/lib/flow-control/work-screen-plan";
import { loadPaymentFxDifferenceMovements } from "@/lib/payment-fx-difference-load";
import { fxDifferenceMovementsForWeeks, sumFxDifferenceIls } from "@/lib/payment-fx-difference";
import {
  accumulateTurkeySettlement,
  COMMISSION_NOTE,
  commissionMovement,
  describeWeekActivity,
  emptyTurkeySettlement,
  fxPurchaseWithinBalance,
  ilFxRate,
  movementCharge,
  movementWithinBalance,
  movementRevision,
  projectWeeks,
  roundMoney,
  summarizeCashFlowWeeks,
  weekHasActivity,
  weekSortKey,
  type BookId,
  type BookRollup,
  type PeriodSummary,
  type ReceiptCards,
  type SimpleExpense,
  type WeekActivityView,
  type TurkeySettlement,
  type WeekFacts,
} from "@/lib/flow-control/simple-cash-flow";
import { prisma } from "@/lib/prisma";
import {
  cashExpenseWhereForCountryScope,
  mergeOrderWhere,
  resolveCountryScopeFromCode,
} from "@/lib/country-data-scope";
import { resolveOrderTotalUsd } from "@/lib/order-remaining-debt";
import { formatAhWeekLabel, getAhWeekRange } from "@/lib/weeks/ah-week";
import { listAhWeekCodesUpTo, parseAhWeekNumber } from "@/lib/weeks/ah-week-nav";
import { DEFAULT_WORK_COUNTRY } from "@/lib/work-country";

const VIEW_PERMS = ["cashflow.view", "view_payment_control"];
const WRITE_PERMS = ["cashflow.count.edit", "view_payment_control"];

export type SimpleCashFlowSnapshot = {
  week: string;
  weekLabel: string | null;
  weekStartYmd: string;
  ordersUsd: number;
  receipts: ReceiptCards;
  books: Record<BookId, BookRollup>;
  fxPurchasedUsd: { PS: number; IL: number };
  turkeyUnsourced: number;
  empty: boolean;
  revision: string;
  activity: WeekActivityView;
  turkeyObligationUsd: number | null;
  turkeySettlement: TurkeySettlement;
  fxDifferenceIls: number;
  work: import("@/lib/flow-control/work-screen-plan").WeekWorkState;
};

export type SimpleCashFlowRange = {
  from: string;
  to: string;
  weeks: SimpleCashFlowSnapshot[];
  summary: PeriodSummary;
};

export async function loadSimpleCashFlowAction(
  week: string,
): Promise<{ ok: true; data: SimpleCashFlowSnapshot } | { ok: false; error: string }> {
  const loaded = await loadSimpleCashFlowRangeAction(week, week);
  if (!loaded.ok) return loaded;
  const row = loaded.data.weeks[0];
  if (!row) return { ok: false, error: "לא ניתן לחשב את השבוע" };
  return { ok: true, data: row };
}

export async function loadSimpleCashFlowRangeAction(
  fromWeek: string,
  toWeek: string,
): Promise<{ ok: true; data: SimpleCashFlowRange } | { ok: false; error: string }> {
  const me = await requireAuth();
  if (!isAdminUser(me) && !userHasAnyPermission(me, VIEW_PERMS)) {
    return { ok: false, error: "אין הרשאה" };
  }
  const from = fromWeek.trim();
  const to = toWeek.trim();
  const fromRange = getAhWeekRange(from);
  const toRange = getAhWeekRange(to);
  if (!fromRange || !toRange) return { ok: false, error: "שבוע לא תקין" };
  const fromNumber = fromRange.number;
  const toNumber = toRange.number;
  if (fromNumber > toNumber) return { ok: false, error: "טווח השבועות הפוך" };

  try {
    const scope = resolveCountryScopeFromCode(DEFAULT_WORK_COUNTRY);
    const displayCodes: string[] = [];
    for (let n = fromNumber; n <= toNumber; n += 1) {
      const range = getAhWeekRange(`AH-${n}`);
      if (range) displayCodes.push(range.code);
    }
    const [paymentWeeks, expenseWeeks, flowWeeks, turkeyWeeks, orderRows] = await Promise.all([
      prisma.payment.findMany({
        where: { weekCode: { not: null } },
        distinct: ["weekCode"],
        select: { weekCode: true },
      }),
      prisma.cashExpense.findMany({
        where: { weekCode: { not: null } },
        distinct: ["weekCode"],
        select: { weekCode: true },
      }),
      prisma.cashWeekFlow.findMany({ select: { weekCode: true } }),
      prisma.turkeyTransferMovement.findMany({
        distinct: ["weekCode"],
        select: { weekCode: true },
      }),
      prisma.order.findMany({
        where: mergeOrderWhere({ weekCode: { in: listAhWeekCodesUpTo(to) }, deletedAt: null }, scope),
        select: { weekCode: true, totalUsd: true, amountUsd: true, commissionUsd: true },
      }),
    ]);

    const codes = new Set<string>(displayCodes);
    for (const row of [...paymentWeeks, ...expenseWeeks, ...flowWeeks, ...turkeyWeeks]) {
      const code = row.weekCode?.trim();
      if (!code) continue;
      const n = parseAhWeekNumber(code);
      if (n != null && n <= toNumber) codes.add(code);
    }
    const weekCodes = [...codes].sort((a, b) => weekSortKey(a) - weekSortKey(b));
    const expenseRows = await prisma.cashExpense.findMany({
      where: {
        ...cashExpenseWhereForCountryScope(scope),
        weekCode: { in: weekCodes },
        status: "ACTIVE",
      },
      select: { id: true, weekCode: true, amount: true, currency: true, paymentMethod: true, notes: true },
    });
    const expensesByWeek = new Map<string, SimpleExpense[]>();
    for (const row of expenseRows) {
      const code = row.weekCode?.trim();
      if (!code) continue;
      const list = expensesByWeek.get(code) ?? [];
      list.push({
        id: row.id,
        amount: Number(row.amount),
        currency: row.currency === "USD" ? "USD" : "ILS",
        paymentMethod: row.paymentMethod,
        notes: row.notes,
      });
      expensesByWeek.set(code, list);
    }

    const [loadedFacts, fxDifferenceMovements, finance] = await Promise.all([
      loadSimpleWeekFacts(weekCodes, scope, expensesByWeek),
      loadPaymentFxDifferenceMovements({ scope, weekCodes: displayCodes }),
      loadFinanceSettingsSerialized("cash-flow-work-screen"),
    ]);
    const weekRate = Number(finance.finalDollarRate) || 0;
    const facts: WeekFacts[] = loadedFacts.facts;
    const ordersByWeek: Record<string, number> = {};
    for (const order of orderRows) {
      const code = order.weekCode?.trim();
      if (!code) continue;
      ordersByWeek[code] = roundMoney((ordersByWeek[code] ?? 0) + resolveOrderTotalUsd(order));
    }
    const projected = projectWeeks(facts, undefined, ordersByWeek);
    const settlementByWeek = accumulateTurkeySettlement(listAhWeekCodesUpTo(to), ordersByWeek, loadedFacts.turkeyByWeek);
    const factsByWeek = new Map(facts.map((row) => [row.week, row]));
    const weeks: SimpleCashFlowSnapshot[] = [];
    for (const code of displayCodes) {
      const current = projected[code];
      const fact = factsByWeek.get(code);
      const range = getAhWeekRange(code);
      if (!current || !fact || !range) continue;
      const obligation = loadedFacts.turkeyObligationUsd.get(code) ?? null;
      const ordersUsd = ordersByWeek[code] ?? 0;
      weeks.push({
        week: code,
        weekLabel: formatAhWeekLabel(code),
        weekStartYmd: range.from,
        ordersUsd,
        receipts: current.receipts,
        books: current.books,
        fxPurchasedUsd: current.fxPurchasedUsd,
        turkeyUnsourced: current.turkeyUnsourced,
        empty: !weekHasActivity(fact, ordersUsd),
        revision: movementRevision(fact, ordersUsd),
        activity: describeWeekActivity(fact),
        turkeyObligationUsd: obligation,
        turkeySettlement: settlementByWeek.get(code) ?? emptyTurkeySettlement(),
        fxDifferenceIls: sumFxDifferenceIls(fxDifferenceMovementsForWeeks(fxDifferenceMovements, [code])),
        work: buildWeekWorkState(fact, weekRate),
      });
    }
    return { ok: true, data: { from, to, weeks, summary: summarizeCashFlowWeeks(weeks) } };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "טעינת התזרים נכשלה" };
  }
}

async function currentWeek(week: string): Promise<SimpleCashFlowSnapshot | null> {
  const loaded = await loadSimpleCashFlowRangeAction(week, week);
  if (!loaded.ok) return null;
  return loaded.data.weeks[0] ?? null;
}

async function currentWeekRevision(week: string): Promise<string | null> {
  return (await currentWeek(week))?.revision ?? null;
}

async function rejectStaleRevision(
  week: string,
  expectedRevision: string,
): Promise<{ ok: false; error: string } | { ok: true; row: SimpleCashFlowSnapshot }> {
  const row = await currentWeek(week);
  if (row == null) return { ok: false, error: "לא ניתן לבדוק את השבוע לפני השמירה" };
  if (row.revision !== expectedRevision) {
    return { ok: false, error: "השבוע השתנה אחרי הטעינה. רעננו את המסך ושמרו שוב." };
  }
  return { ok: true, row };
}

export async function saveSimpleFxAction(input: {
  week: string;
  track: "PS" | "IL";
  ilsAmount: number;
  rate: number;
  purchasedUsd?: number;
  expectedRevision: string;
  fromUsd?: number;
  commissionUsd?: number;
}): Promise<{ ok: boolean; error?: string; revision?: string; snapshot?: SimpleCashFlowSnapshot }> {
  const me = await requireAuth();
  if (!isAdminUser(me) && !userHasAnyPermission(me, WRITE_PERMS)) {
    return { ok: false, error: "אין הרשאה" };
  }
  const wk = input.week.trim();
  if (!getAhWeekRange(wk)) return { ok: false, error: "שבוע לא תקין" };
  const rate = input.rate > 0 ? input.rate : ilFxRate(input.purchasedUsd ?? NaN, input.ilsAmount);
  if (!Number.isFinite(input.ilsAmount) || input.ilsAmount <= 0) {
    return { ok: false, error: "יש להזין סכום שקלים לרכישה" };
  }
  if (rate == null || rate <= 0) return { ok: false, error: "יש להזין שער המרה" };
  const loaded = await loadSimpleCashFlowRangeAction(wk, wk);
  const row = loaded.ok ? loaded.data.weeks[0] : null;
  if (!loaded.ok || !row) return { ok: false, error: loaded.ok ? "לא ניתן לחשב את השבוע" : loaded.error };
  if (row.revision !== input.expectedRevision) {
    return { ok: false, error: "השבוע השתנה אחרי הטעינה. רעננו את המסך ושמרו שוב." };
  }
  const availableIls = input.track === "IL" ? row.books.IL_ILS.closing : row.books.PS_ILS.closing;
  if (input.track !== "PS" && !fxPurchaseWithinBalance(availableIls, input.ilsAmount)) {
    return { ok: false, error: "רכישת המט\"ח גדולה מיתרת השקלים של אותו ספר" };
  }

  const preview = await previewFxPurchaseFromDb({
    weekCode: wk,
    track: input.track,
    ilsAmount: input.ilsAmount,
    rate,
    remainderCashIls: 0,
    remainderBankIls: 0,
  });
  if (!preview) return { ok: false, error: "לא ניתן לחשב את הרכישה" };

  const saved = await persistFxPurchase({
    week: wk,
    track: input.track,
    ilsAmount: input.ilsAmount,
    rate,
    remainderCashIls: Math.max(0, preview.remainderAfter),
    remainderBankIls: 0,
    remainderAction: "CASH",
    note: "בקרת תזרים",
    updatedById: me.id,
    createdByName: me.fullName ?? me.email ?? null,
    allowOverdraft: input.track === "PS",
  });
  if (!saved.ok) return saved;
  if (input.track === "PS") {
    const range = getAhWeekRange(wk);
    const savedCommission = row.work.ps.commissionInTurkey ? row.work.ps.commissionUsd : 0;
    const fromUsd =
      input.fromUsd != null && Number.isFinite(input.fromUsd)
        ? roundMoney(Math.max(0, input.fromUsd))
        : reconstructFromUsd(row.work.ps.savedTurkeyUsd, row.work.ps.fxUsd, savedCommission);
    const includedCommission =
      input.commissionUsd != null && Number.isFinite(input.commissionUsd)
        ? roundMoney(Math.max(0, input.commissionUsd))
        : savedCommission;
    const fresh = await loadSimpleCashFlowRangeAction(wk, wk);
    const next = fresh.ok ? fresh.data.weeks[0] : null;
    if (range && next) {
      try {
        await syncPsTurkeyFromSavedWork({
          week: wk,
          weekStartYmd: range.from,
          amount: roundMoney(fromUsd + next.work.ps.fxUsd + includedCommission),
          userId: me.id,
        });
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : "עדכון העברה לטורקיה PS נכשל" };
      }
    }
  }
  if (input.track === "IL") {
    const range = getAhWeekRange(wk);
    const fresh = await loadSimpleCashFlowRangeAction(wk, wk);
    const next = fresh.ok ? fresh.data.weeks[0] : null;
    if (range && next) {
      try {
        const ilDraft = {
          ...next.work.il,
          fromUsd:
            input.fromUsd != null && Number.isFinite(input.fromUsd)
              ? roundMoney(Math.max(0, input.fromUsd))
              : next.work.il.fromUsd,
          commissionUsd:
            input.commissionUsd != null && Number.isFinite(input.commissionUsd)
              ? roundMoney(Math.max(0, input.commissionUsd))
              : next.work.il.commissionUsd,
        };
        await syncIlTurkeyFromSavedWork({
          week: wk,
          weekStartYmd: range.from,
          amount: ilTurkeyUsd(ilDraft, next.work.il.fxUsd),
          userId: me.id,
        });
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : "עדכון העברה לטורקיה IL נכשל" };
      }
    }
  }
  invalidateFlowWeekLoadCache(wk, DEFAULT_WORK_COUNTRY);
  const fresh = await loadSimpleCashFlowRangeAction(wk, wk);
  const snapshot = fresh.ok ? fresh.data.weeks[0] : undefined;
  return { ok: true, revision: snapshot?.revision ?? row.revision, snapshot };
}

export async function saveSimpleTurkeyAction(input: {
  week: string;
  source: "PS" | "IL";
  amount: number;
  transferDate: string;
  expectedRevision: string;
}): Promise<{ ok: boolean; error?: string; revision?: string }> {
  const me = await requireAuth();
  if (!isAdminUser(me) && !userHasAnyPermission(me, WRITE_PERMS)) {
    return { ok: false, error: "אין הרשאה" };
  }
  if (!Number.isFinite(input.amount) || input.amount <= 0) {
    return { ok: false, error: "יש להזין סכום העברה" };
  }
  const fresh = await rejectStaleRevision(input.week.trim(), input.expectedRevision);
  if (!fresh.ok) return fresh;
  const sourceBook = input.source === "IL" ? "IL_USD" : "PS_USD";
  if (!movementWithinBalance(fresh.row.books[sourceBook].closing, input.amount)) {
    return { ok: false, error: "ההעברה לטורקיה גדולה מיתרת הדולר של אותו ספר" };
  }
  const saved = await persistTurkeyActualTransfer({
    week: input.week,
    currency: "USD",
    amount: input.amount,
    reference: input.source,
    notes: "בקרת תזרים",
    transferDate: input.transferDate,
    userId: me.id,
    allowOrdersSettlement: true,
  });
  if (!saved.ok) return saved;
  invalidateFlowWeekLoadCache(input.week.trim(), DEFAULT_WORK_COUNTRY);
  return { ok: true, revision: (await currentWeekRevision(input.week.trim())) ?? fresh.row.revision };
}

export async function saveSimpleCashMovementAction(input: {
  week: string;
  expectedRevision: string;
  amount: number;
  currency: "USD" | "ILS";
  paymentMethod: "CASH" | "BANK_TRANSFER";
  notes: string;
  dateYmd: string;
}): Promise<{ ok: boolean; error?: string; revision?: string }> {
  const fresh = await rejectStaleRevision(input.week.trim(), input.expectedRevision);
  if (!fresh.ok) return fresh;
  const charge = movementCharge(input);
  if (charge && !movementWithinBalance(fresh.row.books[charge.book].closing, charge.amount)) {
    return { ok: false, error: "הסכום גדול מיתרת הקופה" };
  }
  const commission = COMMISSION_NOTE.test(input.notes.trim());
  const fixed = commission ? commissionMovement(input.paymentMethod, input.amount) : null;
  const saved = await createCashExpenseAction({
    amount: fixed ? fixed.amount : input.amount,
    currency: fixed ? fixed.currency : input.currency,
    reason: "OTHER",
    paymentMethod: input.paymentMethod,
    notes: input.notes,
    dateYmd: input.dateYmd,
    week: input.week,
  });
  if (!saved.ok) return saved;
  return { ok: true, revision: (await currentWeekRevision(input.week.trim())) ?? fresh.row.revision };
}

