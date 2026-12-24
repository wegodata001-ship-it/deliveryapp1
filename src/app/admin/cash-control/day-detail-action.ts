"use server";

import { requireAuth, userHasAnyPermission } from "@/lib/admin-auth";
import { loadCashControlDayDetail } from "@/app/admin/cash-control/daily-service";
import type { CashDailyDayDetailPayload } from "@/app/admin/cash-control/daily-types";

const READ_PERMS = ["view_payment_control"];

export async function getCashControlDayDetailAction(input: {
  week: string;
  dateYmd: string;
  workCountry?: string | null;
}): Promise<CashDailyDayDetailPayload | null> {
  const me = await requireAuth();
  if (!userHasAnyPermission(me, READ_PERMS)) return null;
  const { requireExplicitCountryScope } = await import("@/lib/country-data-scope");
  const scope = requireExplicitCountryScope(input.workCountry);
  return loadCashControlDayDetail({ ...input, workCountry: scope.workCountry });
}
