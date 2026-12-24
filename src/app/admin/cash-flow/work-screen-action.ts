"use server";

import { revalidatePath } from "next/cache";
import { isAdminUser, requireAuth, userHasAnyPermission } from "@/lib/admin-auth";
import { loadSimpleCashFlowAction } from "@/app/admin/cash-flow/simple-cash-flow-action";
import { cancelWorkScreen, persistWorkScreen } from "@/lib/flow-control/work-screen-persist";
import { invalidateFlowWeekLoadCache } from "@/lib/flow-control/flow-week-load-cache";
import { requireExplicitCountryScope } from "@/lib/country-data-scope";
import type { WorkCountryCode } from "@/lib/work-country";
import { getAhWeekRange } from "@/lib/weeks/ah-week";
import { availableBeforeWork, type WorkSideDraft } from "@/lib/flow-control/work-screen-plan";

const WRITE_PERMS = ["cashflow.count.edit", "view_payment_control"];

async function requireWriter() {
  const me = await requireAuth();
  if (!isAdminUser(me) && !userHasAnyPermission(me, WRITE_PERMS)) {
    return { ok: false as const, error: "אין הרשאה" };
  }
  return { ok: true as const, me };
}

export async function saveSimpleWorkAction(input: {
  week: string;
  expectedRevision: string;
  ps: WorkSideDraft;
  il: WorkSideDraft;
  workCountry?: WorkCountryCode | string | null;
}): Promise<{ ok: boolean; error?: string; revision?: string }> {
  const auth = await requireWriter();
  if (!auth.ok) return auth;
  const week = input.week.trim();
  const range = getAhWeekRange(week);
  if (!range) return { ok: false, error: "שבוע לא תקין" };
  const scope = requireExplicitCountryScope(input.workCountry);
  const loaded = await loadSimpleCashFlowAction(week, scope.workCountry);
  if (!loaded.ok) return loaded;
  if (loaded.data.revision !== input.expectedRevision) {
    return { ok: false, error: "השבוע השתנה אחרי הטעינה. רעננו את המסך ושמרו שוב." };
  }
  try {
    const available = availableBeforeWork(loaded.data.books, loaded.data.work);
    await persistWorkScreen({
      week,
      weekStartYmd: range.from,
      expectedRevision: input.expectedRevision,
      ps: input.ps,
      il: { ...input.il, commissionInTurkey: loaded.data.work.il.commissionInTurkey },
      psAvailableIls: available.ps.ils,
      ilAvailableIls: available.il.ils + input.ps.transferIls,
      userId: auth.me.id,
      userName: auth.me.fullName ?? auth.me.email ?? null,
      workCountry: scope.workCountry,
    });
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "שמירת מסך העבודה נכשלה" };
  }
  invalidateFlowWeekLoadCache(week, scope.workCountry);
  revalidatePath("/admin/cash-flow");
  const fresh = await loadSimpleCashFlowAction(week, scope.workCountry);
  return { ok: true, revision: fresh.ok ? fresh.data.revision : loaded.data.revision };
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
  const scope = requireExplicitCountryScope(input.workCountry);
  const loaded = await loadSimpleCashFlowAction(week, scope.workCountry);
  if (!loaded.ok) return loaded;
  if (loaded.data.revision !== input.expectedRevision) {
    return { ok: false, error: "השבוע השתנה אחרי הטעינה. רעננו את המסך ושמרו שוב." };
  }
  try {
    await cancelWorkScreen({
      week,
      weekStartYmd: range.from,
      userId: auth.me.id,
      userName: auth.me.fullName ?? auth.me.email ?? null,
      workCountry: scope.workCountry,
    });
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "ביטול מסך העבודה נכשל" };
  }
  invalidateFlowWeekLoadCache(week, scope.workCountry);
  revalidatePath("/admin/cash-flow");
  const fresh = await loadSimpleCashFlowAction(week, scope.workCountry);
  return { ok: true, revision: fresh.ok ? fresh.data.revision : loaded.data.revision };
}
