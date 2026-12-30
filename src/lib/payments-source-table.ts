import { PaymentMethod, Prisma } from "@prisma/client";
import { primaryCustomerDisplayName } from "@/lib/customer-names";
import { prisma } from "@/lib/prisma";
import {
  activePaidPaymentWhere,
  PAYMENT_RECORD_STATUS_CANCELLED,
} from "@/lib/payment-record-status";
import {
  PAYMENT_METHOD_LABELS,
  paymentMethodTone,
  type PaymentCaptureAllocationRow,
  type PaymentMethodTone,
  type PaymentsSourcePreview,
} from "@/lib/payments-source-shared";
import { paymentWhereForCountryScope, requireExplicitCountryScope } from "@/lib/country-data-scope";
import { type WorkCountryCode } from "@/lib/work-country";
import { formatLocalYmd, getAhWeekRange, normalizeAhWeekCode, parseLocalDate } from "@/lib/work-week";
import { addDaysYmd } from "@/lib/weeks/ah-week";
import { cashflowWeekPaymentsWhere } from "@/lib/flow-control/simple-cash-flow-week";
import { cashControlExcludeInternalPaymentsWhere } from "@/lib/cash-control-internal-payments";
import {
  buildPaymentsListMethodBreakdown,
  paymentsListDisplayDateYmd,
  sumPaymentsListMethodBreakdowns,
  type PaymentsListMethodBreakdown,
} from "@/lib/payments-source-breakdown";
import {
  formatPaymentsCollectionAmount,
  paymentsCollectionSummaryFromBreakdown,
  type PaymentsCollectionSummary,
} from "@/lib/payments-collection-summary";

export {
  PAYMENT_METHOD_LABELS,
  paymentMethodTone,
  type PaymentCaptureAllocationRow,
  type PaymentMethodTone,
  type PaymentsSourcePreview,
} from "@/lib/payments-source-shared";

export type PaymentsSourceFilters = {
  search?: string;
  paymentCode?: string;
  customerCode?: string;
  customerName?: string;
  paymentMethod?: string;
  currency?: "ILS" | "USD" | string;
  collectionScope?: "ils" | "usd" | string;
  weekCode?: string;
  workCountry?: WorkCountryCode;
  fromYmd?: string;
  toYmd?: string;
  status?: "ACTIVE" | "CANCELLED" | "ALL" | string;
};

export type PaymentsSourceListQuery = {
  page?: number;
  limit?: number;
  sortKey?: string;
  sortDir?: "asc" | "desc";
  filters?: PaymentsSourceFilters;
};

export type PaymentsSourceRow = {
  id: string;
  paymentCode: string;
  customerId: string;
  customerName: string;
  customerCode: string;
  paymentDateYmd: string;
  /** תאריך ביצוע התשלום המקורי — נשמר בנפרד מתאריך התצוגה */
  originalPaymentDateYmd: string;
  weekCode: string;
  /** סה״כ דולר מפירוט התקבולים המקורי */
  totalUsd: string;
  totalUsdNum: number;
  usd: string;
  ils: string;
  usdNum: number;
  ilsNum: number;
  paymentMethod: string;
  methodLabel: string;
  methodTone: PaymentMethodTone;
  breakdown: PaymentsListMethodBreakdown;
  allocationCount: number;
  status: string;
  statusLabel: string;
};

export type PaymentsSourceListResult = {
  rows: PaymentsSourceRow[];
  page: number;
  limit: number;
  hasMore: boolean;
  totals: PaymentsListMethodBreakdown;
};

export type PaymentsSourceKpis = {
  totalPayments: number;
  totalUsd: string;
  totalIls: string;
  weekPayments: number;
  weekCode: string;
  cashIls: string;
  cashUsd: string;
  bankIls: string;
  bankUsd: string;
  creditIls: string;
  checkIls: string;
  collection: PaymentsCollectionSummary;
  cancelledCount: number;
};

export type PaymentsSourceStatusFilter = "ACTIVE" | "CANCELLED" | "ALL";

export function normalizePaymentsSourceStatusFilter(
  raw: string | null | undefined,
): PaymentsSourceStatusFilter {
  const value = (raw ?? "").trim().toUpperCase();
  if (value === "CANCELLED" || value === "ALL") return value;
  return "ACTIVE";
}

const PAYMENT_METHOD_FILTER_ALIASES: Record<string, string[]> = {
  CASH: ["CASH"],
  BANK_TRANSFER: ["BANK_TRANSFER", "TRANSFER", "BANK", "BANK_TRANSFER_DONE"],
  CREDIT: ["CREDIT", "CREDIT_CARD", "CARD"],
  CHECK: ["CHECK", "CHECKS", "CHEQUE"],
};

const paymentsCollectionReceiptWhere: Prisma.PaymentWhereInput = {
  AND: [
    activePaidPaymentWhere,
    cashControlExcludeInternalPaymentsWhere,
    { NOT: { businessType: "ADJUSTMENT_FEE" } },
  ],
};

function normalizeFilterCurrency(raw: string | null | undefined): "ILS" | "USD" | null {
  const cur = (raw ?? "").trim().toUpperCase();
  if (cur === "USD" || cur === "ILS") return cur;
  return null;
}

function methodFilterAliases(method: string): string[] {
  const key = method.trim().toUpperCase();
  return PAYMENT_METHOD_FILTER_ALIASES[key] ?? [method.trim()];
}

function enumPaymentMethods(methods: string[]): PaymentMethod[] {
  return methods.filter((method): method is PaymentMethod =>
    Object.values(PaymentMethod).includes(method as PaymentMethod),
  );
}

function fallbackMethodWhere(methods: string[] | null): Prisma.PaymentWhereInput | null {
  if (!methods?.length) return null;
  const enumMethods = enumPaymentMethods(methods);
  return {
    OR: [
      ...(enumMethods.length ? [{ paymentMethod: { in: enumMethods } }] : []),
      { usdPaymentMethod: { in: methods } },
      { ilsPaymentMethod: { in: methods } },
    ],
  };
}

function allocationMethodCurrencyWhere(
  methods: string[] | null,
  currency: "ILS" | "USD" | null,
): Prisma.PaymentWhereInput {
  const allocationSome: Prisma.PaymentMethodAllocationWhereInput = {};
  if (methods?.length) allocationSome.method = { in: methods };
  if (currency) allocationSome.currency = currency;

  const fallbackAnd: Prisma.PaymentWhereInput[] = [{ methodAllocations: { none: {} } }];
  const methodWhere = fallbackMethodWhere(methods);
  if (methodWhere) fallbackAnd.push(methodWhere);
  if (currency === "USD") {
    fallbackAnd.push({
      OR: [{ sourceCurrency: "USD" }, { amountUsd: { gt: 0 }, amountIls: { lte: 0 } }, { usdPaymentMethod: { not: null } }],
    });
  } else if (currency === "ILS") {
    fallbackAnd.push({
      OR: [{ sourceCurrency: "ILS" }, { amountIls: { gt: 0 } }, { ilsPaymentMethod: { not: null } }],
    });
  }

  return {
    OR: [{ methodAllocations: { some: allocationSome } }, { AND: fallbackAnd }],
  };
}

function parseYmdStart(ymd: string): Date {
  return new Date(`${ymd.trim()}T00:00:00`);
}

function parseYmdEnd(ymd: string): Date {
  return new Date(`${ymd.trim()}T23:59:59.999`);
}

function fmtMoney(n: unknown): string {
  if (n == null) return "—";
  const v = typeof n === "number" ? n : Number(n);
  if (!Number.isFinite(v) || v === 0) return "—";
  return v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function decNum(n: unknown): number {
  if (n == null) return 0;
  const v = typeof n === "number" ? n : Number(n);
  return Number.isFinite(v) ? v : 0;
}

export function buildPaymentsSourceWhere(filters: PaymentsSourceFilters = {}): Prisma.PaymentWhereInput {
  const and: Prisma.PaymentWhereInput[] = [
    paymentWhereForCountryScope(requireExplicitCountryScope(filters.workCountry)),
    /**
     * שורה ראשית לקליטה, או תקבול עצמאי בלי קוד.
     * שורות FIFO אחיות חולקות paymentNumber ולכן נשארות מחוץ לרשימה.
     */
    {
      OR: [
        { paymentCode: { not: null } },
        { AND: [{ paymentCode: null }, { paymentNumber: null }] },
      ],
    },
    { NOT: { businessType: { in: ["CUSTOMER_CREDIT", "CREDIT_APPLICATION", "BALANCE_RESET", "ADJUSTMENT_FEE"] } } },
  ];

  const status = normalizePaymentsSourceStatusFilter(filters.status);
  if (status === "CANCELLED") {
    and.push({ status: PAYMENT_RECORD_STATUS_CANCELLED });
  } else if (status !== "ALL") {
    and.push({ status: { not: PAYMENT_RECORD_STATUS_CANCELLED } });
  }

  const code = filters.paymentCode?.trim();
  if (code) and.push({ paymentCode: { contains: code, mode: "insensitive" } });

  const customerCode = filters.customerCode?.trim();
  if (customerCode) {
    and.push({
      customer: {
        OR: [
          { customerCode: { contains: customerCode, mode: "insensitive" } },
          { oldCustomerCode: { contains: customerCode, mode: "insensitive" } },
        ],
      },
    });
  }

  const customerName = filters.customerName?.trim();
  if (customerName) {
    and.push({
      OR: [
        {
          customer: {
            OR: [
              { displayName: { contains: customerName, mode: "insensitive" } },
              { nameAr: { contains: customerName, mode: "insensitive" } },
              { nameEn: { contains: customerName, mode: "insensitive" } },
              { nameHe: { contains: customerName, mode: "insensitive" } },
            ],
          },
        },
        { order: { customerNameSnapshot: { contains: customerName, mode: "insensitive" } } },
      ],
    });
  }

  const weekCode = normalizeAhWeekCode(filters.weekCode);
  if (weekCode) {
    const range = getAhWeekRange(weekCode);
    const spanStart = range ? parseLocalDate(range.from) : null;
    const spanEnd = range ? parseLocalDate(addDaysYmd(range.to, 1)) : null;
    and.push(cashflowWeekPaymentsWhere([weekCode], spanStart, spanEnd));
  }

  const method = filters.paymentMethod?.trim();
  const currency = normalizeFilterCurrency(filters.currency);
  const collectionScope = (filters.collectionScope ?? "").trim().toLowerCase();
  const methodAliases = method ? methodFilterAliases(method) : null;

  if (collectionScope === "ils") {
    and.push(
      allocationMethodCurrencyWhere(["CASH", "BANK_TRANSFER", "TRANSFER", "BANK", "BANK_TRANSFER_DONE", "CREDIT", "CREDIT_CARD", "CARD", "CHECK", "CHECKS", "CHEQUE"], "ILS"),
    );
  } else if (collectionScope === "usd") {
    and.push(allocationMethodCurrencyWhere(["CASH", "BANK_TRANSFER", "TRANSFER", "BANK", "BANK_TRANSFER_DONE"], "USD"));
  } else if (methodAliases || currency) {
    and.push(allocationMethodCurrencyWhere(methodAliases, currency));
  }

  if (filters.fromYmd?.trim()) {
    and.push({ paymentDate: { gte: parseYmdStart(filters.fromYmd) } });
  }
  if (filters.toYmd?.trim()) {
    and.push({ paymentDate: { lte: parseYmdEnd(filters.toYmd) } });
  }

  const search = filters.search?.trim();
  if (search && !code && !customerCode && !customerName) {
    and.push({
      OR: [
        { paymentCode: { contains: search, mode: "insensitive" } },
        { weekCode: { contains: search, mode: "insensitive" } },
        { notes: { contains: search, mode: "insensitive" } },
        {
          customer: {
            OR: [
              { displayName: { contains: search, mode: "insensitive" } },
              { customerCode: { contains: search, mode: "insensitive" } },
              { phone: { contains: search, mode: "insensitive" } },
            ],
          },
        },
        { order: { orderNumber: { contains: search, mode: "insensitive" } } },
      ],
    });
  }

  return and.length ? { AND: and } : {};
}

function orderByFromQuery(query: PaymentsSourceListQuery): Prisma.PaymentOrderByWithRelationInput {
  const sortKey = query.sortKey?.trim();
  const sortDir = query.sortDir === "asc" ? "asc" : "desc";
  switch (sortKey) {
    case "code":
      return { paymentCode: sortDir };
    case "customer":
      return { customer: { displayName: sortDir } };
    case "date":
      return { weekCode: sortDir };
    case "usd":
      return { amountUsd: sortDir };
    case "total":
      return { paymentDate: sortDir };
    case "ils":
      return { amountIls: sortDir };
    case "method":
      return { paymentMethod: sortDir };
    case "status":
      return { status: sortDir };
    default:
      return { createdAt: "desc" };
  }
}

const paymentListSelect = {
  id: true,
  paymentCode: true,
  paymentNumber: true,
  paymentDate: true,
  intakeDate: true,
  weekCode: true,
  amountUsd: true,
  amountIls: true,
  sourceCurrency: true,
  sourceAmount: true,
  paymentMethod: true,
  usdPaymentMethod: true,
  ilsPaymentMethod: true,
  status: true,
  methodAllocations: {
    select: { method: true, currency: true, sourceAmount: true, amountUsd: true },
  },
  customerId: true,
  customer: {
    select: {
      id: true,
      customerCode: true,
      displayName: true,
      nameAr: true,
      nameEn: true,
      nameHe: true,
    },
  },
  order: {
    select: { customerNameSnapshot: true },
  },
} as const;

type PaymentListRow = Prisma.PaymentGetPayload<{ select: typeof paymentListSelect }>;

function captureBatchKey(paymentNumber: number | null, customerId: string | null): string | null {
  if (paymentNumber == null || !customerId?.trim()) return null;
  return `${customerId.trim()}#${paymentNumber}`;
}

function paymentStatusLabel(status: string | null | undefined): string {
  if (status === PAYMENT_RECORD_STATUS_CANCELLED) return "מבוטל";
  return "פעיל";
}

async function loadCaptureBatchTotals(
  primaries: PaymentListRow[],
): Promise<Map<string, { totalUsd: number; allocationCount: number }>> {
  const keys = new Map<string, { paymentNumber: number; customerId: string }>();
  for (const p of primaries) {
    const k = captureBatchKey(p.paymentNumber, p.customerId);
    if (!k || p.paymentNumber == null || !p.customerId) continue;
    keys.set(k, { paymentNumber: p.paymentNumber, customerId: p.customerId });
  }
  if (keys.size === 0) return new Map();

  const batches = [...keys.values()];
  const rows = await prisma.payment.findMany({
    where: {
      AND: [
        activePaidPaymentWhere,
        {
          OR: batches.map((b) => ({
            paymentNumber: b.paymentNumber,
            customerId: b.customerId,
          })),
        },
      ],
    },
    select: {
      paymentNumber: true,
      customerId: true,
      amountUsd: true,
      orderId: true,
    },
  });

  const out = new Map<string, { totalUsd: number; allocationCount: number }>();
  for (const r of rows) {
    const k = captureBatchKey(r.paymentNumber, r.customerId);
    if (!k) continue;
    const prev = out.get(k) ?? { totalUsd: 0, allocationCount: 0 };
    prev.totalUsd += decNum(r.amountUsd);
    if (r.orderId) prev.allocationCount += 1;
    out.set(k, prev);
  }
  return out;
}

function mapPaymentRow(
  r: PaymentListRow,
  batchTotals: Map<string, { totalUsd: number; allocationCount: number }>,
): PaymentsSourceRow {
  const pm = r.paymentMethod ?? "";
  const customerName =
    r.customer != null
      ? primaryCustomerDisplayName({
          nameAr: r.customer.nameAr,
          nameEn: r.customer.nameEn,
          nameHe: r.customer.nameHe,
          displayName: r.customer.displayName,
        })
      : r.order?.customerNameSnapshot?.trim() || "—";

  const usdNum = decNum(r.amountUsd);
  const ilsNum = decNum(r.amountIls);
  const batchKey = captureBatchKey(r.paymentNumber, r.customerId);
  const batch = batchKey ? batchTotals.get(batchKey) : null;
  const breakdown = buildPaymentsListMethodBreakdown({
    allocations: r.methodAllocations.map((row) => ({
      method: row.method,
      currency: row.currency,
      sourceAmount: decNum(row.sourceAmount),
      amountUsd: decNum(row.amountUsd),
    })),
    paymentMethod: r.paymentMethod,
    usdPaymentMethod: r.usdPaymentMethod,
    ilsPaymentMethod: r.ilsPaymentMethod,
    sourceCurrency: r.sourceCurrency,
    sourceAmount: decNum(r.sourceAmount),
    amountUsd: usdNum,
    amountIls: ilsNum,
  });
  const totalUsdNum = breakdown.totalUsd > 0 ? breakdown.totalUsd : (batch?.totalUsd ?? usdNum);
  const status = r.status ?? "ACTIVE";
  const originalPaymentDateYmd = r.paymentDate ? formatLocalYmd(r.paymentDate) : "—";

  return {
    id: r.id,
    paymentCode: r.paymentCode?.trim() || "—",
    customerId: r.customerId ?? r.customer?.id ?? "",
    customerName,
    customerCode: r.customer?.customerCode?.trim() || "—",
    paymentDateYmd: paymentsListDisplayDateYmd(r.weekCode, originalPaymentDateYmd),
    originalPaymentDateYmd,
    weekCode: r.weekCode?.trim() || "",
    totalUsd: fmtMoney(totalUsdNum),
    totalUsdNum,
    usd: fmtMoney(usdNum),
    ils: fmtMoney(ilsNum),
    usdNum,
    ilsNum,
    paymentMethod: pm,
    methodLabel: pm ? PAYMENT_METHOD_LABELS[pm] ?? pm : "—",
    methodTone: paymentMethodTone(pm),
    breakdown,
    allocationCount: batch?.allocationCount ?? 0,
    status,
    statusLabel: paymentStatusLabel(status),
  };
}

function breakdownFromPaymentRow(r: PaymentListRow): PaymentsListMethodBreakdown {
  return buildPaymentsListMethodBreakdown({
    allocations: r.methodAllocations.map((row) => ({
      method: row.method,
      currency: row.currency,
      sourceAmount: decNum(row.sourceAmount),
      amountUsd: decNum(row.amountUsd),
    })),
    paymentMethod: r.paymentMethod,
    usdPaymentMethod: r.usdPaymentMethod,
    ilsPaymentMethod: r.ilsPaymentMethod,
    sourceCurrency: r.sourceCurrency,
    sourceAmount: decNum(r.sourceAmount),
    amountUsd: decNum(r.amountUsd),
    amountIls: decNum(r.amountIls),
  });
}

function collectionFilters(filters: PaymentsSourceFilters): PaymentsSourceFilters {
  return { ...filters, status: "ACTIVE" };
}

async function loadPaymentsSourceCollection(filters: PaymentsSourceFilters): Promise<{
  totals: PaymentsListMethodBreakdown;
  collection: PaymentsCollectionSummary;
  cancelledCount: number;
}> {
  const activeWhere = buildPaymentsSourceWhere(collectionFilters(filters));
  const cancelledWhere = buildPaymentsSourceWhere({ ...filters, status: "CANCELLED" });
  const [rows, cancelledCount] = await Promise.all([
    prisma.payment.findMany({
      where: { AND: [activeWhere, paymentsCollectionReceiptWhere] },
      select: paymentListSelect,
    }),
    prisma.payment.count({ where: cancelledWhere }),
  ]);
  const totals = sumPaymentsListMethodBreakdowns(rows.map(breakdownFromPaymentRow));
  return {
    totals,
    collection: paymentsCollectionSummaryFromBreakdown(totals, rows.length),
    cancelledCount,
  };
}

async function loadPaymentsSourceTotals(
  filters: PaymentsSourceFilters,
): Promise<PaymentsListMethodBreakdown> {
  return (await loadPaymentsSourceCollection(filters)).totals;
}

export async function listPaymentsSourceTable(
  query: PaymentsSourceListQuery = {},
): Promise<PaymentsSourceListResult> {
  const limit = Math.min(50, Math.max(1, Math.floor(query.limit || 25)));
  const page = Math.max(1, Math.floor(query.page || 1));
  const skip = (page - 1) * limit;
  const where = buildPaymentsSourceWhere(query.filters ?? {});

  const raw = await prisma.payment.findMany({
    where,
    orderBy: orderByFromQuery(query),
    skip,
    take: limit + 1,
    select: paymentListSelect,
  });

  const hasMore = raw.length > limit;
  const slice = hasMore ? raw.slice(0, limit) : raw;
  const batchTotals = await loadCaptureBatchTotals(slice);
  let rows = slice.map((r) => mapPaymentRow(r, batchTotals));

  if (query.sortKey === "total") {
    const dir = query.sortDir === "asc" ? 1 : -1;
    rows = [...rows].sort((a, b) => (a.totalUsdNum - b.totalUsdNum) * dir);
  }

  const totals = await loadPaymentsSourceTotals(query.filters ?? {});
  return { rows, page, limit, hasMore, totals };
}

export async function loadPaymentsSourceCollectionSummary(
  filters: PaymentsSourceFilters = {},
): Promise<PaymentsCollectionSummary> {
  return (await loadPaymentsSourceCollection(filters)).collection;
}

export async function listPaymentsSourceForExport(
  query: PaymentsSourceListQuery = {},
  maxRows = 5000,
): Promise<PaymentsSourceRow[]> {
  const where = buildPaymentsSourceWhere(query.filters ?? {});
  const raw = await prisma.payment.findMany({
    where,
    orderBy: orderByFromQuery(query),
    take: maxRows,
    select: paymentListSelect,
  });
  const batchTotals = await loadCaptureBatchTotals(raw);
  return raw.map((r) => mapPaymentRow(r, batchTotals));
}

/** פירוט הזמנות שסגרה קליטת תשלום — תתי שורות */
export async function getPaymentCaptureAllocations(
  paymentId: string,
): Promise<PaymentCaptureAllocationRow[]> {
  const id = paymentId.trim();
  if (!id) return [];

  const primary = await prisma.payment.findFirst({
    where: { id },
    select: { paymentNumber: true, customerId: true },
  });
  if (!primary?.paymentNumber || !primary.customerId) return [];

  const rows = await prisma.payment.findMany({
    where: {
      paymentNumber: primary.paymentNumber,
      customerId: primary.customerId,
      orderId: { not: null },
      isPaid: true,
    },
    select: {
      amountUsd: true,
      order: {
        select: { orderNumber: true, totalUsd: true },
      },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });

  return rows.map((r) => {
    const orderTotalUsd = decNum(r.order?.totalUsd);
    const paidUsd = decNum(r.amountUsd);
    const remainingUsd = Math.max(0, Math.round((orderTotalUsd - paidUsd) * 100) / 100);
    return {
      orderNumber: r.order?.orderNumber?.trim() || "—",
      orderTotalUsd,
      paidUsd,
      remainingUsd,
    };
  });
}

export async function getPaymentsSourceKpis(
  filters: PaymentsSourceFilters = {},
): Promise<PaymentsSourceKpis> {
  const { collection, cancelledCount } = await loadPaymentsSourceCollection(filters);
  const weekCode = normalizeAhWeekCode(filters.weekCode) ?? "";

  return {
    totalPayments: collection.captureCount,
    totalUsd: formatPaymentsCollectionAmount(collection.totalUsd, "USD").slice(1),
    totalIls: formatPaymentsCollectionAmount(collection.totalIls, "ILS").slice(1),
    weekPayments: collection.captureCount,
    weekCode,
    cashIls: formatPaymentsCollectionAmount(collection.cashIls, "ILS").slice(1),
    cashUsd: formatPaymentsCollectionAmount(collection.cashUsd, "USD").slice(1),
    bankIls: formatPaymentsCollectionAmount(collection.bankIls, "ILS").slice(1),
    bankUsd: formatPaymentsCollectionAmount(collection.bankUsd, "USD").slice(1),
    creditIls: formatPaymentsCollectionAmount(collection.creditIls, "ILS").slice(1),
    checkIls: formatPaymentsCollectionAmount(collection.checkIls, "ILS").slice(1),
    collection,
    cancelledCount,
  };
}

export async function getPaymentSourcePreview(
  customerId: string,
): Promise<PaymentsSourcePreview | null> {
  const id = customerId.trim();
  if (!id) return null;

  const [customer, lastPay, ordersCount] = await Promise.all([
    prisma.customer.findFirst({
      where: { id, deletedAt: null },
      select: {
        customerCode: true,
        displayName: true,
        nameAr: true,
        nameEn: true,
        nameHe: true,
        phone: true,
        phone2: true,
      },
    }),
    prisma.payment.findFirst({
      where: { customerId: id, isPaid: true },
      orderBy: { paymentDate: "desc" },
      select: { paymentCode: true, paymentDate: true, amountIls: true, amountUsd: true },
    }),
    prisma.order.count({ where: { customerId: id, deletedAt: null } }),
  ]);

  if (!customer) return null;

  const phone = [customer.phone, customer.phone2].filter(Boolean).join(" · ") || "—";
  let lastPaymentLabel = "—";
  if (lastPay) {
    const code = lastPay.paymentCode?.trim() || "—";
    const dt = lastPay.paymentDate ? formatLocalYmd(lastPay.paymentDate) : "";
    const ils = decNum(lastPay.amountIls);
    const usd = decNum(lastPay.amountUsd);
    const amt =
      ils > 0 ? `₪${fmtMoney(ils)}` : usd > 0 ? `$${fmtMoney(usd)}` : "—";
    lastPaymentLabel = dt ? `${code} · ${dt} · ${amt}` : `${code} · ${amt}`;
  }

  return {
    customerCode: customer.customerCode?.trim() || "—",
    customerName: primaryCustomerDisplayName({
      nameAr: customer.nameAr,
      nameEn: customer.nameEn,
      nameHe: customer.nameHe,
      displayName: customer.displayName,
    }),
    phone,
    lastPaymentLabel,
    ordersCount,
  };
}
