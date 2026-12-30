import "server-only";

import { Prisma } from "@prisma/client";
import { ORDER_STATUS_META } from "@/constants/order-status";
import {
  customerAccountSignedUsd,
  getCustomerAccountBalancesMany,
} from "@/lib/customer-account-balances";
import { primaryCustomerDisplayName } from "@/lib/customer-names";
import { isDebtWithdrawalOrderStatus } from "@/lib/debt-withdrawal-order";
import type {
  CustomerProfileOrderRow,
  CustomerProfilePaymentRow,
  CustomersModuleListRow,
  CustomersModuleListResult,
  CustomersPdfScope,
  CustomerWorkspaceOrderRow,
  CustomerWorkspacePaymentRow,
} from "@/lib/customers-module-types";
import { CUSTOMER_WORKSPACE_ROW_LIMIT } from "@/lib/customers-module-types";
import { currentCustomerFinancialScopeForWorkCountry } from "@/lib/customer-financial-scope";
import {
  customerWhereForCountryScope,
  mergeCustomerWhere,
} from "@/lib/country-data-scope";
import { computeOrderOpenDebtUsd } from "@/lib/order-remaining-debt";
import { loadCollectibleRemainingUsdByOrderId } from "@/lib/orders-list-collectible-remaining";
import { prisma } from "@/lib/prisma";
import {
  activePaidPaymentWhere,
  PAYMENT_RECORD_STATUS_CANCELLED,
} from "@/lib/payment-record-status-shared";
import { PAYMENT_METHOD_LABELS } from "@/lib/payments-source-shared";
import { paymentRecordUsdEquivalent } from "@/lib/payment-usd-equivalent";
import { type WorkCountryCode } from "@/lib/work-country";
import { formatLocalYmd } from "@/lib/work-week";

export type {
  CustomerProfileDetails,
  CustomerProfileKpis,
  CustomerProfileOrderRow,
  CustomerProfilePaymentRow,
  CustomerProfilePayload,
  CustomersModuleListRow,
  CustomersModuleListResult,
  CustomerWorkspaceOrderRow,
  CustomerWorkspacePaymentRow,
  CustomerWorkspaceShipmentRow,
  ShipmentCustomerLinkAudit,
} from "@/lib/customers-module-types";

export {
  auditShipmentCustomerLinks,
  listCustomerWorkspaceShipments,
} from "@/app/admin/shipments/service";

export { CUSTOMER_WORKSPACE_ROW_LIMIT } from "@/lib/customers-module-types";

const customerSelect = {
  id: true,
  customerCode: true,
  oldCustomerCode: true,
  displayName: true,
  nameAr: true,
  nameEn: true,
  nameHe: true,
  phone: true,
  country: true,
} as const;

function dec2(d: Prisma.Decimal | number | string): string {
  const n = d instanceof Prisma.Decimal ? d : new Prisma.Decimal(d);
  return n.toDecimalPlaces(2, 4).toFixed(2);
}

function mapCustomerRow(
  c: Prisma.CustomerGetPayload<{ select: typeof customerSelect }>,
  agg: { ordersUsd: Prisma.Decimal; paymentsUsd: Prisma.Decimal; balanceUsd: Prisma.Decimal },
): CustomersModuleListRow {
  const code = (c.customerCode ?? c.oldCustomerCode ?? "").trim() || "—";
  return {
    id: c.id,
    code,
    name: primaryCustomerDisplayName(c) || c.displayName || "—",
    nameAr: (c.nameAr ?? "").trim(),
    phone: (c.phone ?? "").trim() || "—",
    country: (c.country ?? "").trim() || "—",
    ordersTotalUsd: dec2(agg.ordersUsd),
    paymentsTotalUsd: dec2(agg.paymentsUsd),
    balanceUsd: dec2(agg.balanceUsd),
  };
}

function customerSearchWhere(search: string): Prisma.CustomerWhereInput {
  const q = search.trim();
  if (!q) return {};
  return {
    OR: [
      { displayName: { contains: q, mode: "insensitive" } },
      { nameAr: { contains: q, mode: "insensitive" } },
      { nameEn: { contains: q, mode: "insensitive" } },
      { nameHe: { contains: q, mode: "insensitive" } },
      { customerCode: { contains: q, mode: "insensitive" } },
      { oldCustomerCode: { contains: q, mode: "insensitive" } },
      { phone: { contains: q, mode: "insensitive" } },
    ],
  };
}

/** רשימת לקוחות + סכומי הזמנות/תשלומים/יתרה — מקור חישוב יחיד */
export async function listCustomersModule(
  opts: { page?: number; limit?: number; search?: string; workCountry?: WorkCountryCode } = {},
): Promise<CustomersModuleListResult> {
  const limit = Math.min(50, Math.max(1, Math.floor(opts.limit ?? 25)));
  const page = Math.max(1, Math.floor(opts.page ?? 1));
  const skip = (page - 1) * limit;
  const search = (opts.search ?? "").trim();
  const { requireExplicitCountryScope } = await import("@/lib/country-data-scope");
  const scope = requireExplicitCountryScope(opts.workCountry);
  const workCountry = scope.workCountry;
  const balanceScope = currentCustomerFinancialScopeForWorkCountry(workCountry);
  const countryScope = scope;

  const customers = await prisma.customer.findMany({
    where: mergeCustomerWhere({ deletedAt: null, ...customerSearchWhere(search) }, countryScope),
    orderBy: { displayName: "asc" },
    skip,
    take: limit + 1,
    select: customerSelect,
  });

  const hasMore = customers.length > limit;
  const slice = hasMore ? customers.slice(0, limit) : customers;
  const ids = slice.map((c) => c.id);
  if (ids.length === 0) return { rows: [], page, limit, hasMore: false };

  const balances = await getCustomerAccountBalancesMany(ids, balanceScope);

  const rows = slice.map((c) => {
    const b = balances.get(c.id);
    const ordersUsd = new Prisma.Decimal((b?.totalOrdersUsd ?? 0).toFixed(2));
    const paymentsUsd = new Prisma.Decimal((b?.totalPaymentsUsd ?? 0).toFixed(2));
    const balanceUsd = new Prisma.Decimal(customerAccountSignedUsd(b ?? {
      openDebtUsd: 0,
      availableCreditUsd: 0,
    }).toFixed(2));
    return mapCustomerRow(c, { ordersUsd, paymentsUsd, balanceUsd });
  });

  return { rows, page, limit, hasMore };
}

export type { CustomersPdfScope } from "@/lib/customers-module-types";

const BALANCE_EPS = 0.0001;

function balanceUsdNumber(value: string): number {
  const n = Number(String(value ?? "").replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

/** רשימת לקוחות לייצוא PDF — לפי היקף (נוכחי / כל / חוב / זכות) */
export async function listCustomersModuleForExport(opts: {
  workCountry?: WorkCountryCode;
  scope: CustomersPdfScope;
  customerId?: string | null;
}): Promise<CustomersModuleListRow[]> {
  const { requireExplicitCountryScope } = await import("@/lib/country-data-scope");
  const scope = requireExplicitCountryScope(opts.workCountry);
  const workCountry = scope.workCountry;
  const balanceScope = currentCustomerFinancialScopeForWorkCountry(workCountry);
  const countryScope = scope;

  if (opts.scope === "current") {
    const cid = opts.customerId?.trim();
    if (!cid) return [];
    const customer = await prisma.customer.findFirst({
      where: mergeCustomerWhere({ id: cid, deletedAt: null }, countryScope),
      select: customerSelect,
    });
    if (!customer) return [];
    const balances = await getCustomerAccountBalancesMany([cid], balanceScope);
    const b = balances.get(cid);
    return [
      mapCustomerRow(customer, {
        ordersUsd: new Prisma.Decimal((b?.totalOrdersUsd ?? 0).toFixed(2)),
        paymentsUsd: new Prisma.Decimal((b?.totalPaymentsUsd ?? 0).toFixed(2)),
        balanceUsd: new Prisma.Decimal(customerAccountSignedUsd(b ?? {
          openDebtUsd: 0,
          availableCreditUsd: 0,
        }).toFixed(2)),
      }),
    ];
  }

  const customers = await prisma.customer.findMany({
    where: mergeCustomerWhere({ deletedAt: null }, countryScope),
    orderBy: { displayName: "asc" },
    select: customerSelect,
  });
  if (!customers.length) return [];

  const balances = await getCustomerAccountBalancesMany(
    customers.map((c) => c.id),
    balanceScope,
  );

  let rows = customers.map((c) => {
    const b = balances.get(c.id);
    return mapCustomerRow(c, {
      ordersUsd: new Prisma.Decimal((b?.totalOrdersUsd ?? 0).toFixed(2)),
      paymentsUsd: new Prisma.Decimal((b?.totalPaymentsUsd ?? 0).toFixed(2)),
      balanceUsd: new Prisma.Decimal(customerAccountSignedUsd(b ?? {
        openDebtUsd: 0,
        availableCreditUsd: 0,
      }).toFixed(2)),
    });
  });

  if (opts.scope === "debt") {
    rows = rows.filter((r) => balanceUsdNumber(r.balanceUsd) > BALANCE_EPS);
  } else if (opts.scope === "credit") {
    rows = rows.filter((r) => balanceUsdNumber(r.balanceUsd) < -BALANCE_EPS);
  }

  return rows;
}

export function customerDisplayCode(c: {
  customerCode: string | null;
  oldCustomerCode: string | null;
}): string {
  return (c.customerCode ?? c.oldCustomerCode ?? "").trim() || "—";
}

export function customerDisplayName(c: {
  displayName: string;
  nameAr: string | null;
  nameEn: string | null;
  nameHe: string | null;
}): string {
  return primaryCustomerDisplayName(c) || c.displayName || "—";
}

/** הזמנות ל-Customer Workspace — כל הלקוחות או לפי לקוח */
export async function listCustomerWorkspaceOrders(
  customerId: string | null | undefined,
  workCountry: WorkCountryCode,
): Promise<CustomerWorkspaceOrderRow[]> {
  if (!workCountry) throw new Error("יש לבחור מדינה תקינה לפני פעולה פיננסית");
  const cid = customerId?.trim() || null;
  const orders = await prisma.order.findMany({
    where: {
      deletedAt: null,
      countryCode: workCountry,
      ...(cid ? { customerId: cid } : { customerId: { not: null } }),
    },
    orderBy: [{ orderDate: "desc" }, { createdAt: "desc" }],
    take: CUSTOMER_WORKSPACE_ROW_LIMIT,
    select: {
      id: true,
      customerId: true,
      orderNumber: true,
      orderDate: true,
      amountUsd: true,
      commissionUsd: true,
      status: true,
      totalUsd: true,
      customer: { select: customerSelect },
    },
  });

  const orderIds = orders.map((o) => o.id);
  const paidByOrder = new Map<string, Prisma.Decimal>();
  if (orderIds.length > 0) {
    const paySums = await prisma.payment.groupBy({
      by: ["orderId"],
      where: {
        orderId: { in: orderIds },
        amountUsd: { not: null },
        countryCode: workCountry,
        ...activePaidPaymentWhere,
        NOT: { businessType: { in: ["ADJUSTMENT_FEE", "CUSTOMER_CREDIT"] } },
      },
      _sum: { amountUsd: true },
    });
    for (const s of paySums) {
      if (s.orderId) paidByOrder.set(s.orderId, s._sum.amountUsd ?? new Prisma.Decimal(0));
    }
  }

  const collectibleByOrder = await loadCollectibleRemainingUsdByOrderId(
    [...new Set(orders.map((o) => o.customerId).filter((id): id is string => !!id))],
    workCountry,
  );

  return orders
    .filter((o) => o.customerId && o.customer)
    .map((o) => {
      const c = o.customer!;
      const deal = o.amountUsd ?? new Prisma.Decimal(0);
      const com = o.commissionUsd ?? new Prisma.Decimal(0);
      const total = o.totalUsd ?? deal.add(com);
      const paid = paidByOrder.get(o.id) ?? new Prisma.Decimal(0);
      const afterPayments = computeOrderOpenDebtUsd(Number(total), Number(paid));
      const remainingUsd = isDebtWithdrawalOrderStatus(o.status)
        ? 0
        : (collectibleByOrder.get(o.id) ?? afterPayments);
      const remaining = new Prisma.Decimal(remainingUsd.toFixed(2));
      const meta = ORDER_STATUS_META[o.status];
      return {
        id: o.id,
        customerId: o.customerId!,
        customerCode: customerDisplayCode(c),
        customerName: customerDisplayName(c),
        orderNumber: o.orderNumber?.trim() || "—",
        dateYmd: o.orderDate ? formatLocalYmd(new Date(o.orderDate)) : "—",
        amountUsd: deal.toDecimalPlaces(2, 4).toFixed(2),
        commissionUsd: com.toDecimalPlaces(2, 4).toFixed(2),
        balanceUsd: remaining.toFixed(2),
        status: o.status,
        statusLabel: meta?.label ?? o.status,
      };
    });
}

/** תשלומים ל-Customer Workspace */
export async function listCustomerWorkspacePayments(
  customerId: string | null | undefined,
  workCountry: WorkCountryCode,
): Promise<CustomerWorkspacePaymentRow[]> {
  if (!workCountry) throw new Error("יש לבחור מדינה תקינה לפני פעולה פיננסית");
  const cid = customerId?.trim() || null;
  const payments = await prisma.payment.findMany({
    where: {
      countryCode: workCountry,
      ...(cid ? { customerId: cid } : { customerId: { not: null } }),
      OR: [
        activePaidPaymentWhere,
        {
          isPaid: true,
          status: PAYMENT_RECORD_STATUS_CANCELLED,
          paymentCode: { not: null },
        },
      ],
    },
    orderBy: [{ paymentDate: "desc" }, { createdAt: "desc" }],
    take: CUSTOMER_WORKSPACE_ROW_LIMIT,
    select: {
      id: true,
      customerId: true,
      paymentCode: true,
      paymentDate: true,
      amountUsd: true,
      amountIls: true,
      paymentMethod: true,
      notes: true,
      usdNote: true,
      ilsNote: true,
      status: true,
      customer: { select: { ...customerSelect, email: true } },
    },
  });

  return payments
    .filter((p) => p.customerId && p.customer)
    .map((p) => {
      const c = p.customer!;
      const hasUsd = p.amountUsd != null && p.amountUsd.gt(0);
      const hasIls = p.amountIls != null && p.amountIls.gt(0);
      const method = p.paymentMethod;
      return {
        id: p.id,
        customerId: p.customerId!,
        customerCode: customerDisplayCode(c),
        customerName: customerDisplayName(c),
        paymentCode: p.paymentCode?.trim() || "—",
        dateYmd: p.paymentDate ? formatLocalYmd(new Date(p.paymentDate)) : "—",
        amountUsd: hasUsd ? p.amountUsd!.toDecimalPlaces(2, 4).toFixed(2) : "0.00",
        amountIls: hasIls ? p.amountIls!.toDecimalPlaces(2, 4).toFixed(2) : "0.00",
        currencyLabel: hasUsd && hasIls ? "USD+ILS" : hasIls ? "ILS" : "USD",
        paymentMethod: method ?? null,
        methodLabel: method ? PAYMENT_METHOD_LABELS[method] ?? method : "—",
        note: (p.notes ?? p.usdNote ?? p.ilsNote ?? "").trim() || "—",
        isCancelled: p.status === PAYMENT_RECORD_STATUS_CANCELLED,
      };
    });
}
