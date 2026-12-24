"use server";

import { requireAuth, userHasAnyPermission } from "@/lib/admin-auth";
import { prisma } from "@/lib/prisma";
import { primaryCustomerDisplayName } from "@/lib/customer-names";
import { getPaymentMethodLabelMap } from "@/lib/payment-method-registry";
import { resolveOrderPaymentFormDisplay } from "@/lib/order-payment-form-display";
import {
  buildOrdersExportWhereFromPreset,
  orderMatchesExportKpiAfterFetch,
  ordersExportNoDataMessage,
  type OrdersListExportPreset,
} from "@/lib/orders-list-export-presets";
import type { OrdersKpiFilterKey } from "@/lib/orders-status-kpi-filter";
import {
  formatSignedUsdDisplay,
  isDebtWithdrawalOrderStatus,
  orderDisplayUsdSigned,
} from "@/lib/debt-withdrawal-order";
import { getOrderStatusLabelMap, labelFromMap } from "@/lib/order-status-registry";
import { computeOrderLedgerView } from "@/lib/order-remaining-debt";
import { loadCollectibleRemainingUsdByOrderId } from "@/lib/orders-list-collectible-remaining";
import { resolveCountryScope } from "@/lib/country-data-scope";
import { groupByActivePayments } from "@/lib/payment-record-status";

const EXPORT_MAX_ROWS = 15_000;

function paymentTypeLabel(
  r: {
    paymentMethod: string | null;
    paymentBreakdown?: Array<{ paymentMethod: string; amount: unknown; currency: string }>;
  },
  labelMap: Record<string, string>,
): string {
  return resolveOrderPaymentFormDisplay({
    orderPaymentMethod: r.paymentMethod,
    breakdownLines: r.paymentBreakdown?.map((b) => ({
      paymentMethod: b.paymentMethod,
      amount: b.amount,
      currency: b.currency,
    })),
    labelMap,
  }).displayLabel;
}

function escapeCsv(v: string | null | undefined): string {
  const s = (v ?? "").toString().replace(/"/g, '""');
  return /[",\n\r]/.test(s) ? `"${s}"` : s;
}

export async function exportOrdersListExcelCsvAction(
  sp: Record<string, string | string[] | undefined>,
  preset: OrdersListExportPreset,
  kpiStatusFilters: OrdersKpiFilterKey[] = [],
): Promise<{ ok: true; csv: string; filenameHint: string } | { ok: false; error: string }> {
  const me = await requireAuth();
  if (!userHasAnyPermission(me, ["view_orders"])) {
    return { ok: false, error: "אין הרשאה" };
  }

  const where = buildOrdersExportWhereFromPreset(sp, preset, kpiStatusFilters);

  const [intakeLocationRows, raw, statusMap, paymentMethodMap] = await Promise.all([
    prisma.intakeLocation.findMany({
      select: { id: true, name: true },
      orderBy: { name: "asc" },
      take: 500,
    }),
    prisma.order.findMany({
      where,
      orderBy: [{ orderDate: "desc" }, { createdAt: "desc" }],
      take: EXPORT_MAX_ROWS + 1,
      select: {
        id: true,
        orderNumber: true,
        orderDate: true,
        weekCode: true,
        status: true,
        isCompleted: true,
        customerId: true,
        customerCodeSnapshot: true,
        customerNameSnapshot: true,
        paymentMethod: true,
        paymentBreakdown: {
          select: { paymentMethod: true, amount: true, currency: true },
        },
        paymentPointId: true,
        locationId: true,
        paymentPoint: { select: { pointName: true } },
        amountUsd: true,
        commissionUsd: true,
        totalUsd: true,
        debtWithdrawalUsd: true,
        totalIlsWithVat: true,
        totalIls: true,
        customer: {
          select: { displayName: true, nameAr: true, nameEn: true, nameHe: true },
        },
      },
    }),
    getOrderStatusLabelMap(),
    getPaymentMethodLabelMap(),
  ]);

  let rows = raw.length > EXPORT_MAX_ROWS ? raw.slice(0, EXPORT_MAX_ROWS) : raw;
  rows = rows.filter((r) => orderMatchesExportKpiAfterFetch(r, preset, kpiStatusFilters));

  if (rows.length === 0) {
    return { ok: false, error: ordersExportNoDataMessage(preset, "excel") };
  }

  const paySums = await groupByActivePayments(
    "orderId",
    { orderId: { in: rows.map((r) => r.id) }, amountUsd: { not: null } },
    { amountUsd: true },
  );
  const paidByOrder = new Map<string, number>();
  for (const p of paySums as Array<{ orderId: string | null; _sum: { amountUsd: unknown } }>) {
    if (p.orderId) paidByOrder.set(p.orderId, Number(p._sum.amountUsd ?? 0));
  }
  const collectibleRemainingByOrderId = await loadCollectibleRemainingUsdByOrderId(
    rows.map((r) => r.customerId).filter((id): id is string => !!id),
    resolveCountryScope(sp).workCountry,
  );

  const intakeLocationNameById = (id: string | null | undefined): string | null => {
    if (!id) return null;
    return intakeLocationRows.find((x) => x.id === id)?.name?.trim() || null;
  };

  const headers = [
    "מזהה הזמנה",
    "תאריך",
    "שבוע",
    "קוד לקוח",
    "שם לקוח",
    "סכום לפני עמלה ($)",
    "סכום כולל עמלה ($)",
    "שולם ($)",
    "יתרה ($)",
    "סטטוס הזמנה",
    "צורת תשלום",
    "מקום תשלום",
  ];

  const lines: string[] = [headers.map(escapeCsv).join(",")];

  for (const r of rows) {
    const paymentLocationName =
      r.paymentPoint?.pointName?.trim() ||
      intakeLocationNameById(r.locationId) ||
      null;
    const cust = r.customer;
    const customerName = primaryCustomerDisplayName({
      nameAr: cust?.nameAr ?? null,
      nameEn: cust?.nameEn ?? null,
      nameHe: cust?.nameHe ?? null,
      displayName: r.customerNameSnapshot ?? cust?.displayName ?? "",
    });
    const isWithdrawal = isDebtWithdrawalOrderStatus(r.status);
    const totalUsdNum = orderDisplayUsdSigned({
      status: r.status,
      totalUsd: r.totalUsd,
      amountUsd: r.amountUsd,
      commissionUsd: r.commissionUsd,
      debtWithdrawalUsd: r.debtWithdrawalUsd,
    });
    const dealNum = r.amountUsd != null ? Number(r.amountUsd) : 0;
    const ledger = computeOrderLedgerView({
      orderId: r.id,
      totalUsd: r.totalUsd,
      amountUsd: r.amountUsd,
      commissionUsd: r.commissionUsd,
      paidUsd: isWithdrawal ? 0 : paidByOrder.get(r.id) ?? 0,
    });
    const od = r.orderDate ? new Date(r.orderDate) : null;
    const dateStr = od
      ? `${String(od.getDate()).padStart(2, "0")}/${String(od.getMonth() + 1).padStart(2, "0")}/${od.getFullYear()} ${String(od.getHours()).padStart(2, "0")}:${String(od.getMinutes()).padStart(2, "0")}`
      : "—";

    const dealUsd = isWithdrawal
      ? formatSignedUsdDisplay(-Math.abs(dealNum))
      : dealNum.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const totalUsd = isWithdrawal
      ? formatSignedUsdDisplay(totalUsdNum)
      : (r.totalUsd != null ? Number(r.totalUsd) : 0).toLocaleString("en-US", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
    const paidUsd = isWithdrawal
      ? "0.00"
      : ledger.paidUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const remainingUsd = isWithdrawal
      ? "0.00"
      : (collectibleRemainingByOrderId.get(r.id) ?? ledger.remainingUsd).toLocaleString("en-US", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });

    lines.push(
      [
        r.orderNumber ?? "—",
        dateStr,
        r.weekCode ?? "—",
        r.customerCodeSnapshot?.trim() || "—",
        customerName,
        dealUsd,
        totalUsd,
        paidUsd,
        remainingUsd,
        labelFromMap(statusMap, r.status),
        paymentTypeLabel(r, paymentMethodMap),
        paymentLocationName ?? "—",
      ]
        .map(escapeCsv)
        .join(","),
    );
  }

  const csv = "\uFEFF" + lines.join("\r\n");
  return { ok: true, csv, filenameHint: `orders_${preset}` };
}
