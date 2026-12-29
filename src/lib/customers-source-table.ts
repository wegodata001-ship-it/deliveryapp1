import { Prisma } from "@prisma/client";
import { unstable_cache } from "next/cache";
import { prisma } from "@/lib/prisma";
import { primaryCustomerDisplayName } from "@/lib/customer-names";
import { customersPerfRun, customersPerfStart, customersPerfEnd } from "@/lib/customers-source-perf";
import { formatLocalYmd } from "@/lib/work-week";
import {
  ACTIVE_PAID_PAYMENT_SQL,
  CUSTOMER_CREDIT_PAYMENT_BUSINESS_SQL,
  CUSTOMER_DEBT_PAYMENT_BUSINESS_SQL,
} from "@/lib/payment-record-status-sql";

export type CustomersSourceFilters = {
  search?: string;
  code?: string;
  name?: string;
  phone?: string;
  city?: string;
  /** "" | "true" | "false" */
  isActive?: string;
  fromYmd?: string;
  toYmd?: string;
  /** "" | "owes" | "credit" | "zero" — openDebt / availableCredit / both ~0 */
  balanceSign?: string;
};

export type CustomersSourceListQuery = {
  page?: number;
  limit?: number;
  sortKey?: string;
  sortDir?: "asc" | "desc";
  filters?: CustomersSourceFilters;
  workCountry?: string;
};

export type CustomersSourceRow = {
  id: string;
  code: string;
  name: string;
  /** שם לקוח בערבית — מקור ל־PDF לשליח */
  nameAr: string;
  phone: string;
  email: string;
  /** מצב נטו informational (openDebt − credit). חיובי=חוב, שלילי=זכות */
  balanceUsd: string;
  city: string;
  type: string;
  created: string;
  isActive: boolean;
};

export type CustomersSourceListResult = {
  rows: CustomersSourceRow[];
  page: number;
  limit: number;
  hasMore: boolean;
};

export type CustomersSourceKpis = {
  total: number;
  active: number;
  withBalance: number;
  newThisMonth: number;
};

export type CustomersSourcePreview = {
  id: string;
  code: string;
  name: string;
  phone: string;
  city: string;
  joinedYmd: string;
  orderCount: number;
  balanceUsd: string;
};

function parseYmdStart(ymd: string): Date {
  return new Date(`${ymd.trim()}T00:00:00`);
}

function parseYmdEnd(ymd: string): Date {
  return new Date(`${ymd.trim()}T23:59:59.999`);
}

function monthStartUtc(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1);
}

/** בונה where ללא count — ממוקד אינדקסים */
export function buildCustomersSourceWhere(filters: CustomersSourceFilters = {}): Prisma.CustomerWhereInput {
  const search = filters.search?.trim() ?? "";
  customersPerfStart("customers.filters");
  try {
    const and: Prisma.CustomerWhereInput[] = [{ deletedAt: null }];

    const active = filters.isActive?.trim();
    if (active === "true") and.push({ isActive: true });
    else if (active === "false") and.push({ isActive: false });

    const code = filters.code?.trim();
    if (code) {
      and.push({
        OR: [
          { customerCode: { equals: code, mode: "insensitive" } },
          { oldCustomerCode: { equals: code, mode: "insensitive" } },
          { customerCode: { contains: code, mode: "insensitive" } },
        ],
      });
    }

    const name = filters.name?.trim();
    if (name) {
      and.push({
        OR: [
          { displayName: { contains: name, mode: "insensitive" } },
          { nameAr: { contains: name, mode: "insensitive" } },
          { nameEn: { contains: name, mode: "insensitive" } },
          { nameHe: { contains: name, mode: "insensitive" } },
        ],
      });
    }

    const phone = filters.phone?.trim().replace(/\D/g, "");
    if (phone && phone.length >= 2) {
      and.push({
        OR: [{ phone: { contains: phone } }, { phone2: { contains: phone } }],
      });
    }

    const city = filters.city?.trim();
    if (city) {
      and.push({ city: { contains: city, mode: "insensitive" } });
    }

    if (filters.fromYmd?.trim()) {
      and.push({ createdAt: { gte: parseYmdStart(filters.fromYmd) } });
    }
    if (filters.toYmd?.trim()) {
      and.push({ createdAt: { lte: parseYmdEnd(filters.toYmd) } });
    }

    const q = search.trim();
    if (q && !code && !name) {
      and.push({
        OR: [
          { customerCode: { contains: q, mode: "insensitive" } },
          { displayName: { contains: q, mode: "insensitive" } },
          { nameAr: { contains: q, mode: "insensitive" } },
          { nameEn: { contains: q, mode: "insensitive" } },
          { phone: { contains: q } },
          { city: { contains: q, mode: "insensitive" } },
        ],
      });
    }

    return and.length === 1 ? and[0]! : { AND: and };
  } finally {
    customersPerfEnd("customers.filters");
  }
}

function orderByFromQuery(query: CustomersSourceListQuery): Prisma.CustomerOrderByWithRelationInput {
  const sortKey = query.sortKey?.trim();
  const sortDir = query.sortDir === "asc" ? "asc" : "desc";
  switch (sortKey) {
    case "name":
      return { displayName: sortDir };
    case "code":
      return { customerCode: sortDir };
    case "phone":
      return { phone: sortDir };
    case "city":
      return { city: sortDir };
    case "type":
      return { customerType: sortDir };
    case "active":
      return { isActive: sortDir };
    case "created":
      return { createdAt: sortDir };
    default:
      return { createdAt: "desc" };
  }
}

function mapRow(r: {
  id: string;
  customerCode: string | null;
  displayName: string;
  nameAr: string | null;
  nameEn: string | null;
  nameHe: string | null;
  phone: string | null;
  email: string | null;
  city: string | null;
  customerType: string | null;
  createdAt: Date;
  isActive: boolean;
} & { balanceUsd?: Prisma.Decimal | number | string | null }): CustomersSourceRow {
  const balNum = r.balanceUsd != null ? Number(r.balanceUsd) : 0;
  const bal = Number.isFinite(balNum) ? balNum : 0;
  return {
    id: r.id,
    code: r.customerCode ?? "",
    name: primaryCustomerDisplayName({
      nameAr: r.nameAr,
      nameEn: r.nameEn,
      nameHe: r.nameHe,
      displayName: r.displayName,
    }),
    nameAr: (r.nameAr ?? "").trim(),
    phone: r.phone ?? "",
    email: r.email ?? "",
    balanceUsd: new Prisma.Decimal(bal).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2),
    city: r.city ?? "",
    type: r.customerType ?? "",
    created: formatLocalYmd(r.createdAt),
    isActive: r.isActive,
  };
}

const customerListSelect = {
  id: true,
  customerCode: true,
  displayName: true,
  nameAr: true,
  nameEn: true,
  nameHe: true,
  phone: true,
  email: true,
  city: true,
  customerType: true,
  createdAt: true,
  isActive: true,
} as const;

type CustomerBalanceAggRow = {
  customerId: string | null;
  ordersUsd: Prisma.Decimal;
  withdrawalsUsd: Prisma.Decimal;
  paymentsUsd: Prisma.Decimal;
  openDebtUsd: Prisma.Decimal;
  creditUsd: Prisma.Decimal;
};

async function fetchBalancesUsdForCustomers(
  customerIds: string[],
  workCountry: string,
): Promise<Map<string, Prisma.Decimal>> {
  if (customerIds.length === 0) return new Map();
  const { getCustomerAccountBalancesMany, customerAccountSignedUsd } = await import(
    "@/lib/customer-account-balances"
  );
  const { currentCustomerFinancialScopeForWorkCountry } = await import("@/lib/customer-financial-scope");
  const map = await getCustomerAccountBalancesMany(
    customerIds,
    currentCustomerFinancialScopeForWorkCountry(workCountry),
  );
  const out = new Map<string, Prisma.Decimal>();
  for (const [id, row] of map) {
    out.set(id, new Prisma.Decimal(customerAccountSignedUsd(row).toFixed(2)));
  }
  return out;
}

/** חוב פתוח בלבד — לא מערבבים זכות. */
function openDebtExprSql(): Prisma.Sql {
  return Prisma.sql`(COALESCE(o.orders_usd,0) - COALESCE(p.payments_usd,0) - COALESCE(w.withdrawals_usd,0))`;
}

function creditExprSql(): Prisma.Sql {
  return Prisma.sql`COALESCE(cr.credit_usd,0)`;
}

function balanceFilterSql(sign: string | null): Prisma.Sql {
  const s = (sign ?? "").trim();
  const openDebt = openDebtExprSql();
  const credit = creditExprSql();
  if (s === "owes") return Prisma.sql`${openDebt} > 0.0001`;
  if (s === "credit") return Prisma.sql`${credit} > 0.0001 AND ${openDebt} <= 0.0001`;
  if (s === "zero") return Prisma.sql`ABS(${openDebt}) <= 0.0001 AND ${credit} <= 0.0001`;
  return Prisma.sql`TRUE`;
}

/** רשימה עם offset/limit — ללא count מלא */
export async function listCustomersSourceTable(
  query: CustomersSourceListQuery = {},
): Promise<CustomersSourceListResult> {
  return customersPerfRun("customers.load", async () => {
    const limit = Math.min(50, Math.max(1, Math.floor(query.limit || 25)));
    const page = Math.max(1, Math.floor(query.page || 1));
    const skip = (page - 1) * limit;
    const where = buildCustomersSourceWhere(query.filters ?? {});
    const sortKey = query.sortKey?.trim() || "created";
    const sortDir = query.sortDir === "asc" ? "asc" : "desc";

    // If user sorts/filters by balance, use a single SQL query with aggregates + ordering.
    if (sortKey === "balance" || (query.filters?.balanceSign ?? "").trim()) {
      customersPerfStart("customers.query");
      const rowsSql = await prisma.$queryRaw<CustomerBalanceAggRow[]>(Prisma.sql`
        SELECT
          c.id AS "customerId",
          COALESCE(o.orders_usd, 0) AS "ordersUsd",
          COALESCE(w.withdrawals_usd, 0) AS "withdrawalsUsd",
          COALESCE(p.payments_usd, 0) AS "paymentsUsd",
          (COALESCE(o.orders_usd,0) - COALESCE(p.payments_usd,0) - COALESCE(w.withdrawals_usd,0)) AS "openDebtUsd",
          COALESCE(cr.credit_usd, 0) AS "creditUsd"
        FROM "Customer" c
        LEFT JOIN (
          SELECT "customerId", SUM(COALESCE("totalUsd",0)) AS orders_usd
          FROM "Order"
          WHERE "deletedAt" IS NULL AND "status" = 'COMPLETED'
          GROUP BY "customerId"
        ) o ON o."customerId" = c.id
        LEFT JOIN (
          SELECT "customerId", SUM(COALESCE("debtWithdrawalUsd",0)) AS withdrawals_usd
          FROM "Order"
          WHERE "deletedAt" IS NULL AND "status" = 'DEBT_WITHDRAWAL'
          GROUP BY "customerId"
        ) w ON w."customerId" = c.id
        LEFT JOIN (
          SELECT "customerId", SUM(COALESCE("amountUsd",0)) AS payments_usd
          FROM "Payment"
          WHERE ${ACTIVE_PAID_PAYMENT_SQL}
            AND ${CUSTOMER_DEBT_PAYMENT_BUSINESS_SQL}
            AND (
              "orderId" IS NULL
              OR "orderId" IN (
                SELECT id FROM "Order"
                WHERE "deletedAt" IS NULL AND "status" IN ('COMPLETED', 'DEBT_WITHDRAWAL')
              )
            )
          GROUP BY "customerId"
        ) p ON p."customerId" = c.id
        LEFT JOIN (
          SELECT "customerId", SUM(COALESCE("amountUsd",0)) AS credit_usd
          FROM "Payment"
          WHERE ${ACTIVE_PAID_PAYMENT_SQL}
            AND ${CUSTOMER_CREDIT_PAYMENT_BUSINESS_SQL}
            AND "orderId" IS NULL
          GROUP BY "customerId"
        ) cr ON cr."customerId" = c.id
        WHERE c."deletedAt" IS NULL
        AND c.id IN (SELECT id FROM "Customer" WHERE ${where})
        AND ${balanceFilterSql(query.filters?.balanceSign ?? null)}
        ORDER BY "openDebtUsd" ${Prisma.raw(sortDir)}
        OFFSET ${skip}
        LIMIT ${limit + 1}
      `);
      customersPerfEnd("customers.query");

      const hasMore = rowsSql.length > limit;
      const sliceAgg = hasMore ? rowsSql.slice(0, limit) : rowsSql;
      const ids = sliceAgg.map((r) => r.customerId!).filter(Boolean);
      const rawCustomers = await prisma.customer.findMany({
        where: { id: { in: ids } },
        select: customerListSelect,
      });
      const rawById = new Map(rawCustomers.map((c) => [c.id, c]));
      const ssotMap = await fetchBalancesUsdForCustomers(ids, query.workCountry ?? "");
      const rows = ids.map((id) => mapRow({ ...rawById.get(id)!, balanceUsd: ssotMap.get(id) ?? 0 }));
      return { rows, page, limit, hasMore };
    }

    customersPerfStart("customers.query");
    const raw = await prisma.customer.findMany({
      where,
      orderBy: orderByFromQuery(query),
      skip,
      take: limit + 1,
      select: customerListSelect,
    });
    customersPerfEnd("customers.query");

    customersPerfStart("customers.pagination");
    const hasMore = raw.length > limit;
    const slice = hasMore ? raw.slice(0, limit) : raw;
    customersPerfEnd("customers.pagination");

    const balancesMap = await fetchBalancesUsdForCustomers(slice.map((c) => c.id), query.workCountry ?? "");

    customersPerfStart("customers.response");
    const rows = slice.map((c) => mapRow({ ...c, balanceUsd: balancesMap.get(c.id) ?? 0 }));
    customersPerfEnd("customers.response");

    return { rows, page, limit, hasMore };
  });
}

/** ייצוא — עד 5000 שורות לפי אותם פילטרים */
export async function listCustomersSourceForExport(
  query: CustomersSourceListQuery = {},
  maxRows = 5000,
): Promise<CustomersSourceRow[]> {
  const where = buildCustomersSourceWhere(query.filters ?? {});
  const rows = await prisma.customer.findMany({
    where,
    orderBy: orderByFromQuery(query),
    take: maxRows,
    select: customerListSelect,
  });
  const balancesMap = await fetchBalancesUsdForCustomers(rows.map((c) => c.id), query.workCountry ?? "");
  return rows.map((c) => mapRow({ ...c, balanceUsd: balancesMap.get(c.id) ?? 0 }));
}

async function loadCustomersSourceKpisUncached(): Promise<CustomersSourceKpis> {
  return customersPerfRun("customers.kpis", async () => {
    const base = { deletedAt: null } satisfies Prisma.CustomerWhereInput;
    const monthStart = monthStartUtc();

    const [total, active, newThisMonth, withBalanceRows] = await Promise.all([
      prisma.customer.count({ where: base }),
      prisma.customer.count({ where: { ...base, isActive: true } }),
      prisma.customer.count({ where: { ...base, createdAt: { gte: monthStart } } }),
      prisma.$queryRaw<[{ count: bigint }]>`
        SELECT COUNT(*)::bigint AS count
        FROM "Customer" c
        LEFT JOIN (
          SELECT "customerId", SUM(COALESCE("totalUsd",0)) AS orders_usd
          FROM "Order"
          WHERE "deletedAt" IS NULL AND "status" = 'COMPLETED'
          GROUP BY "customerId"
        ) o ON o."customerId" = c.id
        LEFT JOIN (
          SELECT "customerId", SUM(COALESCE("debtWithdrawalUsd",0)) AS withdrawals_usd
          FROM "Order"
          WHERE "deletedAt" IS NULL AND "status" = 'DEBT_WITHDRAWAL'
          GROUP BY "customerId"
        ) w ON w."customerId" = c.id
        LEFT JOIN (
          SELECT "customerId", SUM(COALESCE("amountUsd",0)) AS payments_usd
          FROM "Payment"
          WHERE ${ACTIVE_PAID_PAYMENT_SQL}
            AND ${CUSTOMER_DEBT_PAYMENT_BUSINESS_SQL}
            AND (
              "orderId" IS NULL
              OR "orderId" IN (
                SELECT id FROM "Order"
                WHERE "deletedAt" IS NULL AND "status" IN ('COMPLETED', 'DEBT_WITHDRAWAL')
              )
            )
          GROUP BY "customerId"
        ) p ON p."customerId" = c.id
        WHERE c."deletedAt" IS NULL
          AND ${openDebtExprSql()} > 0.0001
      `,
    ]);

    return {
      total,
      active,
      newThisMonth,
      withBalance: Number(withBalanceRows[0]?.count ?? 0),
    };
  });
}

export const CUSTOMERS_SOURCE_KPIS_TAG = "customers-source-kpis";

export const getCustomersSourceKpisCached = unstable_cache(
  () => loadCustomersSourceKpisUncached(),
  ["customers-source-kpis-v2"],
  { revalidate: 120, tags: [CUSTOMERS_SOURCE_KPIS_TAG] },
);

export async function getCustomerSourcePreview(customerId: string): Promise<CustomersSourcePreview | null> {
  return customersPerfRun("customers.preview", async () => {
    const id = customerId.trim();
    if (!id) return null;

    const cust = await prisma.customer.findFirst({
      where: { id, deletedAt: null },
      select: {
        id: true,
        customerCode: true,
        displayName: true,
        nameAr: true,
        nameEn: true,
        nameHe: true,
        phone: true,
        city: true,
        createdAt: true,
        countryCode: true,
      },
    });
    if (!cust) return null;

    const { getCustomerAccountBalances, customerAccountSignedUsd } = await import(
      "@/lib/customer-account-balances"
    );
    const { currentCustomerFinancialScopeForWorkCountry } = await import("@/lib/customer-financial-scope");
    const [orderCount, accounts] = await Promise.all([
      prisma.order.count({ where: { customerId: id, deletedAt: null, countryCode: cust.countryCode } }),
      getCustomerAccountBalances(id, currentCustomerFinancialScopeForWorkCountry(cust.countryCode)),
    ]);
    const balance = customerAccountSignedUsd(accounts);

    return {
      id: cust.id,
      code: cust.customerCode ?? "—",
      name: primaryCustomerDisplayName({
        nameAr: cust.nameAr,
        nameEn: cust.nameEn,
        nameHe: cust.nameHe,
        displayName: cust.displayName,
      }),
      phone: cust.phone ?? "—",
      city: cust.city ?? "—",
      joinedYmd: formatLocalYmd(cust.createdAt),
      orderCount,
      balanceUsd: balance.toFixed(2),
    };
  });
}
