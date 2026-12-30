"use server";

import { revalidatePath } from "next/cache";
import { isAdminUser, requireAuth, userHasAnyPermission } from "@/lib/admin-auth";
import { loadSimpleCashFlowAction, loadSimpleCashFlowRangeAction } from "@/app/admin/cash-flow/simple-cash-flow-action";
import { cancelCashWorkspace, persistCashWorkspace } from "@/lib/flow-control/cash-workspace-persist";
import { invalidateFlowWeekLoadCache } from "@/lib/flow-control/flow-week-load-cache";
import { countryScopeErrorMessage, requireExplicitCountryScope } from "@/lib/country-data-scope";
import type { WorkCountryCode } from "@/lib/work-country";
import { getAhWeekRange } from "@/lib/weeks/ah-week";
import { parseAhWeekNumber, toAhWeekCode, goToPrevWeekNumber } from "@/lib/weeks/ah-week-nav";
import type { CashWorkspaceDraft } from "@/lib/flow-control/cash-workspace-engine";
import { loadSimpleWeekFacts } from "@/lib/flow-control/simple-cash-flow-load";
import { prisma } from "@/lib/prisma";
import { cashExpenseWhereForCountryScope } from "@/lib/country-data-scope";
import type { SimpleExpense } from "@/lib/flow-control/simple-cash-flow";

const WRITE_PERMS = ["cashflow.count.edit", "view_payment_control"];

async function requireWriter() {
  const me = await requireAuth();
  if (!isAdminUser(me) && !userHasAnyPermission(me, WRITE_PERMS)) {
    return { ok: false as const, error: "אין הרשאה" };
  }
  return { ok: true as const, me };
}

async function loadWeekFactsForSave(week: string, workCountry: string) {
  const scope = requireExplicitCountryScope(workCountry);
  const expenseRows = await prisma.cashExpense.findMany({
    where: { ...cashExpenseWhereForCountryScope(scope), weekCode: week, status: "ACTIVE" },
    select: { id: true, weekCode: true, amount: true, currency: true, paymentMethod: true, notes: true },
  });
  const expenses: SimpleExpense[] = expenseRows.map((row) => ({
    id: row.id,
    amount: Number(row.amount),
    currency: row.currency === "USD" ? "USD" : "ILS",
    paymentMethod: row.paymentMethod,
    notes: row.notes,
  }));
  const loaded = await loadSimpleWeekFacts([week], scope, new Map([[week, expenses]]));
  return loaded.facts[0] ?? { week, intake: {}, expenses, fx: [], turkey: [] };
}

export async function loadCashWorkspacePairAction(
  week: string,
  workCountry?: WorkCountryCode | string | null,
) {
  const current = week.trim();
  const number = parseAhWeekNumber(current);
  const previous = number != null && number > 1 ? toAhWeekCode(goToPrevWeekNumber(number)) : current;
  return loadSimpleCashFlowRangeAction(previous, current, workCountry);
}

export async function saveCashWorkspaceAction(input: {
  week: string;
  expectedRevision: string;
  saveRequestId?: string;
  draft: CashWorkspaceDraft;
  workCountry?: WorkCountryCode | string | null;
}): Promise<{ ok: boolean; error?: string; revision?: string }> {
  const auth = await requireWriter();
  if (!auth.ok) return auth;
  const week = input.week.trim();
  const range = getAhWeekRange(week);
  if (!range) return { ok: false, error: "שבוע לא תקין" };
  let scope;
  try {
    scope = requireExplicitCountryScope(input.workCountry);
  } catch (error) {
    return { ok: false, error: countryScopeErrorMessage(error) ?? "יש לבחור מדינה תקינה לפני פעולה פיננסית" };
  }
  try {
    const loaded = await loadSimpleCashFlowAction(week, scope.workCountry);
    if (!loaded.ok) return loaded;
    if (loaded.data.revision !== input.expectedRevision) {
      return { ok: false, error: "השבוע השתנה אחרי הטעינה. רעננו את המסך ושמרו שוב." };
    }
    const facts = await loadWeekFactsForSave(week, scope.workCountry);
    await persistCashWorkspace({
      week,
      weekStartYmd: range.from,
      draft: input.draft,
      facts,
      userId: auth.me.id,
      workCountry: scope.workCountry,
      saveRequestId: input.saveRequestId,
    });
    invalidateFlowWeekLoadCache(week, scope.workCountry);
    revalidatePath("/admin/cash-flow");
    const fresh = await loadSimpleCashFlowAction(week, scope.workCountry);
    return { ok: true, revision: fresh.ok ? fresh.data.revision : loaded.data.revision };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "שמירת מסך העבודה נכשלה" };
  }
}

export async function cancelCashWorkspaceAction(input: {
  week: string;
  expectedRevision: string;
  workCountry?: WorkCountryCode | string | null;
}): Promise<{ ok: boolean; error?: string; revision?: string }> {
  const auth = await requireWriter();
  if (!auth.ok) return auth;
  const week = input.week.trim();
  const range = getAhWeekRange(week);
  if (!range) return { ok: false, error: "שבוע לא תקין" };
  let scope;
  try {
    scope = requireExplicitCountryScope(input.workCountry);
  } catch (error) {
    return { ok: false, error: countryScopeErrorMessage(error) ?? "יש לבחור מדינה תקינה לפני פעולה פיננסית" };
  }
  try {
    const loaded = await loadSimpleCashFlowAction(week, scope.workCountry);
    if (!loaded.ok) return loaded;
    if (loaded.data.revision !== input.expectedRevision) {
      return { ok: false, error: "השבוע השתנה אחרי הטעינה. רעננו את המסך ושמרו שוב." };
    }
    await cancelCashWorkspace({
      week,
      weekStartYmd: range.from,
      userId: auth.me.id,
      workCountry: scope.workCountry,
    });
    invalidateFlowWeekLoadCache(week, scope.workCountry);
    revalidatePath("/admin/cash-flow");
    const fresh = await loadSimpleCashFlowAction(week, scope.workCountry);
    return { ok: true, revision: fresh.ok ? fresh.data.revision : loaded.data.revision };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "ביטול מסך העבודה נכשל" };
  }
}
