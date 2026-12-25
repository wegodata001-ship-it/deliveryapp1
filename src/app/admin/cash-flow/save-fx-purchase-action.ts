"use server";

import { isAdminUser, requireAuth, userHasAnyPermission } from "@/lib/admin-auth";
import { persistFxPurchase } from "@/app/admin/cash-flow/flow-persist-service";
import type { FxPurchaseTrack } from "@/app/admin/cash-flow/flow-types";

const WRITE_PERMS = ["cashflow.count.edit", "view_payment_control"];

export async function saveFxPurchaseAction(input: {
  week: string;
  track: FxPurchaseTrack;
  ilsAmount: number;
  rate: number;
  remainderCashIls: number;
  remainderBankIls: number;
  remainderAction?: "CASH" | "BANK" | "SPLIT";
  remainderBankKey?: string | null;
  remainderBankLabel?: string | null;
  remainderBankAccountId?: string | null;
  note?: string | null;
  workCountry?: string | null;
}): Promise<{ ok: boolean; error?: string; auditId?: string }> {
  const authStart = Date.now();
  const me = await requireAuth();
  const authMs = Date.now() - authStart;
  if (!isAdminUser(me) && !userHasAnyPermission(me, WRITE_PERMS)) {
    return { ok: false, error: "אין הרשאה" };
  }
  console.info("[fx-purchase-perf:action]", JSON.stringify({ authMs }));
  return persistFxPurchase({
    ...input,
    track: input.track === "IL" ? "IL" : "PS",
    updatedById: me.id,
    createdByName: me.fullName ?? me.email ?? null,
    allowOverdraft: true,
  });
}
