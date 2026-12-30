"use server";

import { requireAuth, userHasAnyPermission } from "@/lib/admin-auth";
import {
  getPaymentCaptureAllocations,
  getPaymentSourcePreview,
  getPaymentsSourceKpis,
  listPaymentsSourceForExport,
  listPaymentsSourceTable,
  loadPaymentsSourceCollectionSummary,
  type PaymentsSourceFilters,
  type PaymentsSourceListQuery,
} from "@/lib/payments-source-table";
import { paymentsCollectionExportLines } from "@/lib/payments-collection-summary";
import type { PaymentCaptureAllocationRow } from "@/lib/payments-source-shared";
import { requireExplicitCountryScope } from "@/lib/country-data-scope";
import { workEnvironmentLabelHe, type WorkCountryCode } from "@/lib/work-country";

async function ensurePaymentsTableAccess() {
  const me = await requireAuth();
  if (!userHasAnyPermission(me, ["manage_settings"])) {
    throw new Error("אין הרשאה");
  }
  return me;
}

export type PaymentsSourceListPayload = Awaited<ReturnType<typeof listPaymentsSourceTable>> & {
  kpis: Awaited<ReturnType<typeof getPaymentsSourceKpis>>;
};

export async function listPaymentsSourceTableAction(
  query: PaymentsSourceListQuery & { search?: string; workCountry?: WorkCountryCode },
): Promise<PaymentsSourceListPayload> {
  await ensurePaymentsTableAccess();
  const { search, workCountry, ...rest } = query;
  const scopedCountry = requireExplicitCountryScope(workCountry).workCountry;
  const filters: PaymentsSourceFilters = {
    ...(rest.filters ?? {}),
    workCountry: scopedCountry,
    ...(search?.trim() ? { search: search.trim() } : {}),
  };
  const [list, kpis] = await Promise.all([
    listPaymentsSourceTable({ ...rest, filters }),
    getPaymentsSourceKpis(filters),
  ]);
  return { ...list, kpis };
}

export async function getPaymentSourcePreviewAction(
  customerId: string,
): Promise<Awaited<ReturnType<typeof getPaymentSourcePreview>>> {
  await ensurePaymentsTableAccess();
  return getPaymentSourcePreview(customerId);
}

export async function getPaymentCaptureAllocationsAction(
  paymentId: string,
): Promise<PaymentCaptureAllocationRow[]> {
  await ensurePaymentsTableAccess();
  return getPaymentCaptureAllocations(paymentId);
}

export type PaymentsExportKind = "excel" | "pdf";

export async function exportPaymentsSourceAction(
  query: PaymentsSourceListQuery & { search?: string; workCountry?: WorkCountryCode },
  kind: PaymentsExportKind,
): Promise<{ ok: true; base64: string; filename: string; mime: string } | { ok: false; error: string }> {
  try {
    await ensurePaymentsTableAccess();
    const { search, workCountry, ...rest } = query;
    const scopedCountry = requireExplicitCountryScope(workCountry).workCountry;
    const filters: PaymentsSourceFilters = {
      ...(rest.filters ?? {}),
      workCountry: scopedCountry,
      ...(search?.trim() ? { search: search.trim() } : {}),
    };
    const { page: _page, limit: _limit, ...exportQuery } = rest;
    const [rows, collection] = await Promise.all([
      listPaymentsSourceForExport({ ...exportQuery, filters }),
      loadPaymentsSourceCollectionSummary(filters),
    ]);
    if (rows.length === 0) return { ok: false, error: "אין שורות לייצוא" };
    const summaryLines = paymentsCollectionExportLines(collection, {
      countryLabel: workEnvironmentLabelHe(scopedCountry),
      weekCode: filters.weekCode,
      fromYmd: filters.fromYmd,
      toYmd: filters.toYmd,
    });
    if (filters.status === "CANCELLED" || filters.status === "ALL") {
      summaryLines.push(["תשלומים מבוטלים מוצגים להיסטוריה ואינם נכללים בתקבולים בפועל"]);
    }

    const headers = [
      "מספר תשלום",
      "תאריך",
      "לקוח",
      "מזומן דולר",
      "מזומן שקל",
      "אשראי",
      "העברה שקל",
      "העברה דולר",
      "צ׳קים",
      "סה״כ קיזוז ($)",
      "סטטוס",
    ];
    const { formatPaymentsListMixedMoney, formatPaymentsListMoney } = await import(
      "@/lib/payments-source-breakdown"
    );
    const data = rows.map((r) => [
      r.paymentCode,
      r.paymentDateYmd,
      r.customerName,
      formatPaymentsListMoney(r.breakdown.cashUsd, "USD"),
      formatPaymentsListMoney(r.breakdown.cashIls, "ILS"),
      formatPaymentsListMixedMoney(r.breakdown.creditUsd, r.breakdown.creditIls),
      formatPaymentsListMoney(r.breakdown.bankIls, "ILS"),
      formatPaymentsListMoney(r.breakdown.bankUsd, "USD"),
      formatPaymentsListMixedMoney(r.breakdown.checkUsd, r.breakdown.checkIls),
      r.totalUsd === "—" ? "—" : `$${r.totalUsd}`,
      r.statusLabel,
    ]);

    const stamp = new Date().toISOString().slice(0, 10);

    if (kind === "excel") {
      const { generateExcel } = await import("@/lib/reports-excel");
      const buf = generateExcel(headers, data, [
        [`דוח תשלומים · ${workEnvironmentLabelHe(scopedCountry)} · ${stamp}`],
        ...summaryLines,
      ]);
      return {
        ok: true,
        base64: Buffer.from(buf).toString("base64"),
        filename: `payments_${stamp}.xlsx`,
        mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      };
    }

    const { buildAtlasExportHtml } = await import("@/lib/atlas-export-html");
    const summaryRows = summaryLines
      .filter((line) => line.length > 0)
      .map((line) => [line[0] ?? "", line[1] ?? "", "", "", "", "", "", "", "", "", ""]);
    const html = `${buildAtlasExportHtml({
      title: `דוח תשלומים · ${workEnvironmentLabelHe(scopedCountry)} · ${stamp}`,
      headers,
      rows: [...data, ["", "", "", "", "", "", "", "", "", "", ""], ...summaryRows],
      meta: {
        extraMeta: `${workEnvironmentLabelHe(scopedCountry)} · הופק: ${stamp} · קליטות פעילות ${collection.captureCount}`,
      },
    })}<style>
      @media print {
        body, table, th, td, h1, h2, p, span, strong { color: #000 !important; background: #fff !important; }
        th { border-bottom: 1px solid #000 !important; }
        td { border-bottom: 1px solid #999 !important; }
      }
    </style>`;
    return {
      ok: true,
      base64: Buffer.from(html, "utf-8").toString("base64"),
      filename: `payments_${stamp}.html`,
      mime: "text/html; charset=utf-8",
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "ייצוא נכשל" };
  }
}
