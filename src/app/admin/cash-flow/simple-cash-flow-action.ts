"use server";

import { isAdminUser, requireAuth, userHasAnyPermission } from "@/lib/admin-auth";
import { persistFxPurchase, persistTurkeyActualTransfer } from "@/app/admin/cash-flow/flow-persist-service";
import { createCashExpenseAction } from "@/app/admin/cash-expenses/actions";
import { computeFxRemainderAfterPurchase } from "@/lib/flow-control/flow-calculation-service";
import { invalidateFlowWeekLoadCache } from "@/lib/flow-control/flow-week-load-cache";
import { loadSimpleWeekFacts } from "@/lib/flow-control/simple-cash-flow-load";
import { loadFinanceSettingsSerialized } from "@/lib/financial-settings.server";
import { buildWeekWorkState } from "@/lib/flow-control/work-screen-plan";
import { buildCashWorkspaceWeek, type CashWorkspaceWeek } from "@/lib/flow-control/cash-workspace-engine";
import {
  booksFromClosing,
  chainCashFlowWeeks,
  computeCashFlowRange,
  rollupFromCashFlow,
  type CashFlowRangeResult,
  type CashFlowResult,
} from "@/lib/flow-control/cash-flow-formulas";
import { loadPaymentFxDifferenceMovements } from "@/lib/payment-fx-difference-load";
import { fxDifferenceMovementsForWeeks, sumFxDifferenceIls } from "@/lib/payment-fx-difference";
import {
  accumulateTurkeySettlement,
  COMMISSION_NOTE,
  commissionMovement,
  describeWeekActivity,
  emptyTurkeySettlement,
  ilFxRate,
  ilFxUsdEnteredCash,
  ilTurkeyCashOutUsd,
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
  countryScopeErrorMessage,
  mergeOrderWhere,
  mergePaymentWhere,
  requireExplicitCountryScope,
} from "@/lib/country-data-scope";
import { orderActiveNetUsd } from "@/lib/debt-withdrawal-order";
import { OS } from "@/lib/order-status-slugs";
import { formatAhWeekLabel, getAhWeekRange } from "@/lib/weeks/ah-week";
import { listAhWeekCodesUpTo, parseAhWeekNumber } from "@/lib/weeks/ah-week-nav";
import type { WorkCountryCode } from "@/lib/work-country";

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
  fxCashUsd: { PS: number; IL: number };
  ilTurkeyCashUsd: number;
  turkeyUnsourced: number;
  empty: boolean;
  revision: string;
  activity: WeekActivityView;
  turkeyObligationUsd: number | null;
  turkeySettlement: TurkeySettlement;
  fxDifferenceIls: number;
  work: import("@/lib/flow-control/work-screen-plan").WeekWorkState;
  workspace: CashWorkspaceWeek;
  facts: WeekFacts;
  calc: CashFlowResult;
};

export type SimpleCashFlowRange = {
  from: string;
  to: string;
  weeks: SimpleCashFlowSnapshot[];
  summary: PeriodSummary;
  rangeCalc: CashFlowRangeResult;
};

export async function loadSimpleCashFlowAction(
  week: string,
  workCountry?: WorkCountryCode | string | null,
): Promise<{ ok: true; data: SimpleCashFlowSnapshot } | { ok: false; error: string }> {
  const loaded = await loadSimpleCashFlowRangeAction(week, week, workCountry);
  if (!loaded.ok) return loaded;
  const row = loaded.data.weeks[0];
  if (!row) return { ok: false, error: "לא ניתן לחשב את השבוע" };
  return { ok: true, data: row };
}

export async function loadSimpleCashFlowRangeAction(
  fromWeek: string,
  toWeek: string,
  workCountry?: WorkCountryCode | string | null,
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
    const scope = requireExplicitCountryScope(workCountry);
    const displayCodes: string[] = [];
    for (let n = fromNumber; n <= toNumber; n += 1) {
      const range = getAhWeekRange(`AH-${n}`);
      if (range) displayCodes.push(range.code);
    }
    const [paymentWeeks, expenseWeeks, flowWeeks, turkeyWeeks, orderRows] = await Promise.all([
      prisma.payment.findMany({
        where: mergePaymentWhere({ weekCode: { not: null } }, scope),
        distinct: ["weekCode"],
        select: { weekCode: true },
      }),
      prisma.cashExpense.findMany({
        where: { ...cashExpenseWhereForCountryScope(scope), weekCode: { not: null } },
        distinct: ["weekCode"],
        select: { weekCode: true },
      }),
      prisma.cashWeekFlow.findMany({
        where: { countryCode: scope.workCountry },
        select: { weekCode: true },
      }),
      prisma.turkeyTransferMovement.findMany({
        where: { countryCode: scope.workCountry },
        distinct: ["weekCode"],
        select: { weekCode: true },
      }),
      prisma.order.findMany({
        where: mergeOrderWhere(
          { weekCode: { in: listAhWeekCodesUpTo(to) }, deletedAt: null, status: { not: OS.CANCELLED } },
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
      ordersByWeek[code] = roundMoney((ordersByWeek[code] ?? 0) + orderActiveNetUsd(order));
    }
    const projected = projectWeeks(facts, undefined, ordersByWeek);
    const formulaWeeks = chainCashFlowWeeks(facts);
    const formulaByWeek = new Map(formulaWeeks.map((row) => [row.week, row]));
    const settlementByWeek = accumulateTurkeySettlement(listAhWeekCodesUpTo(to), ordersByWeek, loadedFacts.turkeyByWeek);
    const factsByWeek = new Map(facts.map((row) => [row.week, row]));
    const weeks: SimpleCashFlowSnapshot[] = [];
    for (const code of displayCodes) {
      const current = projected[code];
      const calc = formulaByWeek.get(code);
      const fact = factsByWeek.get(code);
      const range = getAhWeekRange(code);
      if (!current || !calc || !fact || !range) continue;
      const obligation = loadedFacts.turkeyObligationUsd.get(code) ?? null;
      const ordersUsd = ordersByWeek[code] ?? 0;
      const books = rollupFromCashFlow(calc);
      weeks.push({
        week: code,
        weekLabel: formatAhWeekLabel(code),
        weekStartYmd: range.from,
        ordersUsd,
        receipts: current.receipts,
        books,
        fxPurchasedUsd: { PS: calc.movements.psPurchasedUsd, IL: calc.movements.ilPurchasedUsd },
        fxCashUsd: { PS: calc.movements.psPurchasedUsd, IL: calc.movements.ilPurchasedUsd },
        ilTurkeyCashUsd: ilTurkeyCashOutUsd(fact),
        turkeyUnsourced: current.turkeyUnsourced,
        empty: !weekHasActivity(fact, ordersUsd),
        revision: movementRevision(fact, ordersUsd),
        activity: describeWeekActivity(fact),
        turkeyObligationUsd: obligation,
        turkeySettlement: settlementByWeek.get(code) ?? emptyTurkeySettlement(),
        fxDifferenceIls: sumFxDifferenceIls(fxDifferenceMovementsForWeeks(fxDifferenceMovements, [code])),
        work: buildWeekWorkState(fact, weekRate),
        workspace: buildCashWorkspaceWeek(fact, { ...current, books }),
        facts: fact,
        calc,
      });
    }
    const rangeCalc = computeCashFlowRange(weeks.map((row) => row.calc));
    const summary = summarizeCashFlowWeeks(weeks);
    summary.closing = booksFromClosing(rangeCalc.closing);
    summary.fxPurchasedUsd = { PS: rangeCalc.movements.psPurchasedUsd, IL: rangeCalc.movements.ilPurchasedUsd };
    return { ok: true, data: { from, to, weeks, summary, rangeCalc } };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "טעינת התזרים נכשלה" };
  }
}

async function currentWeek(
  week: string,
  workCountry?: WorkCountryCode | string | null,
): Promise<SimpleCashFlowSnapshot | null> {
  const loaded = await loadSimpleCashFlowRangeAction(week, week, workCountry);
  if (!loaded.ok) return null;
  return loaded.data.weeks[0] ?? null;
}

async function currentWeekRevision(
  week: string,
  workCountry?: WorkCountryCode | string | null,
): Promise<string | null> {
  return (await currentWeek(week, workCountry))?.revision ?? null;
}

async function rejectStaleRevision(
  week: string,
  expectedRevision: string,
  workCountry?: WorkCountryCode | string | null,
): Promise<{ ok: false; error: string } | { ok: true; row: SimpleCashFlowSnapshot }> {
  const row = await currentWeek(week, workCountry);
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
  workCountry?: WorkCountryCode | string | null;
}): Promise<{ ok: boolean; error?: string; revision?: string; snapshot?: SimpleCashFlowSnapshot }> {
  const me = await requireAuth();
  if (!isAdminUser(me) && !userHasAnyPermission(me, WRITE_PERMS)) {
    return { ok: false, error: "אין הרשאה" };
  }
  const wk = input.week.trim();
  if (!getAhWeekRange(wk)) return { ok: false, error: "שבוע לא תקין" };
  if (!Number.isFinite(input.ilsAmount) || input.ilsAmount <= 0) {
    return { ok: false, error: "יש להזין סכום שקלים לרכישה" };
  }
  let purchasedUsd = input.purchasedUsd;
  let rate = input.rate;
  if (!Number.isFinite(rate) || rate <= 0) {
    if (input.track === "IL" && purchasedUsd != null && Number.isFinite(purchasedUsd) && purchasedUsd > 0) {
      const computed = ilFxRate(purchasedUsd, input.ilsAmount);
      if (computed == null || computed <= 0) return { ok: false, error: "לא ניתן לחשב את שער הרכישה מהסכומים שהוזנו" };
      rate = computed;
    } else {
      return { ok: false, error: "יש להזין שער רכישת מט\"ח" };
    }
  } else {
    rate = Math.round(rate * 10000) / 10000;
    purchasedUsd = roundMoney(input.ilsAmount / rate);
  }
  if (purchasedUsd == null || !Number.isFinite(purchasedUsd) || purchasedUsd <= 0) {
    return { ok: false, error: "לא ניתן לחשב את סכום הדולרים שנרכש" };
  }
  let fxScope;
  try {
    fxScope = requireExplicitCountryScope(input.workCountry);
  } catch (error) {
    return { ok: false, error: countryScopeErrorMessage(error) ?? "שמירת רכישת המט\"ח נכשלה" };
  }
  const loaded = await loadSimpleCashFlowRangeAction(wk, wk, fxScope.workCountry);
  const row = loaded.ok ? loaded.data.weeks[0] : null;
  if (!loaded.ok || !row) return { ok: false, error: loaded.ok ? "לא ניתן לחשב את השבוע" : loaded.error };
  if (row.revision !== input.expectedRevision) {
    return { ok: false, error: "השבוע השתנה אחרי הטעינה. רעננו את המסך ושמרו שוב." };
  }
  const availableIls = input.track === "IL" ? row.books.IL_ILS.closing : row.books.PS_ILS.closing;

  const saved = await persistFxPurchase({
    week: wk,
    track: input.track,
    ilsAmount: input.ilsAmount,
    rate,
    usdReceived: roundMoney(purchasedUsd),
    availableIlsOverride: availableIls,
    remainderCashIls: computeFxRemainderAfterPurchase(availableIls, input.ilsAmount),
    remainderBankIls: 0,
    remainderAction: "CASH",
    note: "בקרת תזרים",
    updatedById: me.id,
    createdByName: me.fullName ?? me.email ?? null,
    allowOverdraft: true,
    workCountry: fxScope.workCountry,
  });
  if (!saved.ok) {
    const error = (saved.error ?? "").replace(/^\[[^\]]+\]\s*/, "").trim();
    return { ok: false, error: error || "שמירת רכישת המט\"ח נכשלה" };
  }
  invalidateFlowWeekLoadCache(wk, fxScope.workCountry);
  const fresh = await loadSimpleCashFlowRangeAction(wk, wk, fxScope.workCountry);
  const snapshot = fresh.ok ? fresh.data.weeks[0] : undefined;
  return { ok: true, revision: snapshot?.revision ?? row.revision, snapshot };
}

export async function saveSimpleTurkeyAction(input: {
  week: string;
  source: "PS" | "IL";
  amount: number;
  transferDate: string;
  expectedRevision: string;
  workCountry?: WorkCountryCode | string | null;
}): Promise<{ ok: boolean; error?: string; revision?: string }> {
  const me = await requireAuth();
  if (!isAdminUser(me) && !userHasAnyPermission(me, WRITE_PERMS)) {
    return { ok: false, error: "אין הרשאה" };
  }
  if (!Number.isFinite(input.amount) || input.amount <= 0) {
    return { ok: false, error: "יש להזין סכום העברה" };
  }
  const fresh = await rejectStaleRevision(input.week.trim(), input.expectedRevision, input.workCountry);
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
    workCountry: input.workCountry,
  });
  if (!saved.ok) return saved;
  const turkeyScope = requireExplicitCountryScope(input.workCountry);
  invalidateFlowWeekLoadCache(input.week.trim(), turkeyScope.workCountry);
  return { ok: true, revision: (await currentWeekRevision(input.week.trim(), turkeyScope.workCountry)) ?? fresh.row.revision };
}

export async function saveSimpleCashMovementAction(input: {
  week: string;
  expectedRevision: string;
  amount: number;
  currency: "USD" | "ILS";
  paymentMethod: "CASH" | "BANK_TRANSFER";
  notes: string;
  dateYmd: string;
  workCountry?: WorkCountryCode | string | null;
}): Promise<{ ok: boolean; error?: string; revision?: string }> {
  const fresh = await rejectStaleRevision(input.week.trim(), input.expectedRevision, input.workCountry);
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
    workCountry: input.workCountry ?? undefined,
  });
  if (!saved.ok) return saved;
  return { ok: true, revision: (await currentWeekRevision(input.week.trim(), input.workCountry)) ?? fresh.row.revision };
}

