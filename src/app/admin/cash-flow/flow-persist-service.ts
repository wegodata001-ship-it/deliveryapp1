import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getAhWeekRange } from "@/lib/weeks/ah-week";
import { executeFxPurchase, updateFxPurchase } from "@/lib/flow-control/fx-purchase/service";
import { createFxPerfTimer, logFxPurchasePerf } from "@/lib/flow-control/fx-purchase/perf";
import { saveFlowWeekCashCount } from "@/lib/flow-control/services/cash-count-service";
import { syncCashCountTurkeyAllocationInTx } from "@/lib/flow-control/turkey-transfer-balance-service";
import type { ManagerCountForm } from "@/app/admin/cash-flow/flow-types";
import { dec } from "@/app/admin/cash-flow/week-flow-service";
import type { CashWeekFlowLineId } from "@/lib/cash-control-week-flow";
import { requireWorkCountryScope } from "@/lib/country-work-context.server";
import { countryScopeErrorMessage } from "@/lib/country-data-scope";
import { flowWeekCompositeKey, type FlowWorkScope } from "@/lib/flow-control/flow-country-scope";
import type { WorkCountryCode } from "@/lib/work-country";

function countryScopeFailure(error: unknown): { ok: false; error: string } | null {
  const message = countryScopeErrorMessage(error);
  return message ? { ok: false, error: message } : null;
}

function fcNum(v: string | null | undefined): number {
  const n = Number(String(v ?? "").replace(",", "."));
  return Number.isFinite(n) ? n : 0;
}

export async function persistManagerCount(input: {
  week: string;
  form: ManagerCountForm;
  updatedById: string;
  workCountry?: WorkCountryCode;
}): Promise<{ ok: boolean; error?: string }> {
  const wk = input.week.trim();
  if (!getAhWeekRange(wk)) return { ok: false, error: "שבוע לא תקין" };
  let scope;
  try {
    scope = requireWorkCountryScope(input.workCountry);
  } catch (error) {
    return countryScopeFailure(error) ?? { ok: false, error: "שמירה נכשלה" };
  }
  const flowScope: FlowWorkScope = { workCountry: scope.workCountry };

  const f = input.form;
  const allocationUsd = fcNum(f.turkeyTransferUsd);
  const allocationIls = fcNum(f.turkeyTransferIls);

  await prisma.$transaction(async (tx) => {
    const flowRow = await tx.cashWeekFlow.upsert({
      where: flowWeekCompositeKey(flowScope, wk),
      create: {
        countryCode: scope.workCountry,
        weekCode: wk,
        countedCashUsd: dec(f.countedCashUsd),
        countedCashIls: dec(f.countedCashIls),
        countedChecksIls: dec(f.countedChecksIls),
        countedCreditIls: dec(f.countedCreditIls),
        countedTransferIls: dec(f.countedTransferIls),
        commissionUsd: dec(f.commissionUsd),
        commissionIls: dec(f.commissionIls),
        turkeyTransferUsd: dec(f.turkeyTransferUsd),
        turkeyTransferIls: dec(f.turkeyTransferIls),
        updatedById: input.updatedById,
      },
      update: {
        countedCashUsd: dec(f.countedCashUsd),
        countedCashIls: dec(f.countedCashIls),
        countedChecksIls: dec(f.countedChecksIls),
        countedCreditIls: dec(f.countedCreditIls),
        countedTransferIls: dec(f.countedTransferIls),
        commissionUsd: dec(f.commissionUsd),
        commissionIls: dec(f.commissionIls),
        turkeyTransferUsd: dec(f.turkeyTransferUsd),
        turkeyTransferIls: dec(f.turkeyTransferIls),
        updatedById: input.updatedById,
      },
    });

    await syncCashCountTurkeyAllocationInTx(tx, {
      weekCode: wk,
      cashWeekFlowId: flowRow.id,
      allocationUsd,
      allocationIls,
      userId: input.updatedById,
      note: "הקצאה מספירת קופה — PS ($) / IL (₪) נפרדים",
      workCountry: scope.workCountry,
    });
  });

  revalidatePath("/admin/cash-flow");
  return { ok: true };
}

export async function persistFxPurchase(input: {
  week: string;
  track: import("@/app/admin/cash-flow/flow-types").FxPurchaseTrack;
  ilsAmount: number;
  rate: number;
  remainderCashIls: number;
  remainderBankIls: number;
  remainderAction?: "CASH" | "BANK" | "SPLIT";
  remainderBankKey?: string | null;
  remainderBankLabel?: string | null;
  remainderBankAccountId?: string | null;
  note?: string | null;
  updatedById: string;
  createdByName?: string | null;
  allowOverdraft?: boolean;
  availableIlsOverride?: number;
  usdReceived?: number;
  workCountry?: WorkCountryCode | string | null;
}): Promise<{ ok: boolean; error?: string; auditId?: string }> {
  const wk = input.week.trim();
  if (!getAhWeekRange(wk)) return { ok: false, error: "שבוע לא תקין" };
  let fxScope;
  try {
    fxScope = requireWorkCountryScope(input.workCountry);
  } catch (error) {
    return countryScopeFailure(error) ?? { ok: false, error: "שמירת רכישת המט\"ח נכשלה" };
  }

  const perf = createFxPerfTimer();
  const res = await executeFxPurchase({
    weekCode: wk,
    track: input.track,
    ilsAmount: input.ilsAmount,
    rate: input.rate,
    remainderCashIls: input.remainderCashIls,
    remainderBankIls: input.remainderBankIls,
    remainderAction: input.remainderAction,
    remainderBankKey: input.remainderBankKey,
    remainderBankLabel: input.remainderBankLabel,
    remainderBankAccountId: input.remainderBankAccountId,
    note: input.note,
    updatedById: input.updatedById,
    createdByName: input.createdByName,
    allowOverdraft: input.allowOverdraft,
    availableIlsOverride: input.availableIlsOverride,
    usdReceived: input.usdReceived,
    workCountry: fxScope.workCountry,
  });
  perf.mark("execute");

  if (res.ok) {
    const { invalidateFlowWeekLoadCache } = await import("@/lib/flow-control/flow-week-load-cache");
    invalidateFlowWeekLoadCache(wk, fxScope.workCountry);
    revalidatePath("/admin/cash-flow");
    perf.mark("revalidate");
  }
  logFxPurchasePerf("persist", perf.finish());

  return res;
}

export async function persistFxPurchaseUpdate(input: {
  week: string;
  purchaseId: string;
  track: import("@/app/admin/cash-flow/flow-types").FxPurchaseTrack;
  ilsAmount: number;
  rate: number;
  remainderCashIls: number;
  remainderBankIls: number;
  remainderAction?: "CASH" | "BANK" | "SPLIT";
  remainderBankKey?: string | null;
  remainderBankLabel?: string | null;
  remainderBankAccountId?: string | null;
  note?: string | null;
  updatedById: string;
  createdByName?: string | null;
  workCountry?: WorkCountryCode | string | null;
}): Promise<{ ok: boolean; error?: string; auditId?: string }> {
  const wk = input.week.trim();
  if (!getAhWeekRange(wk)) return { ok: false, error: "שבוע לא תקין" };
  let fxScope;
  try {
    fxScope = requireWorkCountryScope(input.workCountry);
  } catch (error) {
    return countryScopeFailure(error) ?? { ok: false, error: "עדכון רכישת המט\"ח נכשל" };
  }

  const res = await updateFxPurchase({
    weekCode: wk,
    purchaseId: input.purchaseId,
    track: input.track,
    ilsAmount: input.ilsAmount,
    rate: input.rate,
    remainderCashIls: input.remainderCashIls,
    remainderBankIls: input.remainderBankIls,
    remainderAction: input.remainderAction,
    remainderBankKey: input.remainderBankKey,
    remainderBankLabel: input.remainderBankLabel,
    remainderBankAccountId: input.remainderBankAccountId,
    note: input.note,
    updatedById: input.updatedById,
    createdByName: input.createdByName,
    allowOverdraft: true,
    workCountry: fxScope.workCountry,
  });

  if (res.ok) {
    const { invalidateFlowWeekLoadCache } = await import("@/lib/flow-control/flow-week-load-cache");
    invalidateFlowWeekLoadCache(wk, fxScope.workCountry);
    revalidatePath("/admin/cash-flow");
  }
  return res;
}

/** @deprecated — העברות בפועל דרך saveTurkeyActualTransferAction */
export async function persistTurkeyTransfer(_input: {
  week: string;
  turkeyTransferUsd: number | string | null;
  updatedById: string;
}): Promise<{ ok: boolean; error?: string }> {
  return { ok: false, error: "השתמש בפעולת «העברה לטורקיה»" };
}

/** @deprecated — for week-flow-actions backward compat */
export async function persistLegacyWeekFlow(input: {
  week: string;
  counted?: Partial<Record<CashWeekFlowLineId, number | string | null>>;
  fxPurchaseIls?: number | string | null;
  fxPurchaseUsd?: number | string | null;
  turkeyTransferUsd?: number | string | null;
  updatedById: string;
  workCountry?: WorkCountryCode | string | null;
}): Promise<{ ok: boolean; error?: string }> {
  const wk = input.week.trim();
  let scope;
  try {
    scope = requireWorkCountryScope(input.workCountry);
  } catch (error) {
    return countryScopeFailure(error) ?? { ok: false, error: "שמירה נכשלה" };
  }
  if (input.fxPurchaseIls !== undefined || input.fxPurchaseUsd !== undefined) {
    return {
      ok: false,
      error: "רכישת מט״ח מתבצעת רק דרך מסך רכישת מט״ח — לא ניתן לעדכן ידנית",
    };
  }
  const c = input.counted ?? {};
  await prisma.cashWeekFlow.upsert({
    where: { countryCode_weekCode: { countryCode: scope.workCountry, weekCode: wk } },
    create: {
      countryCode: scope.workCountry,
      weekCode: wk,
      countedCashIls: dec(c.CASH_ILS),
      countedCashUsd: dec(c.CASH_USD),
      countedCreditIls: dec(c.CREDIT),
      countedChecksIls: dec(c.CHECK),
      countedTransferIls: dec(c.BANK_TRANSFER),
      fxPurchaseIls: dec(input.fxPurchaseIls),
      fxPurchaseUsd: dec(input.fxPurchaseUsd),
      turkeyTransferUsd: dec(input.turkeyTransferUsd),
      updatedById: input.updatedById,
    },
    update: {
      ...(input.counted !== undefined
        ? {
            countedCashIls: dec(c.CASH_ILS),
            countedCashUsd: dec(c.CASH_USD),
            countedCreditIls: dec(c.CREDIT),
            countedChecksIls: dec(c.CHECK),
            countedTransferIls: dec(c.BANK_TRANSFER),
          }
        : {}),
      ...(input.fxPurchaseIls !== undefined ? { fxPurchaseIls: dec(input.fxPurchaseIls) } : {}),
      ...(input.fxPurchaseUsd !== undefined ? { fxPurchaseUsd: dec(input.fxPurchaseUsd) } : {}),
      ...(input.turkeyTransferUsd !== undefined ? { turkeyTransferUsd: dec(input.turkeyTransferUsd) } : {}),
      updatedById: input.updatedById,
    },
  });
  revalidatePath("/admin/cash-control");
  revalidatePath("/admin/cash-flow");
  return { ok: true };
}

export async function persistTurkeyActualTransfer(input: {
  week: string;
  currency: "USD" | "ILS";
  amount: number;
  reference?: string | null;
  notes?: string | null;
  transferDate?: string | null;
  userId: string;
  allowOrdersSettlement?: boolean;
  workCountry?: WorkCountryCode | string | null;
}): Promise<{ ok: boolean; error?: string; movementId?: string }> {
  const wk = input.week.trim();
  if (!getAhWeekRange(wk)) return { ok: false, error: "שבוע לא תקין" };
  let scope;
  try {
    scope = requireWorkCountryScope(input.workCountry);
  } catch (error) {
    return countryScopeFailure(error) ?? { ok: false, error: "שמירת העברה נכשלה" };
  }

  try {
    const movementId = await prisma.$transaction(async (tx) => {
      const { createTurkeyTransferInTx } = await import(
        "@/lib/flow-control/turkey-transfer-balance-service"
      );
      const res = await createTurkeyTransferInTx(tx, {
        weekCode: wk,
        currency: input.currency,
        amount: input.amount,
        userId: input.userId,
        reference: input.reference,
        notes: input.notes,
        transferDate: input.transferDate ? new Date(input.transferDate) : undefined,
        allowOrdersSettlement: input.allowOrdersSettlement === true,
        workCountry: scope.workCountry,
      });
      return res.id;
    });
    revalidatePath("/admin/cash-flow");
    return { ok: true, movementId };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "שמירת העברה נכשלה" };
  }
}
