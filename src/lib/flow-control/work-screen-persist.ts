import "server-only";

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { parseFxPurchasesJson, sumFxPurchases } from "@/lib/flow-control/flow-calculation-service";
import type { FxPurchaseRecord } from "@/app/admin/cash-flow/flow-types";
import {
  createTurkeyTransferInTx,
  reverseTurkeyTransferInTx,
} from "@/lib/flow-control/turkey-transfer-balance-service";
import { resolveCashExpenseBusinessPeriod } from "@/lib/cash-expense-period";
import { requireExplicitCountryScope, type CountryScope } from "@/lib/country-data-scope";
import type { WorkCountryCode } from "@/lib/work-country";
import { roundMoney, type WeekFacts } from "@/lib/flow-control/simple-cash-flow";
import {
  WORK_CASH_OUT_NOTE,
  WORK_COMMISSION_IN_TURKEY_NOTE,
  WORK_TRANSFER_ILS_NOTE,
  WORK_TRANSFER_USD_NOTE,
  buildWeekWorkState,
  isWorkCommissionNote,
  fxPurchaseIdsForAssignedUsd,
  fxPurchaseIdsFullyConsumed,
  pendingFxUsd,
  planWorkSide,
  selectedFxToCashUsd,
  selectedFxUsd,
  turkeyAmountMatchesSources,
  turkeyAssignmentParts,
  unassignedFxPurchases,
  WORK_COMMISSION_NOTE,
  type WorkSideDraft,
} from "@/lib/flow-control/work-screen-plan";

type Tx = Prisma.TransactionClient;

export type WorkSaveInput = {
  week: string;
  weekStartYmd: string;
  expectedRevision: string;
  ps: WorkSideDraft;
  il: WorkSideDraft;
  psAvailableIls: number;
  ilAvailableIls: number;
  userId: string;
  userName: string | null;
  workCountry: WorkCountryCode | string;
};

function moneyDec(amount: number): Prisma.Decimal {
  return new Prisma.Decimal(roundMoney(amount).toFixed(4));
}

function trackOf(row: FxPurchaseRecord): "PS" | "IL" {
  return row.track === "IL" ? "IL" : "PS";
}

async function upsertExpense(
  tx: Tx,
  input: {
    week: string;
    weekStartYmd: string;
    existingIds: string[];
    amount: number;
    currency: "USD" | "ILS";
    paymentMethod: "CASH" | "BANK_TRANSFER";
    notes: string;
    userId: string;
    workCountry: WorkCountryCode | string;
  },
): Promise<void> {
  const scope = requireExplicitCountryScope(input.workCountry);
  const period = resolveCashExpenseBusinessPeriod({ dateYmd: input.weekStartYmd });
  const [keep, ...extra] = input.existingIds;
  for (const id of extra) {
    await tx.cashExpense.update({ where: { id }, data: { status: "CANCELLED" } });
  }
  if (input.amount === 0 || !Number.isFinite(input.amount)) {
    if (keep) await tx.cashExpense.update({ where: { id: keep }, data: { status: "CANCELLED" } });
    return;
  }
  if (keep) {
    await tx.cashExpense.update({
      where: { id: keep },
      data: {
        amount: moneyDec(input.amount),
        currency: input.currency,
        paymentMethod: input.paymentMethod,
        notes: input.notes,
        weekCode: input.week,
        status: "ACTIVE",
      },
    });
    return;
  }
  await tx.cashExpense.create({
    data: {
      countryCode: scope.workCountry,
      weekCode: input.week,
      currency: input.currency,
      amount: moneyDec(input.amount),
      reason: "OTHER",
      paymentMethod: input.paymentMethod,
      notes: input.notes,
      expenseDate: period.expenseDate,
      createdById: input.userId,
      expenseOwnerUserId: input.userId,
    },
  });
}

async function saveUsdCommission(
  tx: Tx,
  input: {
    week: string;
    weekStartYmd: string;
    expenses: Array<{ id: string; amount: unknown; currency: string; paymentMethod: string; notes: string | null }>;
    cash: boolean;
    amount: number;
    userId: string;
    workCountry: WorkCountryCode | string;
  },
): Promise<void> {
  const method = input.cash ? "CASH" : "BANK_TRANSFER";
  const rows = input.expenses.filter((row) => {
    if (!isWorkCommissionNote(row.notes) || row.currency !== "USD") return false;
    const cash = row.paymentMethod.trim().toUpperCase() === "CASH";
    return input.cash ? cash : !cash;
  });
  const historical = rows.filter((row) => (row.notes ?? "").trim() === WORK_COMMISSION_IN_TURKEY_NOTE);
  const current = rows.filter((row) => (row.notes ?? "").trim() === WORK_COMMISSION_NOTE);
  const historicalAmount = roundMoney(historical.reduce((sum, row) => sum + Number(row.amount), 0));
  if (historicalAmount > 0) {
    const extra = roundMoney(Math.max(0, roundMoney(input.amount) - historicalAmount));
    await upsertExpense(tx, {
      week: input.week,
      weekStartYmd: input.weekStartYmd,
      existingIds: current.map((row) => row.id),
      amount: extra,
      currency: "USD",
      paymentMethod: method,
      notes: WORK_COMMISSION_NOTE,
      userId: input.userId,
      workCountry: input.workCountry,
    });
    return;
  }
  await upsertExpense(tx, {
    week: input.week,
    weekStartYmd: input.weekStartYmd,
    existingIds: rows.map((row) => row.id),
    amount: roundMoney(input.amount),
    currency: "USD",
    paymentMethod: method,
    notes: WORK_COMMISSION_NOTE,
    userId: input.userId,
    workCountry: input.workCountry,
  });
}

export async function syncPsTurkeyFromSavedWork(input: {
  week: string;
  weekStartYmd: string;
  amount: number;
  userId: string;
  workCountry: WorkCountryCode | string;
}): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await syncTurkey(tx, {
      week: input.week,
      weekStartYmd: input.weekStartYmd,
      source: "PS",
      amount: input.amount,
      userId: input.userId,
      workCountry: input.workCountry,
    });
  });
}

export async function syncIlTurkeyFromSavedWork(input: {
  week: string;
  weekStartYmd: string;
  amount: number;
  userId: string;
  workCountry: WorkCountryCode | string;
}): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await syncTurkey(tx, {
      week: input.week,
      weekStartYmd: input.weekStartYmd,
      source: "IL",
      amount: input.amount,
      userId: input.userId,
      workCountry: input.workCountry,
    });
  });
}

async function loadWeekFacts(tx: Tx, week: string, workCountry: WorkCountryCode | string): Promise<WeekFacts> {
  const scope = requireExplicitCountryScope(workCountry);
  const [flow, expenses, turkey] = await Promise.all([
    tx.cashWeekFlow.findUnique({
      where: { countryCode_weekCode: { countryCode: scope.workCountry, weekCode: week } },
      select: { fxPurchases: true },
    }),
    loadWeekExpenses(tx, week, workCountry),
    tx.turkeyTransferMovement.findMany({
      where: { countryCode: scope.workCountry, weekCode: week },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, type: true, currency: true, amount: true, reference: true, metadata: true },
    }),
  ]);
  return {
    week,
    intake: {},
    expenses: expenses.map((row) => ({
      id: row.id,
      amount: Number(row.amount),
      currency: row.currency === "ILS" ? "ILS" : "USD",
      paymentMethod: row.paymentMethod,
      notes: row.notes,
    })),
    fx: parseFxPurchasesJson(flow?.fxPurchases ?? null).map((row) => ({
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
    })),
    turkey: turkey.map((row) => ({
      id: row.id,
      type: row.type,
      currency: row.currency === "ILS" ? "ILS" : "USD",
      amount: Number(row.amount),
      reference: row.reference,
      metadata: turkeyAssignment(row.metadata),
    })),
  };
}

function turkeyAssignment(raw: Prisma.JsonValue | null | undefined): WeekFacts["turkey"][number]["metadata"] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  return {
    assignedFxIds: Array.isArray(value.assignedFxIds)
      ? value.assignedFxIds.map((id) => String(id)).filter(Boolean)
      : undefined,
    assignedFxUsd: Number.isFinite(Number(value.assignedFxUsd)) ? Number(value.assignedFxUsd) : undefined,
    assignedCommissionUsd: Number.isFinite(Number(value.assignedCommissionUsd))
      ? Number(value.assignedCommissionUsd)
      : undefined,
    fromUsd: Number.isFinite(Number(value.fromUsd)) ? Number(value.fromUsd) : undefined,
    commissionDeducted: value.commissionDeducted === true,
    reversedMovementId: typeof value.reversedMovementId === "string" ? value.reversedMovementId : undefined,
  };
}

async function assignFxPurchases(
  tx: Tx,
  input: { week: string; track: "PS" | "IL"; purchaseIds: string[]; transferId: string; userId: string; workCountry: WorkCountryCode | string },
): Promise<void> {
  if (input.purchaseIds.length === 0) return;
  const scope = requireExplicitCountryScope(input.workCountry);
  const flow = await tx.cashWeekFlow.findUnique({
    where: { countryCode_weekCode: { countryCode: scope.workCountry, weekCode: input.week } },
  });
  const current = parseFxPurchasesJson(flow?.fxPurchases ?? null);
  const ids = new Set(input.purchaseIds);
  const next = current.map((row) =>
    ids.has(row.id) && trackOf(row) === input.track ? { ...row, turkeyTransferId: input.transferId } : row,
  );
  const totals = sumFxPurchases(next, "PS");
  await tx.cashWeekFlow.upsert({
    where: { countryCode_weekCode: { countryCode: scope.workCountry, weekCode: input.week } },
    create: {
      countryCode: scope.workCountry,
      weekCode: input.week,
      fxPurchases: next as unknown as Prisma.InputJsonValue,
      fxPurchaseIls: moneyDec(totals.ils),
      fxPurchaseUsd: moneyDec(totals.usd),
      updatedById: input.userId,
    },
    update: {
      fxPurchases: next as unknown as Prisma.InputJsonValue,
      fxPurchaseIls: moneyDec(totals.ils),
      fxPurchaseUsd: moneyDec(totals.usd),
      updatedById: input.userId,
    },
  });
}

async function allocateIlFxToCash(
  tx: Tx,
  input: { week: string; amount: number; assignedFxUsd: number; userId: string; workCountry: WorkCountryCode | string },
): Promise<void> {
  const cashAmount = roundMoney(Math.max(0, input.amount));
  if (!(cashAmount > 0)) return;
  const scope = requireExplicitCountryScope(input.workCountry);
  const flow = await tx.cashWeekFlow.findUnique({
    where: { countryCode_weekCode: { countryCode: scope.workCountry, weekCode: input.week } },
  });
  if (!flow) throw new Error("לא נמצאה רכישת מט״ח להעברה לקופת IL");
  const current = parseFxPurchasesJson(flow.fxPurchases ?? null);
  let turkeyLeft = roundMoney(Math.max(0, input.assignedFxUsd));
  let cashLeft = cashAmount;
  const next = current.map((row) => {
    if (trackOf(row) !== "IL") return row;
    const usd = roundMoney(
      Number(row.usdReceived) > 0
        ? Number(row.usdReceived)
        : Number(row.rate) > 0
          ? Number(row.ilsAmount) / Number(row.rate)
          : 0,
    );
    const turkeyTake = roundMoney(Math.min(usd, turkeyLeft));
    turkeyLeft = roundMoney(Math.max(0, turkeyLeft - turkeyTake));
    if (!row.allocationTracked || cashLeft <= 0.001) return row;
    const already = roundMoney(Math.max(0, row.usdToCash ?? 0));
    const room = roundMoney(Math.max(0, usd - turkeyTake - already));
    const add = roundMoney(Math.min(room, cashLeft));
    cashLeft = roundMoney(Math.max(0, cashLeft - add));
    return { ...row, usdToCash: roundMoney(already + add) };
  });
  if (cashLeft > 0.01) throw new Error("לא ניתן להעביר לקופת IL יותר ממט״ח הזמין");
  const totals = sumFxPurchases(next, "PS");
  await tx.cashWeekFlow.update({
    where: { countryCode_weekCode: { countryCode: scope.workCountry, weekCode: input.week } },
    data: {
      fxPurchases: next as unknown as Prisma.InputJsonValue,
      fxPurchaseIls: moneyDec(totals.ils),
      fxPurchaseUsd: moneyDec(totals.usd),
      updatedById: input.userId,
    },
  });
}

async function clearFxAssignments(tx: Tx, week: string, userId: string, workCountry: WorkCountryCode | string): Promise<void> {
  const scope = requireExplicitCountryScope(workCountry);
  const flow = await tx.cashWeekFlow.findUnique({
    where: { countryCode_weekCode: { countryCode: scope.workCountry, weekCode: week } },
  });
  const current = parseFxPurchasesJson(flow?.fxPurchases ?? null);
  if (!current.some((row) => row.turkeyTransferId || (row.usdToCash ?? 0) > 0)) return;
  const next = current.map((row) => {
    const { turkeyTransferId: _assigned, ...rest } = row;
    return { ...rest, usdToCash: row.allocationTracked ? 0 : rest.usdToCash };
  });
  const totals = sumFxPurchases(next, "PS");
  await tx.cashWeekFlow.update({
    where: { countryCode_weekCode: { countryCode: scope.workCountry, weekCode: week } },
    data: {
      fxPurchases: next as unknown as Prisma.InputJsonValue,
      fxPurchaseIls: moneyDec(totals.ils),
      fxPurchaseUsd: moneyDec(totals.usd),
      updatedById: userId,
    },
  });
}

async function appendTurkeyTransfer(
  tx: Tx,
  input: {
    week: string;
    weekStartYmd: string;
    source: "PS" | "IL";
    amount: number;
    userId: string;
    metadata: Prisma.InputJsonValue;
    workCountry: WorkCountryCode | string;
  },
): Promise<string | null> {
  if (!(input.amount > 0)) return null;
  const created = await createTurkeyTransferInTx(tx, {
    weekCode: input.week,
    currency: "USD",
    amount: input.amount,
    userId: input.userId,
    reference: input.source,
    notes: "בקרת תזרים",
    transferDate: resolveCashExpenseBusinessPeriod({ dateYmd: input.weekStartYmd }).expenseDate,
    allowOrdersSettlement: true,
    metadata: input.metadata,
    workCountry: requireExplicitCountryScope(input.workCountry).workCountry,
  });
  return created.id;
}

async function reverseOpenTurkeyTransfers(
  tx: Tx,
  week: string,
  userId: string,
  workCountry: WorkCountryCode | string,
): Promise<void> {
  const scope = requireExplicitCountryScope(workCountry);
  const rows = await tx.turkeyTransferMovement.findMany({
    where: { countryCode: scope.workCountry, weekCode: week, currency: "USD" },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const reversed = new Set<string>();
  for (const row of rows) {
    if (row.type !== "TRANSFER_REVERSAL") continue;
    const meta = row.metadata as { reversedMovementId?: string } | null;
    if (meta?.reversedMovementId) reversed.add(meta.reversedMovementId);
  }
  for (const row of rows) {
    if (row.type !== "TRANSFER_TO_TURKEY" || reversed.has(row.id)) continue;
    await reverseTurkeyTransferInTx(tx, {
      movementId: row.id,
      userId,
      reason: "ביטול מסך עבודה",
    });
  }
}

async function syncTurkey(
  tx: Tx,
  input: {
    week: string;
    weekStartYmd: string;
    source: "PS" | "IL";
    amount: number;
    userId: string;
    workCountry: WorkCountryCode | string;
  },
): Promise<void> {
  await appendTurkeyTransfer(tx, {
    ...input,
    metadata: { assignedFxUsd: 0, assignedCommissionUsd: 0, fromUsd: input.amount, commissionDeducted: true },
  });
}

async function loadWeekExpenses(tx: Tx, week: string, workCountry: WorkCountryCode | string) {
  const scope = requireExplicitCountryScope(workCountry);
  return tx.cashExpense.findMany({
    where: { countryCode: scope.workCountry, weekCode: week, status: "ACTIVE" },
    select: { id: true, amount: true, currency: true, paymentMethod: true, notes: true },
  });
}

export async function persistWorkScreen(input: WorkSaveInput): Promise<void> {
  await prisma.$transaction(
    async (tx) => {
      const facts = await loadWeekFacts(tx, input.week, input.workCountry);
      const work = buildWeekWorkState(facts, 0);
      const expenses = await loadWeekExpenses(tx, input.week, input.workCountry);
      const ids = (predicate: (row: (typeof expenses)[number]) => boolean) =>
        expenses.filter(predicate).map((row) => row.id);

      await saveUsdCommission(tx, {
        week: input.week,
        weekStartYmd: input.weekStartYmd,
        expenses,
        cash: true,
        amount: input.ps.commissionUsd,
        userId: input.userId,
        workCountry: input.workCountry,
      });
      const ilCommissionIls =
        input.il.commissionIls > 0
          ? input.il.commissionDirection === "IN"
            ? -roundMoney(Math.abs(input.il.commissionIls))
            : roundMoney(Math.abs(input.il.commissionIls))
          : 0;
      await saveUsdCommission(tx, {
        week: input.week,
        weekStartYmd: input.weekStartYmd,
        expenses,
        cash: false,
        amount: input.il.commissionUsd,
        userId: input.userId,
        workCountry: input.workCountry,
      });
      await upsertExpense(tx, {
        week: input.week,
        weekStartYmd: input.weekStartYmd,
        existingIds: ids(
          (row) =>
            isWorkCommissionNote(row.notes) &&
            row.paymentMethod.trim().toUpperCase() !== "CASH" &&
            row.currency !== "USD",
        ),
        amount: ilCommissionIls,
        currency: "ILS",
        paymentMethod: "BANK_TRANSFER",
        notes: WORK_COMMISSION_NOTE,
        userId: input.userId,
        workCountry: input.workCountry,
      });
      await upsertExpense(tx, {
        week: input.week,
        weekStartYmd: input.weekStartYmd,
        existingIds: ids((row) => (row.notes ?? "").trim() === WORK_TRANSFER_USD_NOTE),
        amount: input.ps.transferUsd,
        currency: "USD",
        paymentMethod: "CASH",
        notes: WORK_TRANSFER_USD_NOTE,
        userId: input.userId,
        workCountry: input.workCountry,
      });
      await upsertExpense(tx, {
        week: input.week,
        weekStartYmd: input.weekStartYmd,
        existingIds: ids((row) => (row.notes ?? "").trim() === WORK_TRANSFER_ILS_NOTE),
        amount: input.ps.transferIls,
        currency: "ILS",
        paymentMethod: "CASH",
        notes: WORK_TRANSFER_ILS_NOTE,
        userId: input.userId,
        workCountry: input.workCountry,
      });
      await upsertExpense(tx, {
        week: input.week,
        weekStartYmd: input.weekStartYmd,
        existingIds: ids((row) => (row.notes ?? "").trim() === WORK_CASH_OUT_NOTE && row.currency === "USD"),
        amount: input.ps.cashOutUsd,
        currency: "USD",
        paymentMethod: "CASH",
        notes: WORK_CASH_OUT_NOTE,
        userId: input.userId,
        workCountry: input.workCountry,
      });
      await upsertExpense(tx, {
        week: input.week,
        weekStartYmd: input.weekStartYmd,
        existingIds: ids((row) => (row.notes ?? "").trim() === WORK_CASH_OUT_NOTE && row.currency !== "USD"),
        amount: input.ps.cashOutIls,
        currency: "ILS",
        paymentMethod: "CASH",
        notes: WORK_CASH_OUT_NOTE,
        userId: input.userId,
        workCountry: input.workCountry,
      });

      const psDraft: WorkSideDraft = {
        ...work.ps,
        fromUsd: roundMoney(input.ps.fromUsd),
        commissionUsd: roundMoney(input.ps.commissionUsd),
        transferUsd: roundMoney(input.ps.transferUsd),
        transferIls: roundMoney(input.ps.transferIls),
        cashOutUsd: roundMoney(input.ps.cashOutUsd),
        cashOutIls: roundMoney(input.ps.cashOutIls),
        fxTransferUsd: roundMoney(input.ps.fxTransferUsd),
        fxTransferUsdManual: Boolean(input.ps.fxTransferUsdManual),
        turkeyUsd: roundMoney(input.ps.turkeyUsd),
        turkeyUsdManual: Boolean(input.ps.turkeyUsdManual),
        commissionInTurkey: work.ps.commissionInTurkey,
      };
      const ilDraft: WorkSideDraft = {
        ...work.il,
        fromUsd: roundMoney(input.il.fromUsd),
        commissionUsd: roundMoney(input.il.commissionUsd),
        commissionIls: roundMoney(input.il.commissionIls),
        commissionDirection: input.il.commissionDirection,
        commissionInTurkey: input.il.commissionInTurkey || work.il.commissionInTurkey,
        fxTransferUsd: roundMoney(input.il.fxTransferUsd),
        fxTransferUsdManual: Boolean(input.il.fxTransferUsdManual),
        fxToCashUsd: roundMoney(input.il.fxToCashUsd ?? 0),
        fxTrackedUsd: work.il.fxTrackedUsd,
        assignedTrackedFxUsd: work.il.assignedTrackedFxUsd,
        fxSavedToCashUsd: work.il.fxSavedToCashUsd,
        turkeyUsd: roundMoney(input.il.turkeyUsd),
        turkeyUsdManual: Boolean(input.il.turkeyUsdManual),
      };
      if (psDraft.turkeyUsdManual && psDraft.turkeyUsd > 0 && !turkeyAmountMatchesSources(psDraft, "PS")) {
        throw new Error("סכום ההעברה לטורקיה ב-PS אינו תואם לדולר מהקופה, למט״ח שנבחר ולעמלה שנוכתה");
      }
      if (ilDraft.turkeyUsdManual && ilDraft.turkeyUsd > 0 && !turkeyAmountMatchesSources(ilDraft, "IL")) {
        throw new Error("סכום ההעברה לטורקיה ב-IL אינו תואם לדולר מהקופה, למט״ח שנבחר ולעמלה שנוכתה");
      }
      const psPlan = planWorkSide({ usd: 0, ils: 0 }, psDraft, "PS");
      const ilPlan = planWorkSide({ usd: 0, ils: 0 }, ilDraft, "IL");
      const psFx = facts.fx.filter((row) => row.track !== "IL");
      const ilFx = facts.fx.filter((row) => row.track === "IL");
      const psUnassigned = unassignedFxPurchases(
        psFx,
        facts.turkey,
        "PS",
        work.ps.savedTurkeyUsd,
        work.ps.assignedCommissionUsd,
      );
      const ilUnassigned = unassignedFxPurchases(
        ilFx,
        facts.turkey,
        "IL",
        work.il.savedTurkeyUsd,
        work.il.assignedCommissionUsd,
      );
      const psParts = turkeyAssignmentParts(psDraft, "PS");
      const ilParts = turkeyAssignmentParts(ilDraft, "IL");
      if (selectedFxUsd(psDraft, "PS") - pendingFxUsd(psDraft, "PS") > 0.01) {
        throw new Error("לא ניתן להעביר יותר ממט״ח PS הזמין");
      }
      if (selectedFxUsd(ilDraft, "IL") + selectedFxToCashUsd(ilDraft, "IL") - pendingFxUsd(ilDraft, "IL") > 0.01) {
        throw new Error("לא ניתן להעביר יותר ממט״ח IL הזמין");
      }
      const psAssignedIds = fxPurchaseIdsForAssignedUsd(psUnassigned, psParts.assignedFxUsd);
      const ilAssignedIds = fxPurchaseIdsForAssignedUsd(ilUnassigned, ilParts.assignedFxUsd);
      const psConsumedIds = fxPurchaseIdsFullyConsumed(psUnassigned, psParts.assignedFxUsd);
      const ilConsumedIds = fxPurchaseIdsFullyConsumed(ilUnassigned, ilParts.assignedFxUsd);
      const psTransferId = await appendTurkeyTransfer(tx, {
        week: input.week,
        weekStartYmd: input.weekStartYmd,
        source: "PS",
        amount: psPlan.turkeyUsd,
        userId: input.userId,
        metadata: {
          assignedFxIds: psAssignedIds,
          assignedFxUsd: psParts.assignedFxUsd,
          assignedCommissionUsd: psParts.assignedCommissionUsd,
          fromUsd: psParts.fromUsd,
          commissionDeducted: !psDraft.commissionInTurkey,
        },
        workCountry: input.workCountry,
      });
      const ilTransferId = await appendTurkeyTransfer(tx, {
        week: input.week,
        weekStartYmd: input.weekStartYmd,
        source: "IL",
        amount: ilPlan.turkeyUsd,
        userId: input.userId,
        metadata: {
          assignedFxIds: ilAssignedIds,
          assignedFxUsd: ilParts.assignedFxUsd,
          assignedCommissionUsd: ilParts.assignedCommissionUsd,
          fromUsd: ilParts.fromUsd,
          commissionDeducted: !ilDraft.commissionInTurkey,
        },
        workCountry: input.workCountry,
      });
      if (psTransferId) {
        await assignFxPurchases(tx, {
          week: input.week,
          track: "PS",
          purchaseIds: psConsumedIds,
          transferId: psTransferId,
          userId: input.userId,
          workCountry: input.workCountry,
        });
      }
      if (ilTransferId) {
        await assignFxPurchases(tx, {
          week: input.week,
          track: "IL",
          purchaseIds: ilConsumedIds,
          transferId: ilTransferId,
          userId: input.userId,
          workCountry: input.workCountry,
        });
      }
      await allocateIlFxToCash(tx, {
        week: input.week,
        amount: selectedFxToCashUsd(ilDraft, "IL"),
        assignedFxUsd: roundMoney(work.il.assignedFxUsd + (ilTransferId ? ilParts.assignedFxUsd : 0)),
        userId: input.userId,
        workCountry: input.workCountry,
      });

      try {
        await tx.auditLog.create({
          data: {
            userId: input.userId,
            actionType: "CASHFLOW_WORK_SAVED",
            entityType: "CashWeekFlow",
            entityId: input.week,
            newValue: {
              week: input.week,
              ps: input.ps,
              il: input.il,
              turkeyPs: psPlan.turkeyUsd,
              turkeyIl: ilPlan.turkeyUsd,
              purchasedPs: work.ps.fxUsd,
              purchasedIl: work.il.fxUsd,
            } as Prisma.InputJsonValue,
          },
        });
      } catch {
        /* audit table optional in dev */
      }
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );
}

export async function cancelWorkScreen(input: {
  week: string;
  weekStartYmd: string;
  userId: string;
  userName: string | null;
  workCountry: WorkCountryCode | string;
}): Promise<void> {
  await prisma.$transaction(
    async (tx) => {
      const expenses = await loadWeekExpenses(tx, input.week, input.workCountry);
      const ids = (predicate: (row: (typeof expenses)[number]) => boolean) =>
        expenses.filter(predicate).map((row) => row.id);
      await upsertExpense(tx, {
        week: input.week,
        weekStartYmd: input.weekStartYmd,
        existingIds: ids((row) => isWorkCommissionNote(row.notes) && row.paymentMethod.trim().toUpperCase() === "CASH"),
        amount: 0,
        currency: "USD",
        paymentMethod: "CASH",
        notes: WORK_COMMISSION_NOTE,
        userId: input.userId,
        workCountry: input.workCountry,
      });
      await upsertExpense(tx, {
        week: input.week,
        weekStartYmd: input.weekStartYmd,
        existingIds: ids((row) => isWorkCommissionNote(row.notes) && row.paymentMethod.trim().toUpperCase() !== "CASH"),
        amount: 0,
        currency: "ILS",
        paymentMethod: "BANK_TRANSFER",
        notes: WORK_COMMISSION_NOTE,
        userId: input.userId,
        workCountry: input.workCountry,
      });
      await upsertExpense(tx, {
        week: input.week,
        weekStartYmd: input.weekStartYmd,
        existingIds: ids((row) => (row.notes ?? "").trim() === WORK_TRANSFER_USD_NOTE),
        amount: 0,
        currency: "USD",
        paymentMethod: "CASH",
        notes: WORK_TRANSFER_USD_NOTE,
        userId: input.userId,
        workCountry: input.workCountry,
      });
      await upsertExpense(tx, {
        week: input.week,
        weekStartYmd: input.weekStartYmd,
        existingIds: ids((row) => (row.notes ?? "").trim() === WORK_TRANSFER_ILS_NOTE),
        amount: 0,
        currency: "ILS",
        paymentMethod: "CASH",
        notes: WORK_TRANSFER_ILS_NOTE,
        userId: input.userId,
        workCountry: input.workCountry,
      });
      await upsertExpense(tx, {
        week: input.week,
        weekStartYmd: input.weekStartYmd,
        existingIds: ids((row) => (row.notes ?? "").trim() === WORK_CASH_OUT_NOTE && row.currency === "USD"),
        amount: 0,
        currency: "USD",
        paymentMethod: "CASH",
        notes: WORK_CASH_OUT_NOTE,
        userId: input.userId,
        workCountry: input.workCountry,
      });
      await upsertExpense(tx, {
        week: input.week,
        weekStartYmd: input.weekStartYmd,
        existingIds: ids((row) => (row.notes ?? "").trim() === WORK_CASH_OUT_NOTE && row.currency !== "USD"),
        amount: 0,
        currency: "ILS",
        paymentMethod: "CASH",
        notes: WORK_CASH_OUT_NOTE,
        userId: input.userId,
        workCountry: input.workCountry,
      });
      await reverseOpenTurkeyTransfers(tx, input.week, input.userId, input.workCountry);
      await clearFxAssignments(tx, input.week, input.userId, input.workCountry);
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );
}
