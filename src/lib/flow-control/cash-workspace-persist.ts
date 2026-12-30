import "server-only";

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { resolveCashExpenseBusinessPeriod } from "@/lib/cash-expense-period";
import { requireExplicitCountryScope } from "@/lib/country-data-scope";
import type { WorkCountryCode } from "@/lib/work-country";
import { describeWeekActivity, roundMoney, type WeekFacts } from "@/lib/flow-control/simple-cash-flow";
import {
  WORKSPACE_IL_COMMISSION_NOTE,
  WORKSPACE_PS_COMMISSION_NOTE,
  WORKSPACE_SENT_ILS_NOTE,
  WORKSPACE_SENT_USD_NOTE,
  WORKSPACE_TO_BANK_ILS_NOTE,
  type CashWorkspaceDraft,
} from "@/lib/flow-control/cash-workspace-engine";
import {
  createTurkeyTransferInTx,
  reverseTurkeyTransferInTx,
} from "@/lib/flow-control/turkey-transfer-balance-service";

type Tx = Prisma.TransactionClient;

function moneyDec(amount: number): Prisma.Decimal {
  return new Prisma.Decimal(roundMoney(amount).toFixed(4));
}

async function loadWeekExpenses(tx: Tx, week: string, workCountry: WorkCountryCode | string) {
  const scope = requireExplicitCountryScope(workCountry);
  return tx.cashExpense.findMany({
    where: { countryCode: scope.workCountry, weekCode: week, status: "ACTIVE" },
    select: { id: true, amount: true, currency: true, paymentMethod: true, notes: true },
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

async function reverseOpenTurkeyTransfers(
  tx: Tx,
  week: string,
  userId: string,
  workCountry: WorkCountryCode | string,
  source?: "PS" | "IL",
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
    const ref = (row.reference ?? "").trim().toUpperCase();
    if (source && ref !== source && !ref.startsWith(`${source}:`) && !ref.startsWith(`${source} `)) continue;
    await reverseTurkeyTransferInTx(tx, {
      movementId: row.id,
      userId,
      reason: "עדכון מסך עבודה",
    });
  }
}

async function syncTurkeyTotal(
  tx: Tx,
  input: {
    week: string;
    weekStartYmd: string;
    source: "PS" | "IL";
    saved: number;
    next: number;
    userId: string;
    workCountry: WorkCountryCode | string;
  },
): Promise<void> {
  const saved = roundMoney(input.saved);
  const next = roundMoney(Math.max(0, input.next));
  if (Math.abs(saved - next) < 0.001) return;
  if (next > saved) {
    await createTurkeyTransferInTx(tx, {
      weekCode: input.week,
      currency: "USD",
      amount: roundMoney(next - saved),
      userId: input.userId,
      reference: input.source,
      notes: "בקרת תזרים",
      transferDate: resolveCashExpenseBusinessPeriod({ dateYmd: input.weekStartYmd }).expenseDate,
      allowOrdersSettlement: true,
      metadata: { assignedFxUsd: 0, assignedCommissionUsd: 0, fromUsd: roundMoney(next - saved), commissionDeducted: true },
      workCountry: requireExplicitCountryScope(input.workCountry).workCountry,
    });
    return;
  }
  await reverseOpenTurkeyTransfers(tx, input.week, input.userId, input.workCountry, input.source);
  if (next > 0) {
    await createTurkeyTransferInTx(tx, {
      weekCode: input.week,
      currency: "USD",
      amount: next,
      userId: input.userId,
      reference: input.source,
      notes: "בקרת תזרים",
      transferDate: resolveCashExpenseBusinessPeriod({ dateYmd: input.weekStartYmd }).expenseDate,
      allowOrdersSettlement: true,
      metadata: { assignedFxUsd: 0, assignedCommissionUsd: 0, fromUsd: next, commissionDeducted: true },
      workCountry: requireExplicitCountryScope(input.workCountry).workCountry,
    });
  }
}

export async function persistCashWorkspace(input: {
  week: string;
  weekStartYmd: string;
  draft: CashWorkspaceDraft;
  facts: WeekFacts;
  userId: string;
  workCountry: WorkCountryCode | string;
  saveRequestId?: string;
}): Promise<void> {
  await prisma.$transaction(
    async (tx) => {
      const saveRequestId = input.saveRequestId?.trim() ?? "";
      if (saveRequestId) {
        const existing = await tx.auditLog.findFirst({
          where: {
            actionType: "CASHFLOW_WORKSPACE_SAVED",
            entityType: "CashWeekFlow",
            entityId: input.week,
            newValue: { path: ["saveRequestId"], equals: saveRequestId },
          },
          select: { id: true },
        });
        if (existing) return;
      }
      const expenses = await loadWeekExpenses(tx, input.week, input.workCountry);
      const ids = (predicate: (row: (typeof expenses)[number]) => boolean) =>
        expenses.filter(predicate).map((row) => row.id);
      const draft = {
        sentUsd: roundMoney(Math.max(0, input.draft.sentUsd)),
        sentIls: roundMoney(Math.max(0, input.draft.sentIls)),
        toBankIls: roundMoney(Math.max(0, input.draft.toBankIls)),
        psCommissionUsd: roundMoney(input.draft.psCommissionUsd),
        ilCommissionIls: roundMoney(input.draft.ilCommissionIls),
        psTurkeyUsd: roundMoney(Math.max(0, input.draft.psTurkeyUsd)),
        ilTurkeyUsd: roundMoney(Math.max(0, input.draft.ilTurkeyUsd)),
      };
      await upsertExpense(tx, {
        week: input.week,
        weekStartYmd: input.weekStartYmd,
        existingIds: ids((row) => (row.notes ?? "").trim() === WORKSPACE_SENT_USD_NOTE),
        amount: draft.sentUsd,
        currency: "USD",
        paymentMethod: "CASH",
        notes: WORKSPACE_SENT_USD_NOTE,
        userId: input.userId,
        workCountry: input.workCountry,
      });
      await upsertExpense(tx, {
        week: input.week,
        weekStartYmd: input.weekStartYmd,
        existingIds: ids((row) => (row.notes ?? "").trim() === WORKSPACE_SENT_ILS_NOTE),
        amount: draft.sentIls,
        currency: "ILS",
        paymentMethod: "CASH",
        notes: WORKSPACE_SENT_ILS_NOTE,
        userId: input.userId,
        workCountry: input.workCountry,
      });
      await upsertExpense(tx, {
        week: input.week,
        weekStartYmd: input.weekStartYmd,
        existingIds: ids((row) => (row.notes ?? "").trim() === WORKSPACE_TO_BANK_ILS_NOTE),
        amount: draft.toBankIls,
        currency: "ILS",
        paymentMethod: "CASH",
        notes: WORKSPACE_TO_BANK_ILS_NOTE,
        userId: input.userId,
        workCountry: input.workCountry,
      });
      await upsertExpense(tx, {
        week: input.week,
        weekStartYmd: input.weekStartYmd,
        existingIds: ids(
          (row) =>
            (row.notes ?? "").trim() === WORKSPACE_PS_COMMISSION_NOTE &&
            row.paymentMethod.trim().toUpperCase() === "CASH" &&
            row.currency === "USD",
        ),
        amount: draft.psCommissionUsd,
        currency: "USD",
        paymentMethod: "CASH",
        notes: WORKSPACE_PS_COMMISSION_NOTE,
        userId: input.userId,
        workCountry: input.workCountry,
      });
      await upsertExpense(tx, {
        week: input.week,
        weekStartYmd: input.weekStartYmd,
        existingIds: ids(
          (row) =>
            (row.notes ?? "").trim() === WORKSPACE_IL_COMMISSION_NOTE &&
            row.paymentMethod.trim().toUpperCase() !== "CASH" &&
            row.currency !== "USD",
        ),
        amount: draft.ilCommissionIls,
        currency: "ILS",
        paymentMethod: "BANK_TRANSFER",
        notes: WORKSPACE_IL_COMMISSION_NOTE,
        userId: input.userId,
        workCountry: input.workCountry,
      });
      const saved = describeWeekActivity(input.facts);
      await syncTurkeyTotal(tx, {
        week: input.week,
        weekStartYmd: input.weekStartYmd,
        source: "PS",
        saved: saved.turkeyOutUsd.PS,
        next: draft.psTurkeyUsd,
        userId: input.userId,
        workCountry: input.workCountry,
      });
      await syncTurkeyTotal(tx, {
        week: input.week,
        weekStartYmd: input.weekStartYmd,
        source: "IL",
        saved: saved.turkeyOutUsd.IL,
        next: draft.ilTurkeyUsd,
        userId: input.userId,
        workCountry: input.workCountry,
      });
      await tx.auditLog.create({
        data: {
          userId: input.userId,
          actionType: "CASHFLOW_WORKSPACE_SAVED",
          entityType: "CashWeekFlow",
          entityId: input.week,
          newValue: {
            week: input.week,
            workCountry: requireExplicitCountryScope(input.workCountry).workCountry,
            saveRequestId: saveRequestId || null,
            draft,
          } as Prisma.InputJsonValue,
        },
      });
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );
}

export async function cancelCashWorkspace(input: {
  week: string;
  weekStartYmd: string;
  userId: string;
  workCountry: WorkCountryCode | string;
}): Promise<void> {
  await prisma.$transaction(
    async (tx) => {
      const expenses = await loadWeekExpenses(tx, input.week, input.workCountry);
      const ids = (predicate: (row: (typeof expenses)[number]) => boolean) =>
        expenses.filter(predicate).map((row) => row.id);
      const clear = async (
        notes: string,
        currency: "USD" | "ILS",
        paymentMethod: "CASH" | "BANK_TRANSFER",
        predicate: (row: (typeof expenses)[number]) => boolean,
      ) => {
        await upsertExpense(tx, {
          week: input.week,
          weekStartYmd: input.weekStartYmd,
          existingIds: ids(predicate),
          amount: 0,
          currency,
          paymentMethod,
          notes,
          userId: input.userId,
          workCountry: input.workCountry,
        });
      };
      await clear(WORKSPACE_SENT_USD_NOTE, "USD", "CASH", (row) => (row.notes ?? "").trim() === WORKSPACE_SENT_USD_NOTE);
      await clear(WORKSPACE_SENT_ILS_NOTE, "ILS", "CASH", (row) => (row.notes ?? "").trim() === WORKSPACE_SENT_ILS_NOTE);
      await clear(WORKSPACE_TO_BANK_ILS_NOTE, "ILS", "CASH", (row) => (row.notes ?? "").trim() === WORKSPACE_TO_BANK_ILS_NOTE);
      await clear(
        WORKSPACE_PS_COMMISSION_NOTE,
        "USD",
        "CASH",
        (row) =>
          (row.notes ?? "").trim() === WORKSPACE_PS_COMMISSION_NOTE &&
          row.paymentMethod.trim().toUpperCase() === "CASH" &&
          row.currency === "USD",
      );
      await clear(
        WORKSPACE_IL_COMMISSION_NOTE,
        "ILS",
        "BANK_TRANSFER",
        (row) =>
          (row.notes ?? "").trim() === WORKSPACE_IL_COMMISSION_NOTE &&
          row.paymentMethod.trim().toUpperCase() !== "CASH" &&
          row.currency !== "USD",
      );
      await reverseOpenTurkeyTransfers(tx, input.week, input.userId, input.workCountry);
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );
}
