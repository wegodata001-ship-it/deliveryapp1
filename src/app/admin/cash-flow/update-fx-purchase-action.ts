"use server";

import { isAdminUser, requireAuth, userHasAnyPermission } from "@/lib/admin-auth";
import { persistFxPurchaseUpdate } from "@/app/admin/cash-flow/flow-persist-service";
import type { FxPurchaseTrack } from "@/app/admin/cash-flow/flow-types";

const WRITE_PERMS = ["cashflow.count.edit", "view_payment_control"];

export async function updateFxPurchaseAction(input: {
  week: string;
  purchaseId: string;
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
  const me = await requireAuth();
  if (!isAdminUser(me) && !userHasAnyPermission(me, WRITE_PERMS)) {
    return { ok: false, error: "אין הרשאה" };
  }
  return persistFxPurchaseUpdate({
    ...input,
    track: input.track === "IL" ? "IL" : "PS",
    updatedById: me.id,
    createdByName: me.fullName ?? me.email ?? null,
  });
}
