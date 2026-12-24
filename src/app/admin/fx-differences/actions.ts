"use server";

import { isAdminUser, requireAuth, userHasAnyPermission } from "@/lib/admin-auth";
import { prisma } from "@/lib/prisma";
import { primaryCustomerDisplayName } from "@/lib/customer-names";
import { requireExplicitCountryScope } from "@/lib/country-data-scope";
import { loadPaymentFxDifferenceMovements } from "@/lib/payment-fx-difference-load";
import {
  filterFxDifferenceMovements,
  fxDifferenceWeekCodes,
  summarizeFxDifferenceReport,
  type FxDifferenceReportFilters,
  type FxDifferenceReportRow,
  type FxDifferenceReportSummary,
} from "@/lib/fx-difference-report";

const VIEW_PERMS = ["cashflow.view", "view_payment_control"];

export type FxDifferenceCustomerOption = {
  id: string;
  label: string;
};

export type FxDifferenceReportPayload = {
  rows: FxDifferenceReportRow[];
  summary: FxDifferenceReportSummary;
  filters: FxDifferenceReportFilters;
  canExport: boolean;
};

async function requireFxViewer() {
  const me = await requireAuth();
  if (!isAdminUser(me) && !userHasAnyPermission(me, VIEW_PERMS)) {
    return null;
  }
  return me;
}

function canExportFx(me: NonNullable<Awaited<ReturnType<typeof requireFxViewer>>>): boolean {
  return isAdminUser(me) || userHasAnyPermission(me, ["view_payment_control", "cashflow.export"]);
}

export async function listFxDifferenceCustomersAction(
  workCountry?: string | null,
): Promise<FxDifferenceCustomerOption[]> {
  const me = await requireFxViewer();
  if (!me) return [];
  try {
  const scope = requireExplicitCountryScope(workCountry);
  const customers = await prisma.customer.findMany({
    where: { deletedAt: null, isActive: true, countryCode: scope.workCountry },
    take: 500,
    orderBy: { customerCode: "asc" },
    select: {
      id: true,
      customerCode: true,
      displayName: true,
      nameAr: true,
      nameEn: true,
      nameHe: true,
    },
  });
  return customers.map((customer) => {
    const name = primaryCustomerDisplayName({
      nameAr: customer.nameAr,
      nameEn: customer.nameEn,
      nameHe: customer.nameHe,
      displayName: customer.displayName ?? "",
    });
    return {
      id: customer.id,
      label: customer.customerCode ? `${name} (${customer.customerCode})` : name,
    };
  });
  } catch {
    return [];
  }
}

export async function loadFxDifferenceReportAction(
  filters: FxDifferenceReportFilters,
): Promise<{ ok: true; data: FxDifferenceReportPayload } | { ok: false; error: string }> {
  const me = await requireFxViewer();
  if (!me) return { ok: false, error: "אין הרשאה" };

  const weekCodes = fxDifferenceWeekCodes(filters);
  if (weekCodes == null) return { ok: false, error: "טווח השבועות אינו תקין" };

  try {
    const scope = requireExplicitCountryScope(filters.workCountry);
    const loaded = await loadPaymentFxDifferenceMovements({
      scope,
      customerId: filters.customerId,
      weekCodes: weekCodes.length > 0 ? weekCodes : undefined,
    });
    const filtered = filterFxDifferenceMovements(loaded, filters);
    const ids = [...new Set(filtered.map((row) => row.customerId).filter(Boolean))];
    const customers = ids.length
      ? await prisma.customer.findMany({
          where: { id: { in: ids } },
          select: {
            id: true,
            displayName: true,
            nameAr: true,
            nameEn: true,
            nameHe: true,
          },
        })
      : [];
    const names = new Map(
      customers.map((customer) => [
        customer.id,
        primaryCustomerDisplayName({
          nameAr: customer.nameAr,
          nameEn: customer.nameEn,
          nameHe: customer.nameHe,
          displayName: customer.displayName ?? "",
        }),
      ]),
    );
    const rows: FxDifferenceReportRow[] = filtered.map((row) => ({
      ...row,
      customerName: names.get(row.customerId) || row.customerCode || "—",
    }));
    return {
      ok: true,
      data: {
        rows,
        summary: summarizeFxDifferenceReport(rows),
        filters,
        canExport: canExportFx(me),
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "טעינת הפרשי השער נכשלה";
    return { ok: false, error: message };
  }
}
