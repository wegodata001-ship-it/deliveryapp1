"use server";

import { isAdminUser, requireAuth, userHasAnyPermission } from "@/lib/admin-auth";
import {
  countryScopeErrorMessage,
  requireExplicitCountryScope,
} from "@/lib/country-data-scope";
import {
  buildTurkeyTransferHistory,
  type TurkeyHistoryFilters,
  type TurkeyHistoryResult,
} from "@/lib/flow-control/turkey-transfer-history";
import { prisma } from "@/lib/prisma";
import type { WorkCountryCode } from "@/lib/work-country";

const VIEW_PERMS = ["cashflow.view", "view_payment_control"];

export async function loadTurkeyTransferHistoryAction(
  workCountry?: WorkCountryCode | string | null,
  filters?: TurkeyHistoryFilters,
): Promise<{ ok: true; data: TurkeyHistoryResult } | { ok: false; error: string }> {
  const me = await requireAuth();
  if (!isAdminUser(me) && !userHasAnyPermission(me, VIEW_PERMS)) {
    return { ok: false, error: "אין הרשאה" };
  }

  try {
    const scope = requireExplicitCountryScope(workCountry);
    const [movements, flows] = await Promise.all([
      prisma.turkeyTransferMovement.findMany({
        where: { countryCode: scope.workCountry },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          countryCode: true,
          weekCode: true,
          type: true,
          currency: true,
          amount: true,
          reference: true,
          notes: true,
          metadata: true,
          createdAt: true,
          createdBy: { select: { fullName: true } },
        },
      }),
      prisma.cashWeekFlow.findMany({
        where: { countryCode: scope.workCountry },
        select: {
          weekCode: true,
          countryCode: true,
          turkeyTransferUsd: true,
          turkeyTransferIls: true,
        },
      }),
    ]);

    return {
      ok: true,
      data: buildTurkeyTransferHistory({
        countryCode: scope.workCountry,
        movements: movements.map((row) => ({
          id: row.id,
          countryCode: row.countryCode,
          weekCode: row.weekCode,
          type: row.type,
          currency: row.currency,
          amount: Number(row.amount),
          reference: row.reference,
          notes: row.notes,
          metadata: row.metadata,
          createdAt: row.createdAt,
          createdByName: row.createdBy?.fullName ?? null,
        })),
        weekSummaries: flows.map((row) => ({
          weekCode: row.weekCode,
          countryCode: row.countryCode,
          turkeyTransferUsd: row.turkeyTransferUsd != null ? Number(row.turkeyTransferUsd) : null,
          turkeyTransferIls: row.turkeyTransferIls != null ? Number(row.turkeyTransferIls) : null,
        })),
        filters,
      }),
    };
  } catch (error) {
    return { ok: false, error: countryScopeErrorMessage(error) ?? "טעינת היסטוריית ההעברות נכשלה" };
  }
}
