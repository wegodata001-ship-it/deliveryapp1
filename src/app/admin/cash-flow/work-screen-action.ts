"use server";

import { revalidatePath } from "next/cache";
import { isAdminUser, requireAuth, userHasAnyPermission } from "@/lib/admin-auth";
import { loadSimpleCashFlowAction } from "@/app/admin/cash-flow/simple-cash-flow-action";
import { cancelWorkScreen, persistWorkScreen, workSaveAlreadyCompleted } from "@/lib/flow-control/work-screen-persist";
import { invalidateFlowWeekLoadCache } from "@/lib/flow-control/flow-week-load-cache";
import { countryScopeErrorMessage, requireExplicitCountryScope } from "@/lib/country-data-scope";
import type { WorkCountryCode } from "@/lib/work-country";
import { getAhWeekRange } from "@/lib/weeks/ah-week";
import { availableBeforeWork, type WorkSideDraft } from "@/lib/flow-control/work-screen-plan";
import { cashflowWorkSaveUserError } from "@/lib/flow-control/work-screen-save-error";

const WRITE_PERMS = ["cashflow.count.edit", "view_payment_control"];

async function requireWriter() {
  const me = await requireAuth();
  if (!isAdminUser(me) && !userHasAnyPermission(me, WRITE_PERMS)) {
    return { ok: false as const, error: "אין הרשאה" };
  }
  return { ok: true as const, me };
}

function logWorkSaveError(action: string, week: string, country: string | null, error: unknown) {
  console.error("[cashflow-work-save]", {
    action,
    week,
    country,
    name: error instanceof Error ? error.name : "unknown",
    message: error instanceof Error ? error.message : String(error),
  });
}

export async function saveSimpleWorkAction(input: {
  week: string;
  expectedRevision: string;
  saveRequestId?: string;
  ps: WorkSideDraft;
  il: WorkSideDraft;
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
    logWorkSaveError("save-country", week, input.workCountry != null ? String(input.workCountry) : null, error);
    return { ok: false, error: countryScopeErrorMessage(error) ?? "יש לבחור מדינה תקינה לפני פעולה פיננסית" };
  }
  try {
    const saveRequestId = input.saveRequestId?.trim() ?? "";
    if (saveRequestId && (await workSaveAlreadyCompleted({ week, saveRequestId, workCountry: scope.workCountry }))) {
      const fresh = await loadSimpleCashFlowAction(week, scope.workCountry);
      return { ok: true, revision: fresh.ok ? fresh.data.revision : input.expectedRevision };
    }
    const loaded = await loadSimpleCashFlowAction(week, scope.workCountry);
    if (!loaded.ok) return loaded;
    if (loaded.data.revision !== input.expectedRevision) {
      return { ok: false, error: "השבוע השתנה אחרי הטעינה. רעננו את המסך ושמרו שוב." };
    }
    const available = availableBeforeWork(loaded.data.books, loaded.data.work);
    await persistWorkScreen({
      week,
      weekStartYmd: range.from,
      expectedRevision: input.expectedRevision,
      saveRequestId,
      ps: input.ps,
      il: { ...input.il, commissionInTurkey: loaded.data.work.il.commissionInTurkey },
      psAvailableIls: available.ps.ils,
      ilAvailableIls: available.il.ils + input.ps.transferIls,
      userId: auth.me.id,
      userName: auth.me.fullName ?? auth.me.email ?? null,
      workCountry: scope.workCountry,
    });
    invalidateFlowWeekLoadCache(week, scope.workCountry);
    revalidatePath("/admin/cash-flow");
    const fresh = await loadSimpleCashFlowAction(week, scope.workCountry);
    return { ok: true, revision: fresh.ok ? fresh.data.revision : loaded.data.revision };
  } catch (error) {
    logWorkSaveError("save", week, scope.workCountry, error);
    return { ok: false, error: cashflowWorkSaveUserError(error) };
  }
}

export async function cancelSimpleWorkAction(input: {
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
    logWorkSaveError("cancel-country", week, input.workCountry != null ? String(input.workCountry) : null, error);
    return { ok: false, error: countryScopeErrorMessage(error) ?? "יש לבחור מדינה תקינה לפני פעולה פיננסית" };
  }
  try {
    const loaded = await loadSimpleCashFlowAction(week, scope.workCountry);
    if (!loaded.ok) return loaded;
    if (loaded.data.revision !== input.expectedRevision) {
      return { ok: false, error: "השבוע השתנה אחרי הטעינה. רעננו את המסך ושמרו שוב." };
    }
    await cancelWorkScreen({
      week,
      weekStartYmd: range.from,
      userId: auth.me.id,
      userName: auth.me.fullName ?? auth.me.email ?? null,
      workCountry: scope.workCountry,
    });
    invalidateFlowWeekLoadCache(week, scope.workCountry);
    revalidatePath("/admin/cash-flow");
    const fresh = await loadSimpleCashFlowAction(week, scope.workCountry);
    return { ok: true, revision: fresh.ok ? fresh.data.revision : loaded.data.revision };
  } catch (error) {
    logWorkSaveError("cancel", week, scope.workCountry, error);
    return { ok: false, error: cashflowWorkSaveUserError(error, "ביטול מסך העבודה נכשל. אפשר לנסות שוב.") };
  }
}
