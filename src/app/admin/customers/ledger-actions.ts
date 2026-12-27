"use server";

import { requireAuth, userHasAnyPermission } from "@/lib/admin-auth";
import { primaryCustomerDisplayName } from "@/lib/customer-names";
import {
  isCustomerCodeTaken,
  normalizeCustomerCodeInput,
  suggestNextCustomerCode,
} from "@/lib/customer-code";
import { normalizeCustomerPlaceInput } from "@/lib/customer-place";
import { rememberCustomerPlace } from "@/lib/customer-place-catalog";
import { prisma } from "@/lib/prisma";
import { recordActivityAudit } from "@/lib/activity-audit";
import { scheduleRevalidateAfterCustomerCreate } from "@/lib/revalidate-customer-create";
import { perfEnabled } from "@/lib/perf-log";
import {
  DEFAULT_CLIENT_LEDGER_LIST_SORT,
  type ClientCreateInput,
  type ClientCreateResult,
  type ClientLedgerListSort,
  type ClientLedgerPayload,
} from "@/app/admin/customers/ledger-types";
import {
  CLIENT_LEDGER_VIEW_PERMISSIONS,
  buildClientLedgerListWhere,
  clientLedgerExportWhere,
  clientLedgerListOrderBy,
  customerLedgerListWhere,
} from "@/lib/client-ledger-list-where";
import {
  buildClientLedgerExportHtml,
  clientLedgerExportFilename,
  clientLedgerExportRow,
  generateClientLedgerExcel,
  type ClientLedgerExportKind,
  type ClientLedgerExportRecord,
  type ClientLedgerExportScope,
} from "@/lib/client-ledger-export";
import { CountryScopeError } from "@/lib/country-data-scope";

async function isCustomerVisibleInLedgerList(customerId: string, workCountry: string): Promise<boolean> {
  const count = await prisma.customer.count({
    where: { id: customerId.trim(), ...customerLedgerListWhere(workCountry) },
  });
  return count > 0;
}

const CLIENT_LEDGER_EXPORT_SELECT = {
  customerCode: true,
  oldCustomerCode: true,
  nameHe: true,
  nameAr: true,
  nameEn: true,
  displayName: true,
  phone: true,
  phone2: true,
  email: true,
  address: true,
  city: true,
  region: true,
  country: true,
  notes: true,
  customerType: true,
  isActive: true,
  countryCode: true,
  createdAt: true,
  updatedAt: true,
} as const;

async function loadClientLedgerExportRecords(params: {
  workCountry: string;
  scope: ClientLedgerExportScope;
  query?: string;
  fromYmd?: string;
  toYmd?: string;
  sort?: ClientLedgerListSort;
}): Promise<ClientLedgerExportRecord[]> {
  const scope = params.scope === "filtered" ? "filtered" : "all";
  const where = clientLedgerExportWhere({
    workCountry: params.workCountry,
    scope,
    query: params.query,
    fromYmd: params.fromYmd,
    toYmd: params.toYmd,
  });
  const sort = scope === "filtered" ? (params.sort ?? DEFAULT_CLIENT_LEDGER_LIST_SORT) : DEFAULT_CLIENT_LEDGER_LIST_SORT;
  return prisma.customer.findMany({
    where,
    orderBy: clientLedgerListOrderBy(sort),
    select: CLIENT_LEDGER_EXPORT_SELECT,
  });
}

export async function suggestNextCustomerCodeAction(): Promise<{ ok: true; code: string } | { ok: false; error: string }> {
  const me = await requireAuth();
  if (!userHasAnyPermission(me, ["create_orders", "view_customers", "edit_orders"])) {
    return { ok: false, error: "אין הרשאה" };
  }
  const code = await suggestNextCustomerCode();
  return { ok: true, code };
}

export async function createClientAction(
  input: ClientCreateInput,
): Promise<{ ok: true; client: ClientCreateResult } | { ok: false; error: string }> {
  const t0 = Date.now();
  const me = await requireAuth();
  const authMs = Date.now() - t0;
  if (!userHasAnyPermission(me, ["create_orders", "view_customers", "edit_orders"])) {
    return { ok: false, error: "אין הרשאה" };
  }

  const customerCode = normalizeCustomerCodeInput(input.customerCode);
  const nameAr = input.nameAr.trim();
  const nameEn = input.nameEn?.trim() || null;
  const phone = input.phone?.trim() || null;
  const phone2 = input.phone2?.trim() || null;
  const country = normalizeCustomerPlaceInput(input.country);
  const email = input.email?.trim() || null;
  const notes = input.notes?.trim() || null;
  if (!customerCode) return { ok: false, error: "יש להזין קוד לקוח" };
  if (!nameAr) return { ok: false, error: "שם ערבית חובה" };

  const dupStart = Date.now();
  if (await isCustomerCodeTaken(customerCode)) {
    return { ok: false, error: "קוד לקוח כבר קיים במערכת" };
  }
  const dupCheckMs = Date.now() - dupStart;

  const createStart = Date.now();
  const created = await prisma.customer.create({
    data: {
      customerCode,
      displayName: nameAr,
      nameAr,
      nameEn,
      phone,
      phone2,
      country,
      email,
      notes,
      isActive: true,
    },
    select: {
      id: true,
      customerCode: true,
      displayName: true,
      nameAr: true,
      nameEn: true,
      phone: true,
      phone2: true,
      country: true,
      email: true,
      createdAt: true,
    },
  });
  const createMs = Date.now() - createStart;

  try {
    await rememberCustomerPlace(created.country ?? country);
  } catch {
    /* שמירת הלקוח לא תלויה בקטלוג המקומות */
  }

  scheduleRevalidateAfterCustomerCreate(created.id);

  recordActivityAudit({
    userId: me.id,
    actionType: "CUSTOMER_CREATED",
    entityType: "Customer",
    entityId: created.id,
    metadata: {
      customerName: created.displayName,
      customerCode: created.customerCode ?? customerCode,
    },
  });

  const ar = created.nameAr ?? created.displayName ?? nameAr;
  const en = created.nameEn ?? nameEn;
  const client: ClientCreateResult = {
    customerId: created.id,
    id: created.id,
    customerCode: created.customerCode ?? customerCode,
    customerNameAr: ar,
    customerNameEn: en,
    name: ar,
    phone: created.phone ?? phone ?? null,
    phone2: created.phone2 ?? phone2 ?? null,
    country: created.country ?? country ?? null,
    email: created.email,
    createdAt: created.createdAt.toISOString(),
  };

  const totalMs = Date.now() - t0;
  if (perfEnabled() || totalMs > 500) {
    console.info("[customer-create-perf]", {
      authMs,
      dupCheckMs,
      createMs,
      totalMs,
      customerId: created.id,
    });
  }

  return { ok: true, client };
}

export async function listClientsLedgerAction(params: {
  workCountry?: string;
  query?: string;
  page?: number;
  pageSize?: number;
  fromYmd?: string;
  toYmd?: string;
  sort?: ClientLedgerListSort;
}): Promise<ClientLedgerPayload> {
  const me = await requireAuth();
  if (!userHasAnyPermission(me, [...CLIENT_LEDGER_VIEW_PERMISSIONS])) {
    return { rows: [], total: 0, page: 1, pageSize: 8, totalPages: 1 };
  }

  const pageSize = Math.min(500, Math.max(1, Math.floor(params.pageSize || 8)));
  const requestedPage = Math.max(1, Math.floor(params.page || 1));
  const sort = params.sort ?? DEFAULT_CLIENT_LEDGER_LIST_SORT;
  let where;
  try {
    where = buildClientLedgerListWhere({
      workCountry: params.workCountry ?? "",
      query: params.query,
      fromYmd: params.fromYmd,
      toYmd: params.toYmd,
    });
  } catch (e) {
    if (e instanceof CountryScopeError) {
      return { rows: [], total: 0, page: 1, pageSize, totalPages: 1 };
    }
    throw e;
  }

  const total = await prisma.customer.count({ where });
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const skip = (page - 1) * pageSize;
  const now = Date.now();
  const orderBy = clientLedgerListOrderBy(sort);

  const rows = await prisma.customer.findMany({
    where,
    orderBy,
    skip,
    take: pageSize,
    select: {
      id: true,
      displayName: true,
      customerCode: true,
      nameAr: true,
      nameEn: true,
      nameHe: true,
      phone: true,
      email: true,
      createdAt: true,
    },
  });

  return {
    rows: rows.map((r) => ({
      id: r.id,
      name: primaryCustomerDisplayName({
        nameAr: r.nameAr,
        nameEn: r.nameEn,
        nameHe: r.nameHe,
        displayName: r.displayName,
      }),
      customerCode: r.customerCode,
      nameAr: r.nameAr,
      nameEn: r.nameEn,
      phone: r.phone,
      email: r.email,
      createdAt: r.createdAt.toISOString(),
      isNew: now - r.createdAt.getTime() <= 1000 * 60 * 60 * 24 * 3,
    })),
    total,
    page,
    pageSize,
    totalPages,
  };
}

export async function exportClientsLedgerAction(params: {
  kind: ClientLedgerExportKind;
  scope: ClientLedgerExportScope;
  workCountry?: string;
  query?: string;
  fromYmd?: string;
  toYmd?: string;
  sort?: ClientLedgerListSort;
}): Promise<{ ok: true; base64: string; filename: string; mime: string } | { ok: false; error: string }> {
  try {
    const me = await requireAuth();
    if (!userHasAnyPermission(me, [...CLIENT_LEDGER_VIEW_PERMISSIONS])) {
      return { ok: false, error: "אין הרשאה לייצוא נתוני לקוחות" };
    }

    const scope = params.scope === "filtered" ? "filtered" : "all";
    const records = await loadClientLedgerExportRecords({
      workCountry: params.workCountry ?? "",
      scope,
      query: params.query,
      fromYmd: params.fromYmd,
      toYmd: params.toYmd,
      sort: params.sort,
    });
    if (!records.length) return { ok: false, error: "אין נתונים לייצוא" };

    const rows = records.map((record) => clientLedgerExportRow(record));
    if (params.kind === "excel") {
      const buf = generateClientLedgerExcel({ scope, rows });
      return {
        ok: true,
        base64: Buffer.from(buf).toString("base64"),
        filename: clientLedgerExportFilename(scope, "xlsx"),
        mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      };
    }

    const html = buildClientLedgerExportHtml({ scope, rows });
    return {
      ok: true,
      base64: Buffer.from(html, "utf-8").toString("base64"),
      filename: clientLedgerExportFilename(scope, "html"),
      mime: "text/html; charset=utf-8",
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "ייצוא נכשל" };
  }
}
