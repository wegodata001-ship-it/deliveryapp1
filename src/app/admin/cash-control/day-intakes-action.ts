"use server";

import { requireAuth, userHasAnyPermission } from "@/lib/admin-auth";
import { loadCashControlDayIntakes } from "@/app/admin/cash-control/daily-service";
import type { CashDailyMethodDetailRow } from "@/app/admin/cash-control/daily-types";
import type { CashDailyMethodId } from "@/lib/cash-control-daily";

const READ_PERMS = ["view_payment_control", "cashflow.view"];

export async function listCashControlDayIntakesAction(input: {
  week: string;
  dateYmd: string;
  column: CashDailyMethodId;
  workCountry?: string | null;
}): Promise<CashDailyMethodDetailRow[]> {
  const me = await requireAuth();
  if (!userHasAnyPermission(me, READ_PERMS)) return [];
  const { requireExplicitCountryScope } = await import("@/lib/country-data-scope");
  const scope = requireExplicitCountryScope(input.workCountry);
  return loadCashControlDayIntakes({ ...input, workCountry: scope.workCountry });
}
