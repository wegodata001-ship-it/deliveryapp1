import { OrderEditRequestStatus, UserRole, type Prisma } from "@prisma/client";
import { isLegacyOrderStatusSlug, OS } from "@/lib/order-status-slugs";
import type { OrderListRow, OrdersStatusSummary } from "@/components/admin/OrdersListShell";
import type { OrdersCreatedByOption, OrdersPaymentLocationOption } from "@/components/admin/OrdersListToolbar";
import type { AppUser } from "@/lib/admin-auth";
import { isAdminUser, userHasAnyPermission } from "@/lib/admin-auth";
import { ORDERS_LIST_MAX_PAGE_SIZE, ORDERS_LIST_PAGE_SIZE } from "@/lib/orders-list-constants";
import { perfEnabled, withPerfTimer } from "@/lib/perf-log";
import { logDbEnvDiagnostics } from "@/lib/db-env-diagnostics";
import { prisma } from "@/lib/prisma";
import { formatLocalYmd, parseOrdersListDateFilterFromSearchParams } from "@/lib/work-week";
import { buildOrdersListWhereFromSearchParams } from "@/app/admin/orders/orders-list-where";
import { normalizeOrderSourceCountry, orderCountryLabel } from "@/lib/order-countries";
import { formatMoneyAmount } from "@/lib/money-format";
import {
  computeOrderLedgerView,
} from "@/lib/order-remaining-debt";
import { resolveOrderPaymentFormDisplay } from "@/lib/order-payment-form-display";
import { groupByActivePayments } from "@/lib/payment-record-status";
import { readMultiParam } from "@/lib/orders-list-filter-params";
import { resolveOrderIdsForPaymentStatusFilter } from "@/lib/orders-list-payment-status-where";
import { indexOrderCommissionBreakdowns } from "@/lib/order-commission-ssot";
import { parseOrdersKpiFilters } from "@/lib/orders-status-kpi-filter";
import {
  buildOrdersResultSummary,
  type OrdersResultSummary,
} from "@/lib/orders-list-result-summary";
import {
  invalidateCollectibleRemainingCache,
  loadCollectibleRemainingUsdByOrderId,
} from "@/lib/orders-list-collectible-remaining";
import { resolveCountryScope, tryExplicitCountryScope } from "@/lib/country-data-scope";
import { repairFullyPaidIncompleteOrders } from "@/lib/order-auto-completion";
import { orderDisplayUsdSigned, type OrderMoneyUsdFields } from "@/lib/debt-withdrawal-order";

function fmtUsd2(n: unknown): string | null {
  if (n == null) return null;
  const v = typeof n === "number" ? n : Number(n);
  if (!Number.isFinite(v)) return null;
  return formatMoneyAmount(v);
}

function fmtIls2(n: unknown): string | null {
  if (n == null) return null;
  const v = typeof n === "number" ? n : Number(n);
  if (!Number.isFinite(v)) return null;
  return formatMoneyAmount(v);
}

function fmtDateTime(d: Date | null): string | null {
  if (!d) return null;
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${dd}/${mm}/${yy} ${hh}:${min}`;
}

function readPageParam(sp: Record<string, string | string[] | undefined>): number {
  const raw = sp.page;
  const s = typeof raw === "string" ? raw.trim() : "";
  const n = Number.parseInt(s, 10);
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

export type OrdersCountryFilterOption = {
  value: string;
};

export type OrdersListPageData = {
  orders: OrderListRow[];
  statusSummary: OrdersStatusSummary;
  createdByOptions: OrdersCreatedByOption[];
  countryFilterOptions: OrdersCountryFilterOption[];
  paymentLocationOptions: OrdersPaymentLocationOption[];
  pagination: {
    page: number;
    pageSize: number;
    totalCount: number;
    totalPages: number;
  };
  resultSummary: OrdersResultSummary | null;
};

const orderListSelect = {
  id: true,
  orderNumber: true,
  customerId: true,
  customerCodeSnapshot: true,
  customerNameSnapshot: true,
  orderDate: true,
  weekCode: true,
  status: true,
  sourceCountry: true,
  paymentMethod: true,
  paymentPointId: true,
  locationId: true,
  amountUsd: true,
  commissionUsd: true,
  totalUsd: true,
  debtWithdrawalUsd: true,
  isCompleted: true,
  totalIlsWithVat: true,
  totalIls: true,
  editUnlockedForUserId: true,
  editUnlockedUntil: true,
  paymentPoint: { select: { pointName: true } },
  createdById: true,
  createdBy: { select: { fullName: true, username: true } },
  customer: { select: { phone: true, phone2: true } },
  paymentBreakdown: {
    select: { paymentMethod: true, amount: true, currency: true },
    orderBy: { createdAt: "asc" as const },
  },
} as const;

type OrderListDbRow = Prisma.OrderGetPayload<{ select: typeof orderListSelect }>;
type StatusGroupRow = { status: string; _count: { _all: number }; _sum: { totalUsd: unknown } };
type CompletedGroupRow = { isCompleted: boolean; _count: { _all: number }; _sum: { totalUsd: unknown } };
type IntakeLocationRow = { id: string; name: string };
type PaymentSumRow = { orderId: string | null; _sum: { amountUsd: unknown } };
type ResultSummaryLeanRow = OrderMoneyUsdFields & {
  id: string;
  customerId: string | null;
  isCompleted: boolean;
};
type DebtWithdrawalKpiRow = OrderMoneyUsdFields;
type EditRequestsPayload = {
  pendingRows: { orderId: string; requestedByUserId: string }[];
  recentRequests: { orderId: string; status: OrderEditRequestStatus; requestedByUserId: string }[];
};
type CacheEntry<T> = { expiresAt: number; value: T };

const ORDERS_LIST_CACHE_TTL_MS = 120_000;
const ORDERS_LIST_CACHE_MAX_ENTRIES = 120;

const ordersStore = new Map<string, CacheEntry<OrderListDbRow[]>>();
const ordersCountStore = new Map<string, CacheEntry<number>>();
const ordersStatsStore = new Map<string, CacheEntry<IntakeLocationRow[]>>();
const ordersCreatorsStore = new Map<string, CacheEntry<OrdersCreatedByOption[]>>();
const ordersCountryOptionsStore = new Map<string, CacheEntry<OrdersCountryFilterOption[]>>();
const ordersKpiStore = new Map<string, CacheEntry<StatusGroupRow[]>>();
const ordersCompletedKpiStore = new Map<string, CacheEntry<CompletedGroupRow[]>>();
const ordersPaymentSumsStore = new Map<string, CacheEntry<PaymentSumRow[]>>();
const ordersResultSummaryLeanStore = new Map<string, CacheEntry<ResultSummaryLeanRow[]>>();
const ordersEditRequestsStore = new Map<string, CacheEntry<EditRequestsPayload>>();
const ordersCommissionFeesStore = new Map<
  string,
  CacheEntry<Array<{ orderId: string | null; amountUsd: unknown; userChoice: string | null }>>
>();
const paidCompletionRepairAt = new Map<string, number>();
const PAID_COMPLETION_REPAIR_TTL_MS = 15_000;

export function invalidateOrdersListDataCache(): void {
  ordersStore.clear();
  ordersCountStore.clear();
  ordersStatsStore.clear();
  ordersCreatorsStore.clear();
  ordersCountryOptionsStore.clear();
  ordersKpiStore.clear();
  ordersCompletedKpiStore.clear();
  ordersPaymentSumsStore.clear();
  ordersResultSummaryLeanStore.clear();
  ordersEditRequestsStore.clear();
  ordersCommissionFeesStore.clear();
  paidCompletionRepairAt.clear();
  invalidateCollectibleRemainingCache();
}

function pruneCache<T>(store: Map<string, CacheEntry<T>>): void {
  if (store.size <= ORDERS_LIST_CACHE_MAX_ENTRIES) return;
  const first = store.keys().next().value;
  if (first) store.delete(first);
}

function getCache<T>(store: Map<string, CacheEntry<T>>, key: string): T | undefined {
  const entry = store.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt < Date.now()) {
    store.delete(key);
    return undefined;
  }
  return entry.value;
}

function setCache<T>(store: Map<string, CacheEntry<T>>, key: string, value: T): void {
  pruneCache(store);
  store.set(key, { expiresAt: Date.now() + ORDERS_LIST_CACHE_TTL_MS, value });
}

function stableParamValue(value: string | string[] | undefined): string | string[] | null {
  if (Array.isArray(value)) return [...value].sort();
  return typeof value === "string" ? value : null;
}

function stableSearchParamsKey(sp: Record<string, string | string[] | undefined>): string {
  return JSON.stringify(
    Object.keys(sp)
      .sort()
      .map((key) => [key, stableParamValue(sp[key])] as const)
      .filter(([, value]) => value != null && !(Array.isArray(value) && value.length === 0)),
  );
}

function buildOrdersStatsScopeParams(
  sp: Record<string, string | string[] | undefined>,
): Record<string, string | string[] | undefined> {
  const out: Record<string, string | string[] | undefined> = {};
  for (const key of ["ordersWeek", "ordersFrom", "ordersTo", "week", "from", "to", "country", "ordersCountry"]) {
    if (sp[key] != null) out[key] = sp[key];
  }
  return out;
}

function ordersScopeCacheKey(sp: Record<string, string | string[] | undefined>): string {
  const range = parseOrdersListDateFilterFromSearchParams(sp);
  return stableSearchParamsKey({
    ...buildOrdersStatsScopeParams(sp),
    __from: range.fromYmd,
    __to: range.toYmd,
  });
}

async function loadOrderCreatorFilterOptions(): Promise<OrdersCreatedByOption[]> {
  const users = await prisma.user.findMany({
    where: {
      isActive: true,
      OR: [
        { role: UserRole.ADMIN },
        { permissions: { some: { permission: { key: "create_orders" } } } },
      ],
    },
    select: { id: true, fullName: true, username: true },
    orderBy: { fullName: "asc" },
  });
  return users.map((u) => ({
    id: u.id,
    label: u.fullName?.trim() || u.username || u.id,
  }));
}

async function loadOrderCountryFilterOptions(
  where: Prisma.OrderWhereInput,
): Promise<OrdersCountryFilterOption[]> {
  const groups = await (prisma.order.groupBy as unknown as (args: {
    by: ["sourceCountry"];
    where: Prisma.OrderWhereInput;
  }) => Promise<{ sourceCountry: string | null }[]>)({
    by: ["sourceCountry"],
    where: { ...where, sourceCountry: { not: null } },
  });
  const set = new Set<string>();
  for (const g of groups) {
    if (!g.sourceCountry) continue;
    const norm = normalizeOrderSourceCountry(g.sourceCountry);
    set.add(norm ?? g.sourceCountry);
  }
  return [...set]
    .sort((a, b) => orderCountryLabel(a).localeCompare(orderCountryLabel(b), "he"))
    .map((value) => ({ value }));
}

export type FetchOrdersListPageDataOptions = {
  bypassCache?: boolean;
  refreshStats?: boolean;
};

/**
 * מקור נתונים יחיד ל־SSR של `/admin/orders` (ללא fetch כפול בצד לקוח).
 */
export async function fetchOrdersListPageData(
  sp: Record<string, string | string[] | undefined>,
  me: AppUser,
  options: FetchOrdersListPageDataOptions = {},
): Promise<OrdersListPageData> {
  logDbEnvDiagnostics("server /admin/orders fetchOrdersListPageData");
  const perfT0 = Date.now();
  let ordersQueryMs = 0;
  let ordersCountMs = 0;
  let statsMs = 0;
  let kpiMs = 0;
  let summaryMs = 0;
  let renderMs = 0;
  let serializationMs = 0;
  let cacheHit = 0;
  let cacheMiss = 0;
  const cacheState: Record<string, "hit" | "miss" | "bypass"> = {};

  const perfTimed = async <T>(
    setter: (ms: number) => void,
    work: () => Promise<T>,
  ): Promise<T> => {
    if (!perfEnabled()) return work();
    const t0 = Date.now();
    try {
      return await work();
    } finally {
      setter(Date.now() - t0);
    }
  };
  const cachedTimed = async <T>(
    label: string,
    store: Map<string, CacheEntry<T>>,
    key: string,
    setter: (ms: number) => void,
    work: () => Promise<T>,
    opts?: { bypass?: boolean },
  ): Promise<T> => {
    if (!opts?.bypass && !options.bypassCache) {
      const cached = getCache(store, key);
      if (cached !== undefined) {
        cacheHit += 1;
        cacheState[label] = "hit";
        return cached;
      }
    }
    cacheMiss += 1;
    cacheState[label] = options.bypassCache || opts?.bypass ? "bypass" : "miss";
    const value = await perfTimed(setter, work);
    setCache(store, key, value);
    return value;
  };

  const explicitCountry = tryExplicitCountryScope(
    typeof sp.country === "string" ? sp.country : Array.isArray(sp.country) ? sp.country[0] : null,
  );
  if (explicitCountry) {
    const repairKey = explicitCountry.workCountry;
    const lastRepairAt = paidCompletionRepairAt.get(repairKey) ?? 0;
    if (Date.now() - lastRepairAt >= PAID_COMPLETION_REPAIR_TTL_MS) {
      const repaired = await repairFullyPaidIncompleteOrders({
        workCountry: explicitCountry.workCountry,
        actorUserId: me.id,
      });
      paidCompletionRepairAt.set(repairKey, Date.now());
      if (repaired.repaired > 0) invalidateOrdersListDataCache();
    }
  }

  const where = buildOrdersListWhereFromSearchParams(sp);
  const paymentStatusValues = readMultiParam(sp, "paymentStatus");
  const paymentStatusIds = await resolveOrderIdsForPaymentStatusFilter(where, paymentStatusValues);
  const listWhere: Prisma.OrderWhereInput =
    paymentStatusIds == null
      ? where
      : paymentStatusIds.length === 0
        ? { AND: [where, { id: { in: [] } }] }
        : { AND: [where, { id: { in: paymentStatusIds } }] };
  const statsScopeParams = buildOrdersStatsScopeParams(sp);
  const statsWhere = buildOrdersListWhereFromSearchParams(statsScopeParams, { includeCancelled: true });
  const countryOptionsWhere = buildOrdersListWhereFromSearchParams(
    {
      ...statsScopeParams,
      ordersCountry: undefined,
    },
    { includeCancelled: true },
  );
  const fullCacheKey = `${stableSearchParamsKey(sp)}|kpiExactV2`;
  const scopeCacheKey = `${ordersScopeCacheKey(sp)}|kpiExactV2`;
  const page = readPageParam(sp);
  const pageSize = ORDERS_LIST_PAGE_SIZE;
  const ordersPageCacheKey = `${fullCacheKey}|page=${page}|pageSize=${pageSize}|user=${me.id}|payStatus=${paymentStatusValues.join(",")}`;
  const countCacheKey = `${fullCacheKey}|count|payStatus=${paymentStatusValues.join(",")}`;

  const requestedSkip = (page - 1) * pageSize;
  const [statusGroups, completedGroups, debtWithdrawalRows, intakeLocationRows, totalCount, createdByOptions, countryFilterOptions, summaryLean, requestedRows] =
    await withPerfTimer("orders.page.fetchOrders", () =>
      Promise.all([
        cachedTimed("ordersKpiStore", ordersKpiStore, scopeCacheKey, (ms) => (kpiMs += ms), async () =>
          (await (prisma.order.groupBy as unknown as (args: {
            by: ["status"];
            where: Prisma.OrderWhereInput;
            _count: { _all: true };
            _sum: { totalUsd: true };
          }) => Promise<StatusGroupRow[]>)({
            by: ["status"],
            where: statsWhere,
            _count: { _all: true },
            _sum: { totalUsd: true },
          })) as StatusGroupRow[],
          { bypass: options.refreshStats },
        ),
        cachedTimed(
          "ordersCompletedKpiStore",
          ordersCompletedKpiStore,
          `${scopeCacheKey}|completed`,
          (ms) => (kpiMs += ms),
          async () =>
            (await (prisma.order.groupBy as unknown as (args: {
              by: ["isCompleted"];
              where: Prisma.OrderWhereInput;
              _count: { _all: true };
              _sum: { totalUsd: true };
            }) => Promise<CompletedGroupRow[]>)({
              by: ["isCompleted"],
              where: statsWhere,
              _count: { _all: true },
              _sum: { totalUsd: true },
            })) as CompletedGroupRow[],
          { bypass: options.refreshStats },
        ),
        prisma.order.findMany({
          where: { AND: [statsWhere, { status: OS.DEBT_WITHDRAWAL }] },
          select: {
            status: true,
            amountUsd: true,
            commissionUsd: true,
            totalUsd: true,
            debtWithdrawalUsd: true,
          },
        }) as Promise<DebtWithdrawalKpiRow[]>,
        cachedTimed(
          "ordersStatsStore",
          ordersStatsStore,
          "intakeLocations:v1",
          (ms) => (statsMs += ms),
          () =>
            prisma.intakeLocation.findMany({
              select: { id: true, name: true },
              orderBy: { name: "asc" },
              take: 500,
            }),
          { bypass: options.refreshStats },
        ),
        cachedTimed(
          "ordersCountStore",
          ordersCountStore,
          countCacheKey,
          (ms) => (ordersCountMs += ms),
          () => prisma.order.count({ where: listWhere }),
        ),
        cachedTimed(
          "ordersCreatorsStore",
          ordersCreatorsStore,
          "orderCreators:v1",
          (ms) => (statsMs += ms),
          loadOrderCreatorFilterOptions,
          { bypass: options.refreshStats },
        ),
        cachedTimed(
          "ordersCountryOptionsStore",
          ordersCountryOptionsStore,
          `${scopeCacheKey}|countryOptions`,
          (ms) => (statsMs += ms),
          () => loadOrderCountryFilterOptions(countryOptionsWhere),
          { bypass: options.refreshStats },
        ),
        cachedTimed(
          "ordersResultSummaryLeanStore",
          ordersResultSummaryLeanStore,
          `${countCacheKey}|summaryLean|v3`,
          (ms) => (ordersQueryMs += ms),
          () =>
            prisma.order.findMany({
              where: listWhere,
              select: {
                id: true,
                customerId: true,
                status: true,
                isCompleted: true,
                amountUsd: true,
                commissionUsd: true,
                totalUsd: true,
                debtWithdrawalUsd: true,
              },
            }) as Promise<ResultSummaryLeanRow[]>,
        ),
        cachedTimed("ordersStore", ordersStore, ordersPageCacheKey, (ms) => (ordersQueryMs += ms), () =>
          prisma.order.findMany({
            where: listWhere,
            orderBy: [{ orderDate: "desc" }, { createdAt: "desc" }],
            skip: requestedSkip,
            take: Math.min(pageSize, ORDERS_LIST_MAX_PAGE_SIZE),
            select: orderListSelect,
          }),
        ),
      ]),
    );

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const safePage = Math.min(page, totalPages);
  const skip = (safePage - 1) * pageSize;
  const rows =
    safePage === page
      ? requestedRows
      : await cachedTimed(
          "ordersStore",
          ordersStore,
          `${fullCacheKey}|page=${safePage}|pageSize=${pageSize}|user=${me.id}|payStatus=${paymentStatusValues.join(",")}`,
          (ms) => (ordersQueryMs += ms),
          () =>
            prisma.order.findMany({
              where: listWhere,
              orderBy: [{ orderDate: "desc" }, { createdAt: "desc" }],
              skip,
              take: Math.min(pageSize, ORDERS_LIST_MAX_PAGE_SIZE),
              select: orderListSelect,
            }),
        );

  const intakeById = new Map(intakeLocationRows.map((l) => [l.id, l.name.trim()]));

  const pageOrderIds = rows.map((r) => r.id);

  let pendingEditOrderIds = new Set<string>();
  const pendingRequestedByUserId = new Map<string, string>();
  const latestEditRequestByOrder = new Map<
    string,
    { status: OrderEditRequestStatus; requestedByUserId: string }
  >();

  const editTake = Math.min(Math.max(pageOrderIds.length, 1) * 4, 400);
  const ids = rows.map((r) => r.id);
  const hasFilteredOrders = summaryLean.length > 0 || ids.length > 0;
  const [editRequests, paySums, collectibleRemainingByOrderId, commissionFees] = await Promise.all([
    pageOrderIds.length > 0
      ? cachedTimed(
          "ordersEditRequestsStore",
          ordersEditRequestsStore,
          `editRequests:${pageOrderIds.slice().sort().join(",")}:take=${editTake}`,
          (ms) => (statsMs += ms),
          async () => {
            const pendingRows = await prisma.orderEditRequest.findMany({
              where: { orderId: { in: pageOrderIds }, status: OrderEditRequestStatus.PENDING },
              select: { orderId: true, requestedByUserId: true },
            });
            const recentRequests = await prisma.orderEditRequest.findMany({
              where: { orderId: { in: pageOrderIds } },
              orderBy: { createdAt: "desc" },
              select: { orderId: true, status: true, requestedByUserId: true },
              take: editTake,
            });
            return { pendingRows, recentRequests };
          },
        )
      : Promise.resolve({ pendingRows: [], recentRequests: [] }),
    hasFilteredOrders
      ? cachedTimed(
          "ordersPaymentSumsStore",
          ordersPaymentSumsStore,
          `paySums:${countCacheKey}`,
          (ms) => (statsMs += ms),
          async () =>
            (await groupByActivePayments(
              "orderId",
              {
                order: listWhere,
                amountUsd: { not: null },
                NOT: { businessType: { in: ["ADJUSTMENT_FEE", "CUSTOMER_CREDIT"] } },
              },
              { amountUsd: true },
            )) as PaymentSumRow[],
        )
      : Promise.resolve([] as PaymentSumRow[]),
    loadCollectibleRemainingUsdByOrderId(
      [...rows.map((r) => r.customerId), ...summaryLean.map((r) => r.customerId)].filter(
        (id): id is string => !!id,
      ),
      resolveCountryScope(sp).workCountry,
    ),
    ids.length > 0
      ? cachedTimed(
          "ordersCommissionFeesStore",
          ordersCommissionFeesStore,
          `commissionFees:${ids.slice().sort().join(",")}`,
          (ms) => (statsMs += ms),
          () =>
            prisma.paymentAdjustmentFee.findMany({
              where: { orderId: { in: ids }, status: { not: "CANCELLED" } },
              select: { orderId: true, amountUsd: true, userChoice: true },
            }),
        )
      : Promise.resolve([]),
  ]);
  if (pageOrderIds.length > 0) {
    const { pendingRows, recentRequests } = editRequests;
    pendingEditOrderIds = new Set(pendingRows.map((p) => p.orderId));
    for (const p of pendingRows) {
      pendingRequestedByUserId.set(p.orderId, p.requestedByUserId);
    }
    for (const req of recentRequests) {
      if (!latestEditRequestByOrder.has(req.orderId)) {
        latestEditRequestByOrder.set(req.orderId, {
          status: req.status,
          requestedByUserId: req.requestedByUserId,
        });
      }
    }
  }

  const statusSummaryAcc = {
    open: { count: 0, totalUsd: 0 },
    inProgress: { count: 0, totalUsd: 0 },
    completed: { count: 0, totalUsd: 0 },
    cancelled: { count: 0, totalUsd: 0 },
    debtWithdrawal: { count: 0, totalUsd: 0 },
    operationalCompleted: { count: 0, totalUsd: 0 },
  };
  for (const g of completedGroups) {
    if (!g.isCompleted) continue;
    statusSummaryAcc.operationalCompleted.count += g._count?._all ?? 0;
    statusSummaryAcc.operationalCompleted.totalUsd += Number(g._sum?.totalUsd ?? 0);
  }
  for (const g of statusGroups) {
    const count = g._count?._all ?? 0;
    const totalUsd = Number(g._sum?.totalUsd ?? 0);
    switch (g.status) {
      case OS.OPEN:
        statusSummaryAcc.open.count += count;
        statusSummaryAcc.open.totalUsd += totalUsd;
        break;
      case OS.COMPLETED:
        statusSummaryAcc.completed.count += count;
        statusSummaryAcc.completed.totalUsd += totalUsd;
        break;
      case OS.CANCELLED:
        statusSummaryAcc.cancelled.count += count;
        statusSummaryAcc.cancelled.totalUsd += totalUsd;
        break;
      case OS.DEBT_WITHDRAWAL:
        statusSummaryAcc.debtWithdrawal.count += count;
        statusSummaryAcc.debtWithdrawal.totalUsd += totalUsd;
        break;
      case OS.WAITING_FOR_EXECUTION:
      case OS.WITHDRAWAL_FROM_SUPPLIER:
      case OS.SENT:
      case OS.WAITING_FOR_CHINA_EXECUTION:
        statusSummaryAcc.inProgress.count += count;
        statusSummaryAcc.inProgress.totalUsd += totalUsd;
        break;
      default:
        if (!isLegacyOrderStatusSlug(g.status)) {
          statusSummaryAcc.inProgress.count += count;
          statusSummaryAcc.inProgress.totalUsd += totalUsd;
        }
        break;
    }
  }
  statusSummaryAcc.completed.count = Math.max(
    0,
    statusSummaryAcc.completed.count - statusSummaryAcc.operationalCompleted.count,
  );
  statusSummaryAcc.completed.totalUsd = Math.max(
    0,
    statusSummaryAcc.completed.totalUsd - statusSummaryAcc.operationalCompleted.totalUsd,
  );
  const fmtUsdCompact = (n: number) =>
    n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  let allCount = 0;
  let allTotalUsd = 0;
  for (const g of statusGroups) {
    if (g.status === OS.CANCELLED) continue;
    allCount += g._count?._all ?? 0;
    if (g.status === OS.DEBT_WITHDRAWAL) continue;
    allTotalUsd += Number(g._sum?.totalUsd ?? 0);
  }
  for (const row of debtWithdrawalRows) {
    allTotalUsd += orderDisplayUsdSigned(row);
  }
  const statusSummary: OrdersStatusSummary = {
    all: {
      count: allCount.toLocaleString("he-IL"),
      totalUsd: fmtUsdCompact(allTotalUsd),
    },
    open: {
      count: statusSummaryAcc.open.count.toLocaleString("he-IL"),
      totalUsd: fmtUsdCompact(statusSummaryAcc.open.totalUsd),
    },
    inProgress: {
      count: statusSummaryAcc.inProgress.count.toLocaleString("he-IL"),
      totalUsd: fmtUsdCompact(statusSummaryAcc.inProgress.totalUsd),
    },
    completed: {
      count: statusSummaryAcc.completed.count.toLocaleString("he-IL"),
      totalUsd: fmtUsdCompact(statusSummaryAcc.completed.totalUsd),
    },
    cancelled: {
      count: statusSummaryAcc.cancelled.count.toLocaleString("he-IL"),
      totalUsd: fmtUsdCompact(statusSummaryAcc.cancelled.totalUsd),
    },
    debtWithdrawal: {
      count: statusSummaryAcc.debtWithdrawal.count.toLocaleString("he-IL"),
      totalUsd: fmtUsdCompact(statusSummaryAcc.debtWithdrawal.totalUsd),
    },
    operationalCompleted: {
      count: statusSummaryAcc.operationalCompleted.count.toLocaleString("he-IL"),
      totalUsd: fmtUsdCompact(statusSummaryAcc.operationalCompleted.totalUsd),
    },
  };

  const paidByOrder = new Map<string, number>();
  for (const p of paySums) {
    if (p.orderId) {
      paidByOrder.set(p.orderId, Number(p._sum.amountUsd ?? 0));
    }
  }

  const commissionByOrder = indexOrderCommissionBreakdowns(
    rows.map((r) => ({ id: r.id, commissionUsd: Number(r.commissionUsd ?? 0) })),
    commissionFees.map((f) => ({
      orderId: f.orderId,
      amountUsd: Number(f.amountUsd ?? 0),
      userChoice: f.userChoice,
    })),
  );

  const canEditOrders = userHasAnyPermission(me, ["edit_orders"]);

  const orders: OrderListRow[] = await perfTimed((ms) => (summaryMs += ms), async () =>
    rows.map((r) => {
      const isDebtWithdrawal = r.status === OS.DEBT_WITHDRAWAL;
      const rawPaid = paidByOrder.get(r.id) ?? 0;
      const paid = isDebtWithdrawal ? 0 : rawPaid;
      const ledger = computeOrderLedgerView({
        orderId: r.id,
        totalUsd: r.totalUsd,
        amountUsd: r.amountUsd,
        commissionUsd: r.commissionUsd,
        paidUsd: paid,
      });
      const balanceUsd = isDebtWithdrawal
        ? 0
        : (collectibleRemainingByOrderId.get(r.id) ?? ledger.remainingUsd);
      let editBadge: OrderListRow["editBadge"] = null;
      let pendingEditOwnedByMe = false;
      if (pendingEditOrderIds.has(r.id)) {
        editBadge = "pending";
        pendingEditOwnedByMe = pendingRequestedByUserId.get(r.id) === me.id;
      } else {
        const latest = latestEditRequestByOrder.get(r.id);
        if (latest?.status === OrderEditRequestStatus.REJECTED && latest.requestedByUserId === me.id) {
          editBadge = "rejected";
        } else if (latest?.status === OrderEditRequestStatus.APPROVED && latest.requestedByUserId === me.id) {
          editBadge = "unlock";
        }
      }

      const quickStatusLocked = canEditOrders && !isAdminUser(me);

      const paymentLocationId = r.paymentPointId ?? r.locationId ?? null;
      const paymentLocationName =
        r.paymentPoint?.pointName?.trim() ||
        (r.locationId ? intakeById.get(r.locationId) ?? null : null) ||
        null;

      const paymentForm = resolveOrderPaymentFormDisplay({
        orderPaymentMethod: r.paymentMethod,
        breakdownLines: r.paymentBreakdown.map((b) => ({
          paymentMethod: b.paymentMethod,
          amount: b.amount,
          currency: b.currency,
        })),
        paidUsd: ledger.paidUsd,
        hasPaymentActivity: ledger.paidUsd > 0.01,
      });

      return {
        id: r.id,
        orderNumber: r.orderNumber,
        customerId: r.customerId,
        customerCode: r.customerCodeSnapshot?.trim() || null,
        customerName: r.customerNameSnapshot?.trim() || null,
        customerPhone: r.customer?.phone ?? r.customer?.phone2 ?? null,
        orderDateYmd: r.orderDate ? formatLocalYmd(new Date(r.orderDate)) : null,
        orderDateTime: fmtDateTime(r.orderDate ? new Date(r.orderDate) : null),
        weekCode: r.weekCode,
        status: (r.status as unknown as string | null | undefined)?.trim() || OS.OPEN,
        isCompleted: Boolean(r.isCompleted),
        sourceCountry: r.sourceCountry,
        paymentType: r.paymentMethod,
        paymentFormTooltip:
          paymentForm.tooltipLines.length > 0 ? paymentForm.tooltipLines.join("\n") : null,
        paymentLocationId,
        paymentLocationName,
        createdById: r.createdById,
        createdByName: r.createdBy?.fullName || r.createdBy?.username || null,
        dealAmountUsd: fmtUsd2(r.amountUsd),
        commissionAmountUsd: fmtUsd2(
          commissionByOrder.get(r.id)?.currentCommissionUsd ?? r.commissionUsd,
        ),
        commissionBaseUsd: fmtUsd2(commissionByOrder.get(r.id)?.baseCommissionUsd ?? r.commissionUsd),
        commissionHasAdjustments: commissionByOrder.get(r.id)?.hasAdjustments === true,
        totalAmountUsd: fmtUsd2(r.totalUsd),
        balanceUsd: fmtUsd2(balanceUsd),
        editBadge,
        pendingEditOwnedByMe: editBadge === "pending" ? pendingEditOwnedByMe : undefined,
        quickStatusLocked,
      };
    }),
  );

  const resultSummary = buildOrdersResultSummary(
    summaryLean.map((r) => ({
      id: r.id,
      status: r.status,
      isCompleted: Boolean(r.isCompleted),
      amountUsd: r.amountUsd,
      commissionUsd: r.commissionUsd,
      totalUsd: r.totalUsd,
      debtWithdrawalUsd: r.debtWithdrawalUsd,
      paidUsd: paidByOrder.get(r.id) ?? 0,
      collectibleRemainingUsd: collectibleRemainingByOrderId.get(r.id) ?? null,
    })),
    parseOrdersKpiFilters(sp),
  );

  if (perfEnabled()) {
    const totalMs = Date.now() - perfT0;
    console.table({
      cacheHit,
      cacheMiss,
      ordersQueryMs,
      ordersCountMs,
      statsMs,
      kpiMs,
      summaryMs,
      renderMs,
      serializationMs,
      totalMs,
    });
    console.log("[orders-list-cache]", {
      cacheHit,
      cacheMiss,
      cacheState,
      scopeCacheKey,
    });
  }

  return {
    orders,
    statusSummary,
    createdByOptions,
    countryFilterOptions,
    paymentLocationOptions: intakeLocationRows.map((l) => ({ id: l.id, label: l.name })),
    pagination: {
      page: safePage,
      pageSize,
      totalCount,
      totalPages,
    },
    resultSummary,
  };
}
