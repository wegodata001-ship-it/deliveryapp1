import "server-only";

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  computeFxUsdReceived,
  parseFxPurchasesJson,
  sumFxPurchases,
} from "@/lib/flow-control/flow-calculation-service";
import type { FxPurchaseRecord } from "@/app/admin/cash-flow/flow-types";
import {
  createTurkeyTransferInTx,
  reverseTurkeyTransferInTx,
} from "@/lib/flow-control/turkey-transfer-balance-service";
import { resolveCashExpenseBusinessPeriod } from "@/lib/cash-expense-period";
import { resolveCountryScopeFromCode } from "@/lib/country-data-scope";
import { DEFAULT_WORK_COUNTRY } from "@/lib/work-country";
import { roundMoney } from "@/lib/flow-control/simple-cash-flow";
import {
  WORK_CASH_OUT_NOTE,
  WORK_COMMISSION_IN_TURKEY_NOTE,
  WORK_FX_NOTE,
  WORK_TRANSFER_ILS_NOTE,
  WORK_TRANSFER_USD_NOTE,
  isWorkCommissionNote,
  WORK_COMMISSION_NOTE,
  planWorkScreen,
  purchaseRateFromAmounts,
  purchaseRateFromDraft,
  purchasedUsdFromDraft,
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
};

function moneyDec(amount: number): Prisma.Decimal {
  return new Prisma.Decimal(roundMoney(amount).toFixed(4));
}

function trackOf(row: FxPurchaseRecord): "PS" | "IL" {
  return row.track === "IL" ? "IL" : "PS";
}

async function writeWorkFx(
  tx: Tx,
  input: {
    week: string;
    track: "PS" | "IL";
    ilsAmount: number;
    rate: number;
    usdReceived?: number;
    availableIls: number;
    userId: string;
    userName: string | null;
  },
): Promise<void> {
  const scope = resolveCountryScopeFromCode(DEFAULT_WORK_COUNTRY);
  const flow = await tx.cashWeekFlow.findUnique({
    where: { countryCode_weekCode: { countryCode: scope.workCountry, weekCode: input.week } },
  });
  const current = parseFxPurchasesJson(flow?.fxPurchases ?? null);
  const kept = current.filter((row) => trackOf(row) !== input.track);
  const existing = current.filter((row) => trackOf(row) === input.track);
  const next = [...kept];
  if (input.ilsAmount > 0 && (input.rate > 0 || (input.usdReceived ?? 0) > 0)) {
    const previous = existing[0];
    const rate = input.rate > 0 ? input.rate : purchaseRateFromAmounts(input.usdReceived ?? 0, input.ilsAmount);
    const usdReceived =
      input.usdReceived && input.usdReceived > 0
        ? roundMoney(input.usdReceived)
        : computeFxUsdReceived(input.ilsAmount, rate);
    const remainderAfter = roundMoney(input.availableIls - input.ilsAmount);
    next.push({
      id: previous?.id ?? `fx-work-${input.track}-${input.week}`,
      track: input.track,
      ilsAmount: input.ilsAmount,
      usdReceived,
      rate,
      remainderCashIls: Math.max(0, remainderAfter),
      remainderBankIls: 0,
      remainderAction: "CASH",
      availableIlsBefore: input.availableIls,
      remainingIlsAfter: remainderAfter,
      commissionUsd: 0,
      commissionIls: 0,
      note: WORK_FX_NOTE,
      createdById: previous?.createdById ?? input.userId,
      createdByName: previous?.createdByName ?? input.userName ?? undefined,
      createdAt: previous?.createdAt ?? new Date().toISOString(),
      editedAt: previous ? new Date().toISOString() : undefined,
      editedById: previous ? input.userId : undefined,
      editedByName: previous ? input.userName ?? undefined : undefined,
    });
  }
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
  },
): Promise<void> {
  const scope = resolveCountryScopeFromCode(DEFAULT_WORK_COUNTRY);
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

export async function syncPsTurkeyFromSavedWork(input: {
  week: string;
  weekStartYmd: string;
  amount: number;
  userId: string;
}): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await syncTurkey(tx, {
      week: input.week,
      weekStartYmd: input.weekStartYmd,
      source: "PS",
      amount: input.amount,
      userId: input.userId,
    });
  });
}

export async function syncIlTurkeyFromSavedWork(input: {
  week: string;
  weekStartYmd: string;
  amount: number;
  userId: string;
}): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await syncTurkey(tx, {
      week: input.week,
      weekStartYmd: input.weekStartYmd,
      source: "IL",
      amount: input.amount,
      userId: input.userId,
    });
  });
}

async function syncTurkey(
  tx: Tx,
  input: {
    week: string;
    weekStartYmd: string;
    source: "PS" | "IL";
    amount: number;
    userId: string;
  },
): Promise<void> {
  const rows = await tx.turkeyTransferMovement.findMany({
    where: { countryCode: "TR", weekCode: input.week, currency: "USD", reference: input.source },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const reversed = new Set<string>();
  for (const row of rows) {
    if (row.type !== "TRANSFER_REVERSAL") continue;
    const meta = row.metadata as { reversedMovementId?: string } | null;
    if (meta?.reversedMovementId) reversed.add(meta.reversedMovementId);
  }
  const open = rows.filter((row) => row.type === "TRANSFER_TO_TURKEY" && !reversed.has(row.id));
  const current = roundMoney(open.reduce((sum, row) => sum + Number(row.amount), 0));
  if (Math.abs(current - input.amount) <= 0.001 && open.length <= 1) return;
  for (const row of open) {
    await reverseTurkeyTransferInTx(tx, {
      movementId: row.id,
      userId: input.userId,
      reason: "עדכון מסך עבודה",
    });
  }
  if (input.amount > 0) {
    await createTurkeyTransferInTx(tx, {
      weekCode: input.week,
      currency: "USD",
      amount: input.amount,
      userId: input.userId,
      reference: input.source,
      notes: "בקרת תזרים",
      transferDate: resolveCashExpenseBusinessPeriod({ dateYmd: input.weekStartYmd }).expenseDate,
      allowOrdersSettlement: true,
    });
  }
}

async function loadWeekExpenses(tx: Tx, week: string) {
  const scope = resolveCountryScopeFromCode(DEFAULT_WORK_COUNTRY);
  return tx.cashExpense.findMany({
    where: { countryCode: scope.workCountry, weekCode: week, status: "ACTIVE" },
    select: { id: true, amount: true, currency: true, paymentMethod: true, notes: true },
  });
}

export async function persistWorkScreen(input: WorkSaveInput): Promise<void> {
  const psRate = purchaseRateFromDraft(input.ps, "PS");
  const ilRate = purchaseRateFromDraft(input.il, "IL");
  if (input.ps.fxIls > 0 && !(psRate > 0)) throw new Error("יש להזין סכום בשקלים ושער לרכישת מט״ח ב-PS");
  if (input.il.fxIls > 0 && !(ilRate > 0) && !(input.il.fxUsd > 0)) throw new Error("יש להזין דולר ושקלים לרכישת מט״ח ב-IL");
  const plan = planWorkScreen({
    psAvailable: { usd: 0, ils: 0 },
    ilAvailable: { usd: 0, ils: 0 },
    ps: input.ps,
    il: input.il,
  });

  await prisma.$transaction(
    async (tx) => {
      const expenses = await loadWeekExpenses(tx, input.week);
      const ids = (predicate: (row: (typeof expenses)[number]) => boolean) =>
        expenses.filter(predicate).map((row) => row.id);

      await writeWorkFx(tx, {
        week: input.week,
        track: "PS",
        ilsAmount: input.ps.fxIls,
        rate: psRate,
        usdReceived: purchasedUsdFromDraft(input.ps, "PS"),
        availableIls: input.psAvailableIls,
        userId: input.userId,
        userName: input.userName,
      });
      await writeWorkFx(tx, {
        week: input.week,
        track: "IL",
        ilsAmount: input.il.fxIls,
        rate: ilRate,
        usdReceived: purchasedUsdFromDraft(input.il, "IL"),
        availableIls: input.ilAvailableIls,
        userId: input.userId,
        userName: input.userName,
      });

      await upsertExpense(tx, {
        week: input.week,
        weekStartYmd: input.weekStartYmd,
        existingIds: ids((row) => isWorkCommissionNote(row.notes) && row.paymentMethod.trim().toUpperCase() === "CASH"),
        amount: input.ps.commissionUsd,
        currency: "USD",
        paymentMethod: "CASH",
        notes: WORK_COMMISSION_IN_TURKEY_NOTE,
        userId: input.userId,
      });
      const ilCommissionIls = plan.il.commissionIls;
      const keepHistoricalIlUsd = ilCommissionIls === 0 && input.il.commissionUsd > 0;
      await upsertExpense(tx, {
        week: input.week,
        weekStartYmd: input.weekStartYmd,
        existingIds: ids((row) => isWorkCommissionNote(row.notes) && row.paymentMethod.trim().toUpperCase() !== "CASH"),
        amount: keepHistoricalIlUsd ? input.il.commissionUsd : ilCommissionIls,
        currency: keepHistoricalIlUsd ? "USD" : "ILS",
        paymentMethod: "BANK_TRANSFER",
        notes: keepHistoricalIlUsd ? WORK_COMMISSION_IN_TURKEY_NOTE : WORK_COMMISSION_NOTE,
        userId: input.userId,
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
      });

      await syncTurkey(tx, {
        week: input.week,
        weekStartYmd: input.weekStartYmd,
        source: "PS",
        amount: plan.turkeyPs,
        userId: input.userId,
      });
      await syncTurkey(tx, {
        week: input.week,
        weekStartYmd: input.weekStartYmd,
        source: "IL",
        amount: plan.turkeyIl,
        userId: input.userId,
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
              turkeyPs: plan.turkeyPs,
              turkeyIl: plan.turkeyIl,
              purchasedPs: purchasedUsdFromDraft(input.ps, "PS"),
              purchasedIl: purchasedUsdFromDraft(input.il, "IL"),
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
}): Promise<void> {
  const empty: WorkSideDraft = {
    fromUsd: 0,
    fxUsd: 0,
    fxIls: 0,
    fxRate: 0,
    commissionUsd: 0,
    commissionIls: 0,
    commissionDirection: "OUT",
    turkeyUsd: 0,
    transferUsd: 0,
    transferIls: 0,
    cashOutUsd: 0,
    cashOutIls: 0,
    commissionInTurkey: false,
  };
  await persistWorkScreen({
    week: input.week,
    weekStartYmd: input.weekStartYmd,
    expectedRevision: "",
    ps: empty,
    il: empty,
    psAvailableIls: 0,
    ilAvailableIls: 0,
    userId: input.userId,
    userName: input.userName,
  });
}
