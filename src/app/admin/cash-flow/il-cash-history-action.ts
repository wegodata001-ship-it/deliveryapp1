"use server";

import { isAdminUser, requireAuth, userHasAnyPermission } from "@/lib/admin-auth";
import {
  cashExpenseWhereForCountryScope,
  countryScopeErrorMessage,
  mergePaymentWhere,
  requireExplicitCountryScope,
} from "@/lib/country-data-scope";
import { parseFxPurchasesJson } from "@/lib/flow-control/flow-calculation-service";
import {
  buildIlCashHistory,
  type IlCashCurrency,
  type IlCashHistoryFilters,
  type IlCashHistoryResult,
  type IlCashHistoryStamp,
} from "@/lib/flow-control/il-cash-history";
import { loadSimpleWeekFacts } from "@/lib/flow-control/simple-cash-flow-load";
import type { SimpleExpense } from "@/lib/flow-control/simple-cash-flow";
import { prisma } from "@/lib/prisma";
import { getAhWeekRange } from "@/lib/weeks/ah-week";
import { listAhWeekCodesUpTo, parseAhWeekNumber } from "@/lib/weeks/ah-week-nav";
import type { WorkCountryCode } from "@/lib/work-country";

const VIEW_PERMS = ["cashflow.view", "view_payment_control"];

function displayWhen(value: Date | string | null | undefined, fallback = ""): string {
  if (!value) return fallback;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return typeof value === "string" ? value : fallback;
  return date.toLocaleString("he-IL", { timeZone: "Asia/Jerusalem" });
}

export async function loadIlCashHistoryAction(
  workCountry: WorkCountryCode | string | null | undefined,
  currency: IlCashCurrency,
  filters?: IlCashHistoryFilters,
): Promise<{ ok: true; data: IlCashHistoryResult } | { ok: false; error: string }> {
  const me = await requireAuth();
  if (!isAdminUser(me) && !userHasAnyPermission(me, VIEW_PERMS)) {
    return { ok: false, error: "אין הרשאה" };
  }
  try {
    const scope = requireExplicitCountryScope(workCountry);
    const [paymentWeeks, expenseWeeks, flowWeeks, turkeyWeeks] = await Promise.all([
      prisma.payment.findMany({
        where: mergePaymentWhere({ weekCode: { not: null } }, scope),
        distinct: ["weekCode"],
        select: { weekCode: true },
      }),
      prisma.cashExpense.findMany({
        where: { ...cashExpenseWhereForCountryScope(scope), weekCode: { not: null } },
        distinct: ["weekCode"],
        select: { weekCode: true },
      }),
      prisma.cashWeekFlow.findMany({
        where: { countryCode: scope.workCountry },
        select: { weekCode: true, fxPurchases: true },
      }),
      prisma.turkeyTransferMovement.findMany({
        where: { countryCode: scope.workCountry },
        distinct: ["weekCode"],
        select: { weekCode: true },
      }),
    ]);
    let maxWeek = 0;
    for (const row of [...paymentWeeks, ...expenseWeeks, ...flowWeeks, ...turkeyWeeks]) {
      const n = parseAhWeekNumber(row.weekCode);
      if (n != null && n > maxWeek) maxWeek = n;
    }
    const weekCodes = maxWeek > 0 ? listAhWeekCodesUpTo(`AH-${maxWeek}`) : [];
    const [expenseRows, turkeyRows] = await Promise.all([
      weekCodes.length
        ? prisma.cashExpense.findMany({
            where: {
              ...cashExpenseWhereForCountryScope(scope),
              weekCode: { in: weekCodes },
              status: "ACTIVE",
            },
            select: {
              id: true,
              weekCode: true,
              amount: true,
              currency: true,
              paymentMethod: true,
              notes: true,
              createdAt: true,
              createdBy: { select: { fullName: true } },
            },
          })
        : Promise.resolve([]),
      weekCodes.length
        ? prisma.turkeyTransferMovement.findMany({
            where: { countryCode: scope.workCountry, weekCode: { in: weekCodes } },
            select: {
              id: true,
              weekCode: true,
              createdAt: true,
              createdBy: { select: { fullName: true } },
            },
          })
        : Promise.resolve([]),
    ]);
    const expensesByWeek = new Map<string, SimpleExpense[]>();
    const stamps: Record<string, IlCashHistoryStamp> = {};
    for (const row of expenseRows) {
      const code = row.weekCode?.trim();
      if (!code) continue;
      const list = expensesByWeek.get(code) ?? [];
      list.push({
        id: row.id,
        amount: Number(row.amount),
        currency: row.currency === "USD" ? "USD" : "ILS",
        paymentMethod: row.paymentMethod,
        notes: row.notes,
      });
      expensesByWeek.set(code, list);
      const stamp = { when: displayWhen(row.createdAt), user: row.createdBy?.fullName ?? "" };
      stamps[`${code}:x:${row.id}`] = stamp;
      stamps[`${code}:e:${row.id}`] = stamp;
    }
    for (const row of turkeyRows) {
      stamps[`${row.weekCode}:tr:${row.id}`] = {
        when: displayWhen(row.createdAt),
        user: row.createdBy?.fullName ?? "",
      };
    }
    for (const flow of flowWeeks) {
      const week = flow.weekCode;
      const range = getAhWeekRange(week);
      for (const purchase of parseFxPurchasesJson(flow.fxPurchases ?? null)) {
        const stamp = {
          when: displayWhen(purchase.createdAt, range?.from ?? ""),
          user: purchase.createdByName ?? "",
        };
        stamps[`${week}:fx-ils:${purchase.id}`] = stamp;
        stamps[`${week}:fx-usd:${purchase.id}`] = stamp;
        stamps[`${week}:fx-com-ils:${purchase.id}`] = stamp;
        stamps[`${week}:fx-com-usd:${purchase.id}`] = stamp;
      }
    }
    const loaded = await loadSimpleWeekFacts(weekCodes, scope, expensesByWeek);
    return {
      ok: true,
      data: buildIlCashHistory({
        countryCode: scope.workCountry,
        currency,
        facts: loaded.facts,
        filters,
        stamps,
      }),
    };
  } catch (error) {
    return {
      ok: false,
      error: countryScopeErrorMessage(error) ?? (error instanceof Error ? error.message : "טעינת ההיסטוריה נכשלה"),
    };
  }
}
