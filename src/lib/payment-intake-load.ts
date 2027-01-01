import "server-only";

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  applyDebtWithdrawalToIntakeOrders,
  debtStatus,
  orderLedgerBalanceUsd,
  type OrderBreakdownMethodRow,
  type PaymentIntakeOrderRow,
} from "@/lib/payment-intake";
import { reconcileOrderBreakdownWithLedger } from "@/lib/order-remaining-debt";
import { computeOrderMethodDeviation, isCompositePaymentMethod, paymentMethodBucketKey } from "@/lib/payment-breakdown-shared";
import { PAYMENT_METHOD_LABELS } from "@/lib/payments-source-shared";
import type { PaymentIntakeCustomerPaymentRow } from "@/lib/payment-intake-customer-kpi";
import { paymentIntakeAhWeekEndDate } from "@/lib/payment-intake-order-filter";
import { loadPaymentPlanSummariesByOrderId } from "@/lib/payment-plan-service";
import {
  normalizeWorkCountryCode,
  orderSourceCountryFromWorkCountry,
  type WorkCountryCode,
} from "@/lib/work-country";
import { formatLocalYmd } from "@/lib/work-week";
import { findActiveCustomerPayments, groupByActivePayments } from "@/lib/payment-record-status";
import { OS } from "@/lib/order-status-slugs";
import { orderCustomerCreditUsd } from "@/lib/debt-withdrawal-order";
import { computeOrderCommissionBreakdown } from "@/lib/order-commission-ssot";
import { isLegacyCommissionOrderMutationFee } from "@/lib/customer-commission-balance-shared";
import { recordWeekOnOrBeforeSelected } from "@/lib/ah-week-slice";
import { paymentIntakeWeekFinancialScope, toCustomerBalanceCalcScope } from "@/lib/customer-financial-scope";
import {
  convertIlsBreakdownNativeToUsd,
  ilsBreakdownNativeIncludesVat,
} from "@/lib/payment-intent-vat";

export type PaymentIntakeCustomerPayload = {
  id: string;
  displayName: string;
  nameEn: string | null;
  nameHe: string | null;
  nameAr: string | null;
  phone: string | null;
  customerCode: string | null;
  customerIndex: string | null;
  customerBalanceUsd: string;
};

type IntakeLoadParams = {
  customerId: string;
  weekCodeForOpenBalances?: string | null;
  paymentWorkCountryRaw?: string | null;
};

const INTAKE_ORDER_CORE_SELECT = {
  id: true,
  orderNumber: true,
  orderDate: true,
  weekCode: true,
  amountUsd: true,
  commissionUsd: true,
  totalUsd: true,
  exchangeRate: true,
  usdRateUsed: true,
  snapshotFinalDollarRate: true,
  totalIlsWithVat: true,
  totalIls: true,
  sourceCountry: true,
  status: true,
  paymentMethod: true,
  createdAt: true,
} satisfies Prisma.OrderSelect;

const INTAKE_BREAKDOWN_SELECT = {
  id: true,
  orderId: true,
  paymentMethod: true,
  amount: true,
  currency: true,
  paidAmount: true,
  remainingAmount: true,
} satisfies Prisma.OrderPaymentBreakdownSelect;

type IntakeOrderCore = Prisma.OrderGetPayload<{ select: typeof INTAKE_ORDER_CORE_SELECT }>;
type IntakeBreakdownRecord = Prisma.OrderPaymentBreakdownGetPayload<{
  select: typeof INTAKE_BREAKDOWN_SELECT;
}>;
type IntakeOrderRecord = IntakeOrderCore & {
  paymentBreakdown: Array<Omit<IntakeBreakdownRecord, "orderId">>;
};

function asDecimal(value: unknown): Prisma.Decimal | null {
  if (value == null || value === "") return null;
  if (value instanceof Prisma.Decimal) return value;
  return new Prisma.Decimal(String(value));
}

type RawIntakeOrderRow = {
  id: string;
  orderNumber: string | null;
  orderDate: Date | null;
  weekCode: string | null;
  amountUsd: unknown;
  commissionUsd: unknown;
  totalUsd: unknown;
  exchangeRate: unknown;
  usdRateUsed: unknown;
  snapshotFinalDollarRate: unknown;
  totalIlsWithVat: unknown;
  totalIls: unknown;
  sourceCountry: IntakeOrderCore["sourceCountry"];
  status: string;
  paymentMethod: string | null;
  createdAt: Date;
};

type RawIntakeBreakdownRow = {
  id: string;
  orderId: string;
  paymentMethod: string;
  amount: unknown;
  currency: string;
  paidAmount: unknown;
  remainingAmount: unknown;
};

async function loadIntakeOrdersWithBreakdown(params: {
  customerId: string;
  countryCode: WorkCountryCode;
  weekCode?: string | null;
}): Promise<IntakeOrderRecord[]> {
  const weekEnd = paymentIntakeAhWeekEndDate(params.weekCode);
  const weekSql = weekEnd
    ? Prisma.sql`AND (o."orderDate" IS NULL OR o."orderDate" <= ${weekEnd})`
    : Prisma.empty;
  const [orders, breakdowns] = await Promise.all([
    prisma.$queryRaw<RawIntakeOrderRow[]>`
      SELECT o.id, o."orderNumber", o."orderDate", o."weekCode", o."amountUsd", o."commissionUsd",
             o."totalUsd", o."exchangeRate", o.usd_rate_used AS "usdRateUsed",
             o."snapshotFinalDollarRate",
             o."totalIlsWithVat", o."totalIls", o."sourceCountry", o.status, o."paymentMethod",
             o."createdAt"
      FROM "Order" o
      WHERE o."customerId" = ${params.customerId}
        AND o."deletedAt" IS NULL
        AND o.status NOT IN ('DEBT_WITHDRAWAL', 'CANCELLED')
        AND o."countryCode" = ${params.countryCode}::"WorkCountryCode"
        ${weekSql}
      ORDER BY o."orderDate" ASC, o."createdAt" ASC
    `,
    prisma.$queryRaw<RawIntakeBreakdownRow[]>`
      SELECT b.id, b."orderId", b."paymentMethod", b.amount, b.currency,
             b."paidUsd" AS "paidAmount", b."remainingUsd" AS "remainingAmount"
      FROM "OrderPaymentBreakdown" b
      INNER JOIN "Order" o ON o.id = b."orderId"
      WHERE o."customerId" = ${params.customerId}
        AND o."deletedAt" IS NULL
        AND o.status NOT IN ('DEBT_WITHDRAWAL', 'CANCELLED')
        AND o."countryCode" = ${params.countryCode}::"WorkCountryCode"
        ${weekSql}
      ORDER BY b."createdAt" ASC
    `,
  ]);
  const byOrder = new Map<string, Array<Omit<IntakeBreakdownRecord, "orderId">>>();
  for (const row of breakdowns) {
    const mapped = {
      id: row.id,
      paymentMethod: row.paymentMethod,
      amount: asDecimal(row.amount) ?? new Prisma.Decimal(0),
      currency: row.currency,
      paidAmount: asDecimal(row.paidAmount) ?? new Prisma.Decimal(0),
      remainingAmount: asDecimal(row.remainingAmount),
    };
    const list = byOrder.get(row.orderId);
    if (list) list.push(mapped);
    else byOrder.set(row.orderId, [mapped]);
  }
  return orders.map((order) => ({
    id: order.id,
    orderNumber: order.orderNumber,
    orderDate: order.orderDate,
    weekCode: order.weekCode,
    amountUsd: asDecimal(order.amountUsd),
    commissionUsd: asDecimal(order.commissionUsd),
    totalUsd: asDecimal(order.totalUsd),
    exchangeRate: asDecimal(order.exchangeRate),
    usdRateUsed: asDecimal(order.usdRateUsed),
    snapshotFinalDollarRate: asDecimal(order.snapshotFinalDollarRate),
    totalIlsWithVat: asDecimal(order.totalIlsWithVat),
    totalIls: asDecimal(order.totalIls),
    sourceCountry: order.sourceCountry,
    status: order.status,
    paymentMethod: order.paymentMethod,
    createdAt: order.createdAt,
    paymentBreakdown: byOrder.get(order.id) ?? [],
  }));
}

export type IntakeMatchingBreakdownLine = {
  id: string;
  orderId: string;
  paymentMethod: string;
  amount: Prisma.Decimal;
  currency: string;
  paidAmount: Prisma.Decimal;
  remainingAmount: Prisma.Decimal | null;
};

/** Matching lines for save — one customer/country query, no per-order lookup. */
export async function loadIntakeMatchingBreakdownLines(params: {
  customerId: string;
  countryCode: WorkCountryCode;
  orderIds: string[];
}): Promise<IntakeMatchingBreakdownLine[]> {
  const wanted = new Set(params.orderIds.filter(Boolean));
  if (wanted.size === 0) return [];
  const rows = await prisma.$queryRaw<RawIntakeBreakdownRow[]>`
    SELECT b.id, b."orderId", b."paymentMethod", b.amount, b.currency,
           b."paidUsd" AS "paidAmount", b."remainingUsd" AS "remainingAmount"
    FROM "OrderPaymentBreakdown" b
    INNER JOIN "Order" o ON o.id = b."orderId"
    WHERE o."customerId" = ${params.customerId}
      AND o."deletedAt" IS NULL
      AND o.status NOT IN ('DEBT_WITHDRAWAL', 'CANCELLED')
      AND o."countryCode" = ${params.countryCode}::"WorkCountryCode"
    ORDER BY b."orderId" ASC, b."createdAt" ASC
  `;
  const out: IntakeMatchingBreakdownLine[] = [];
  for (const row of rows) {
    if (!wanted.has(row.orderId)) continue;
    out.push({
      id: row.id,
      orderId: row.orderId,
      paymentMethod: row.paymentMethod,
      amount: asDecimal(row.amount) ?? new Prisma.Decimal(0),
      currency: row.currency,
      paidAmount: asDecimal(row.paidAmount) ?? new Prisma.Decimal(0),
      remainingAmount: asDecimal(row.remainingAmount),
    });
  }
  return out;
}

async function loadIntakeCustomerRecord(customerId: string) {
  return prisma.customer.findFirst({
    where: { id: customerId, deletedAt: null, isActive: true },
    select: {
      id: true,
      displayName: true,
      nameEn: true,
      nameHe: true,
      nameAr: true,
      phone: true,
      customerCode: true,
      oldCustomerCode: true,
    },
  });
}

function customerPayloadFromRow(
  cust: NonNullable<Awaited<ReturnType<typeof loadIntakeCustomerRecord>>>,
  customerBalanceUsd: string,
): PaymentIntakeCustomerPayload {
  const index = cust.oldCustomerCode?.trim() || cust.customerCode?.trim() || null;
  return {
    id: cust.id,
    displayName: cust.displayName,
    nameEn: cust.nameEn,
    nameHe: cust.nameHe,
    nameAr: cust.nameAr,
    phone: cust.phone,
    customerCode: cust.customerCode,
    customerIndex: index,
    customerBalanceUsd,
  };
}

function mapOrderToIntakeRow(
  o: IntakeOrderRecord,
  paidByOrder: Map<string, Prisma.Decimal>,
  latestCodeByOrder: Map<string, string | null>,
  latestPaymentDateByOrder: Map<string, string | null>,
  actualByOrderMethod: Map<string, Map<string, number>>,
  /** Legacy fallback: paid-by-currency:bucket from PaymentMethodAllocation */
  allocByOrderBucketCur: Map<string, Map<string, number>>,
): PaymentIntakeOrderRow {
  const deal = o.amountUsd ?? new Prisma.Decimal(0);
  const com = o.commissionUsd ?? new Prisma.Decimal(0);
  const totalUsdVal = o.totalUsd ?? deal.add(com).toDecimalPlaces(4, 4);
  const paidSum = paidByOrder.get(o.id) ?? new Prisma.Decimal(0);
  const totalN = Number(totalUsdVal.toString());
  const paidN = Number(paidSum.toString());
  const remainingN = orderLedgerBalanceUsd({ totalAmountUsd: totalN, dbPaidUsd: paidN });
  const remDec = new Prisma.Decimal(remainingN).toDecimalPlaces(2, 4);
  const status = debtStatus(paidN, totalN);
  const rateDec = o.usdRateUsed ?? o.snapshotFinalDollarRate ?? o.exchangeRate ?? new Prisma.Decimal(0);
  const rateN = Number(rateDec.toString()) || 0;
  const ilsDec = o.totalIlsWithVat ?? o.totalIls ?? new Prisma.Decimal(0);
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const isComposite = isCompositePaymentMethod(o.paymentMethod);
  const actualMap = actualByOrderMethod.get(o.id) ?? new Map<string, number>();
  const actualMethods = [...actualMap.entries()]
    .filter(([, usd]) => usd > 0.0001)
    .map(([method, usd]) => ({ method, label: PAYMENT_METHOD_LABELS[method] ?? method, usd: round2(usd) }));
  let breakdown: OrderBreakdownMethodRow[] = [];
  let hasMethodDeviation = false;
  if (o.paymentBreakdown.length > 0) {
    /**
     * Matching Engine SSOT — סכומים במטבע המקורי של כל שורה.
     * אין המרת ILS→USD ליתרות אמצעים. אין FIFO בטעינה.
     */
    const plannedEntries: Array<{
      method: string;
      currency: "USD" | "ILS";
      planned: number;
      paid: number;
      remaining: number;
    }> = [];
    for (const b of o.paymentBreakdown) {
      const currency: "USD" | "ILS" = b.currency?.toUpperCase() === "ILS" ? "ILS" : "USD";
      const planned = round2(Math.max(0, Number(b.amount.toString())));
      const paidPersisted = Number(b.paidAmount?.toString?.() ?? b.paidAmount ?? 0);
      const remPersisted =
        b.remainingAmount != null
          ? Number(b.remainingAmount.toString?.() ?? b.remainingAmount)
          : null;
      let paid = round2(Number.isFinite(paidPersisted) ? Math.max(0, paidPersisted) : 0);
      let remaining =
        remPersisted != null && Number.isFinite(remPersisted)
          ? round2(Math.max(0, remPersisted))
          : round2(Math.max(0, planned - paid));
      plannedEntries.push({ method: b.paymentMethod, currency, planned, paid, remaining });
    }

    // Legacy seed: רק כשאין paidAmount — מייחסים לפי PaymentMethodAllocation לפי מטבע
    const persistedPaidSum = round2(plannedEntries.reduce((s, e) => s + e.paid, 0));
    if (persistedPaidSum <= 0.005 && paidN > 0.005) {
      const byBucketCur = allocByOrderBucketCur.get(o.id);
      if (byBucketCur && byBucketCur.size > 0) {
        for (const e of plannedEntries) {
          const bucket = paymentMethodBucketKey(e.method);
          const key = `${e.currency}:${bucket}`;
          const paid = round2(byBucketCur.get(key) ?? 0);
          e.paid = paid;
          e.remaining = round2(Math.max(0, e.planned - paid));
        }
      }
    }

    // SSOT: paid במסלול אמצעי = planned − remaining; לא paidAmount ב-DB כשאין Payment
    if (paidN <= 0.005) {
      for (const e of plannedEntries) {
        e.paid = 0;
        e.remaining = e.planned;
      }
    }

    const ilsNativeIncludesVat = ilsBreakdownNativeIncludesVat({
      rows: plannedEntries.map((e) => ({ method: e.method, currency: e.currency, native: e.planned })),
      rate: rateN,
      orderUsd: totalN,
    });
    breakdown = plannedEntries.map((e) => {
      const ilsToUsd = (native: number) =>
        convertIlsBreakdownNativeToUsd({
          native,
          rate: rateN,
          method: e.method,
          nativeIncludesVat: ilsNativeIncludesVat,
        });
      const asUsd = e.currency === "ILS" && rateN > 0 ? round2(ilsToUsd(e.planned)) : e.planned;
      const paidAsUsd = e.currency === "ILS" && rateN > 0 ? round2(ilsToUsd(e.paid)) : e.paid;
      const remAsUsd = e.currency === "ILS" && rateN > 0 ? round2(ilsToUsd(e.remaining)) : e.remaining;
      return {
        method: e.method,
        label: PAYMENT_METHOD_LABELS[e.method] ?? e.method,
        currency: e.currency,
        planned: e.planned,
        paid: e.paid,
        remaining: e.remaining,
        // תאימות לשערים/גשרים ישנים שעדיין מצפים ל-USD
        plannedUsd: asUsd,
        paidUsd: paidAsUsd,
        remainingUsd: remAsUsd,
      };
    });
    hasMethodDeviation = computeOrderMethodDeviation(
      plannedEntries.map((e) => ({
        method: e.method,
        usd:
          e.currency === "ILS" && rateN > 0
            ? convertIlsBreakdownNativeToUsd({
                native: e.planned,
                rate: rateN,
                method: e.method,
                nativeIncludesVat: ilsNativeIncludesVat,
              })
            : e.planned,
      })),
      actualMethods.map((a) => ({ method: a.method, usd: a.usd })),
    ).hasDeviation;
    breakdown = reconcileOrderBreakdownWithLedger(breakdown, remainingN);
  }
  return {
    id: o.id,
    orderNumber: o.orderNumber,
    paymentCode: latestCodeByOrder.get(o.id) ?? null,
    dateYmd: o.orderDate ? formatLocalYmd(new Date(o.orderDate)) : "—",
    week: o.weekCode?.trim() || null,
    rate: rateN > 0 ? rateN.toFixed(4) : "—",
    amountUsd: deal.toFixed(2),
    commissionUsd: com.toFixed(2),
    totalIls: ilsDec.toFixed(2),
    totalAmountUsd: totalUsdVal.toFixed(2),
    dbPaidUsd: paidSum.toFixed(2),
    dbRemainingUsd: remDec.toFixed(2),
    status,
    orderStatus: o.status,
    lastPaymentDateYmd: latestPaymentDateByOrder.get(o.id) ?? null,
    sourceCountry: o.sourceCountry != null ? String(o.sourceCountry) : null,
    isComposite,
    breakdown,
    actualMethods,
    hasMethodDeviation,
  };
}

type IntakePaymentAttachScope = {
  customerId: string;
  countryCode: WorkCountryCode;
};

async function attachPaymentsAndMapRows(
  orders: IntakeOrderRecord[],
  scope?: IntakePaymentAttachScope,
): Promise<PaymentIntakeOrderRow[]> {
  const orderIds = orders.map((o) => o.id);
  const orderIdSet = new Set(orderIds);
  const paidByOrder = new Map<string, Prisma.Decimal>();
  const latestCodeByOrder = new Map<string, string | null>();
  const latestPaymentDateByOrder = new Map<string, string | null>();
  const actualByOrderMethod = new Map<string, Map<string, number>>();

  if (orderIds.length > 0) {
    const paymentWhere = scope
      ? {
          customerId: scope.customerId,
          countryCode: scope.countryCode,
          orderId: { not: null },
        }
      : { orderId: { in: orderIds } };
    const [sums, payRows, planByOrder] = await Promise.all([
      groupByActivePayments(
        "orderId",
        {
          ...paymentWhere,
          amountUsd: { not: null },
          NOT: { businessType: { in: ["ADJUSTMENT_FEE", "CUSTOMER_CREDIT"] } },
        },
        { amountUsd: true },
      ),
      prisma.payment.findMany({
        where: paymentWhere,
        orderBy: [{ paymentDate: "desc" }, { createdAt: "desc" }],
        select: {
          id: true,
          orderId: true,
          paymentCode: true,
          paymentDate: true,
          createdAt: true,
          status: true,
          amountUsd: true,
          paymentMethod: true,
          usdPaymentMethod: true,
          ilsPaymentMethod: true,
        },
      }),
      scope
        ? loadPaymentPlanSummariesByCustomerId(scope.customerId, orderIdSet)
        : loadPaymentPlanSummariesByOrderId(orderIds),
    ]);

    for (const s of sums) {
      if (s.orderId && orderIdSet.has(s.orderId)) {
        paidByOrder.set(s.orderId, s._sum?.amountUsd ?? new Prisma.Decimal(0));
      }
    }

    const paymentIdToOrderId = new Map<string, string>();
    const activePaymentIds: string[] = [];
    for (const p of payRows) {
      if (!p.orderId || !orderIdSet.has(p.orderId)) continue;
      paymentIdToOrderId.set(p.id, p.orderId);
      if (!latestCodeByOrder.has(p.orderId)) {
        latestCodeByOrder.set(p.orderId, p.paymentCode?.trim() || null);
        const dt = p.paymentDate ?? p.createdAt;
        latestPaymentDateByOrder.set(p.orderId, dt ? formatLocalYmd(new Date(dt)) : null);
      }
      if (String(p.status) !== "ACTIVE") continue;
      activePaymentIds.push(p.id);
      const amt = p.amountUsd ? Number(p.amountUsd.toString()) : 0;
      if (!Number.isFinite(amt) || amt <= 0) continue;
      const method = (p.paymentMethod || p.usdPaymentMethod || p.ilsPaymentMethod || "").trim();
      if (!method) continue;
      let byMethod = actualByOrderMethod.get(p.orderId);
      if (!byMethod) {
        byMethod = new Map<string, number>();
        actualByOrderMethod.set(p.orderId, byMethod);
      }
      byMethod.set(method, (byMethod.get(method) ?? 0) + amt);
    }

    const allocByOrderBucketCur = new Map<string, Map<string, number>>();
    if (activePaymentIds.length > 0) {
      const allocRows = await prisma.paymentMethodAllocation.findMany({
        where: { paymentId: { in: activePaymentIds } },
        select: { paymentId: true, method: true, currency: true, sourceAmount: true, amountUsd: true },
      });
      for (const a of allocRows) {
        const orderId = paymentIdToOrderId.get(a.paymentId);
        if (!orderId) continue;
        const cur = a.currency?.toUpperCase() === "ILS" ? "ILS" : "USD";
        const bucket = paymentMethodBucketKey(a.method);
        const amt =
          cur === "ILS"
            ? Number(a.sourceAmount.toString())
            : Number(a.amountUsd.toString());
        if (!Number.isFinite(amt) || amt <= 0) continue;
        let byBucket = allocByOrderBucketCur.get(orderId);
        if (!byBucket) {
          byBucket = new Map<string, number>();
          allocByOrderBucketCur.set(orderId, byBucket);
        }
        const key = `${cur}:${bucket}`;
        byBucket.set(key, Math.round(((byBucket.get(key) ?? 0) + amt) * 100) / 100);
      }
    }

    const rows = orders.map((o) => ({
      ...mapOrderToIntakeRow(
        o,
        paidByOrder,
        latestCodeByOrder,
        latestPaymentDateByOrder,
        actualByOrderMethod,
        allocByOrderBucketCur,
      ),
      paymentPlan: planByOrder.get(o.id) ?? null,
    }));

    return enrichIntakeOrdersWithCommissionSsot(rows, scope);
  }

  return [];
}

async function loadPaymentPlanSummariesByCustomerId(
  customerId: string,
  orderIdSet: Set<string>,
) {
  const { prisma: db } = await import("@/lib/prisma");
  if (typeof db.paymentPlan?.findMany !== "function") {
    return loadPaymentPlanSummariesByOrderId([...orderIdSet]);
  }
  try {
    const rows = await db.paymentPlan.findMany({
      where: { customerId },
      select: {
        id: true,
        orderId: true,
        status: true,
        sourceWeekCode: true,
        createdInWeekCode: true,
        updatedAt: true,
        closureType: true,
      },
    });
    const { toPaymentPlanIntakeSummary } = await import("@/lib/payment-plan-service");
    const out = new Map<string, ReturnType<typeof toPaymentPlanIntakeSummary>>();
    for (const r of rows) {
      if (!orderIdSet.has(r.orderId)) continue;
      out.set(r.orderId, toPaymentPlanIntakeSummary(r));
    }
    return out;
  } catch {
    return loadPaymentPlanSummariesByOrderId([...orderIdSet]);
  }
}

/** מחיל currentFee = base + Σ fees על שורות קליטה */
async function enrichIntakeOrdersWithCommissionSsot(
  rows: PaymentIntakeOrderRow[],
  scope?: IntakePaymentAttachScope,
): Promise<PaymentIntakeOrderRow[]> {
  if (rows.length === 0) return rows;
  const orderIds = rows.map((r) => r.id);
  const orderIdSet = new Set(orderIds);
  const fees = await prisma.paymentAdjustmentFee.findMany({
    where: scope
      ? { customerId: scope.customerId, status: { not: "CANCELLED" } }
      : {
          orderId: { in: orderIds },
          status: { not: "CANCELLED" },
        },
    select: { orderId: true, amountUsd: true, userChoice: true },
  });
  const feesByOrder = new Map<string, Array<{ amountUsd: number; userChoice: string | null }>>();
  for (const fee of fees) {
    if (!fee.orderId || !orderIdSet.has(fee.orderId)) continue;
    if (isLegacyCommissionOrderMutationFee(fee.userChoice)) continue;
    const list = feesByOrder.get(fee.orderId) ?? [];
    list.push({ amountUsd: Number(fee.amountUsd ?? 0), userChoice: fee.userChoice });
    feesByOrder.set(fee.orderId, list);
  }

  return rows.map((row) => {
    const base = Number(row.commissionUsd) || 0;
    const breakdown = computeOrderCommissionBreakdown({
      orderId: row.id,
      baseCommissionUsd: base,
      fees: feesByOrder.get(row.id) ?? [],
    });
    return {
      ...row,
      commissionBaseUsd: breakdown.baseCommissionUsd.toFixed(2),
      commissionAdjustmentsUsd: breakdown.adjustmentsUsd.toFixed(2),
      commissionHasAdjustments: breakdown.hasAdjustments,
      commissionUsd: breakdown.currentCommissionUsd.toFixed(2),
    };
  });
}

/** הזמנות לקוח בלבד — לטעינה ברקע */
export async function loadPaymentIntakeOrdersForCustomer(
  params: IntakeLoadParams,
): Promise<{ ok: true; orders: PaymentIntakeOrderRow[] } | { ok: false; error: string }> {
  const cid = params.customerId.trim();
  if (!cid) return { ok: false, error: "חסר לקוח" };

  const intakeWeekCode = params.weekCodeForOpenBalances?.trim() || null;
  /** שבוע מקור ההזמנות — סינון orderDate עד סוף שבוע AH (לא שבוע הקליטה) */
  const paymentWorkCountry = normalizeWorkCountryCode(params.paymentWorkCountryRaw);
  if (!paymentWorkCountry) return { ok: false, error: "יש לבחור מדינה תקינה לפני פעולה פיננסית" };

  const [cust, weekOrders, withdrawalUsd, availableCreditUsd] = await Promise.all([
    loadIntakeCustomerRecord(cid),
    loadIntakeOrdersWithBreakdown({
      customerId: cid,
      countryCode: paymentWorkCountry,
      weekCode: intakeWeekCode,
    }),
    loadCustomerDebtWithdrawalUsd(cid, paymentWorkCountry, intakeWeekCode),
    loadCustomerCreditUsd(cid, paymentWorkCountry, intakeWeekCode),
  ]);
  if (!cust) return { ok: false, error: "לקוח לא נמצא" };

  const rows = await attachPaymentsAndMapRows(weekOrders, {
    customerId: cid,
    countryCode: paymentWorkCountry,
  });
  const collectibleRows = applyDebtWithdrawalToIntakeOrders(
    rows,
    withdrawalUsd,
    availableCreditUsd,
  );

  void (async () => {
    try {
      const { financeIntakeParityEnabled, runPaymentIntakeParity } = await import(
        "@/lib/finance-data/parity/payment-intake-parity"
      );
      if (!financeIntakeParityEnabled()) return;
      const { toLegacyParityOrders } = await import("@/lib/payment-intake-parity-adapter");
      await runPaymentIntakeParity({
        customerId: cid,
        legacyOrders: toLegacyParityOrders(collectibleRows),
      });
    } catch (err) {
      console.error("[finance-intake-parity] failed", err);
    }
  })();

  return { ok: true, orders: collectibleRows };
}

/** Save-time order load: breakdown + remaining, without payment-history mapping. */
export async function loadPaymentIntakeOrdersForSave(
  params: IntakeLoadParams,
): Promise<
  | { ok: true; orders: PaymentIntakeOrderRow[]; matchingLines: IntakeMatchingBreakdownLine[] }
  | { ok: false; error: string }
> {
  const cid = params.customerId.trim();
  if (!cid) return { ok: false, error: "חסר לקוח" };
  const intakeWeekCode = params.weekCodeForOpenBalances?.trim() || null;
  const paymentWorkCountry = normalizeWorkCountryCode(params.paymentWorkCountryRaw);
  if (!paymentWorkCountry) return { ok: false, error: "יש לבחור מדינה תקינה לפני פעולה פיננסית" };

  const [cust, weekOrders, withdrawalUsd, availableCreditUsd, paymentSums] = await Promise.all([
    loadIntakeCustomerRecord(cid),
    loadIntakeOrdersWithBreakdown({
      customerId: cid,
      countryCode: paymentWorkCountry,
      weekCode: intakeWeekCode,
    }),
    loadCustomerDebtWithdrawalUsd(cid, paymentWorkCountry, intakeWeekCode),
    loadCustomerCreditUsd(cid, paymentWorkCountry, intakeWeekCode),
    groupByActivePayments(
      "orderId",
      {
        customerId: cid,
        countryCode: paymentWorkCountry,
        orderId: { not: null },
        amountUsd: { not: null },
        NOT: { businessType: { in: ["ADJUSTMENT_FEE", "CUSTOMER_CREDIT"] } },
      },
      { amountUsd: true },
    ),
  ]);
  if (!cust) return { ok: false, error: "לקוח לא נמצא" };

  const paidByOrder = new Map<string, Prisma.Decimal>();
  if (weekOrders.length > 0) {
    const orderIdSet = new Set(weekOrders.map((order) => order.id));
    for (const row of paymentSums) {
      if (row.orderId && orderIdSet.has(row.orderId)) {
        paidByOrder.set(row.orderId, row._sum?.amountUsd ?? new Prisma.Decimal(0));
      }
    }
  }

  const emptyLatest = new Map<string, string | null>();
  const emptyActual = new Map<string, Map<string, number>>();
  const rows = weekOrders.map((order) =>
    mapOrderToIntakeRow(order, paidByOrder, emptyLatest, emptyLatest, emptyActual, new Map()),
  );
  const matchingLines: IntakeMatchingBreakdownLine[] = [];
  for (const order of weekOrders) {
    for (const line of order.paymentBreakdown) {
      matchingLines.push({
        id: line.id,
        orderId: order.id,
        paymentMethod: line.paymentMethod,
        amount: line.amount,
        currency: line.currency,
        paidAmount: line.paidAmount,
        remainingAmount: line.remainingAmount,
      });
    }
  }
  return {
    ok: true,
    orders: applyDebtWithdrawalToIntakeOrders(rows, withdrawalUsd, availableCreditUsd),
    matchingLines,
  };
}

async function loadCustomerDebtWithdrawalUsd(
  customerId: string,
  paymentWorkCountry: WorkCountryCode,
  weekCode?: string | null,
): Promise<number> {
  const weekEnd = paymentIntakeAhWeekEndDate(weekCode);
  const rows = await prisma.order.findMany({
    where: {
      customerId,
      deletedAt: null,
      status: OS.DEBT_WITHDRAWAL,
      countryCode: paymentWorkCountry,
      ...(weekEnd ? { OR: [{ orderDate: null }, { orderDate: { lte: weekEnd } }] } : {}),
    },
    select: {
      status: true,
      weekCode: true,
      totalUsd: true,
      amountUsd: true,
      commissionUsd: true,
      debtWithdrawalUsd: true,
    },
  });
  return rows.reduce((sum, row) => {
    if (!recordWeekOnOrBeforeSelected(row.weekCode, weekCode)) return sum;
    return sum + orderCustomerCreditUsd(row);
  }, 0);
}

async function loadCustomerCreditUsd(
  customerId: string,
  paymentWorkCountry: WorkCountryCode,
  weekCode?: string | null,
): Promise<number> {
  const { getCustomerCreditBalanceUsd } = await import("@/lib/customer-credit-balance");
  return getCustomerCreditBalanceUsd(
    customerId,
    toCustomerBalanceCalcScope(
      paymentIntakeWeekFinancialScope({
        selectedWeekCode: weekCode,
        sourceCountry: orderSourceCountryFromWorkCountry(paymentWorkCountry),
      }),
    ),
  );
}

/** שורות תשלומי לקוח (למחשבון) — לטעינה ברקע */
export async function loadPaymentIntakeCustomerPaymentsForCustomer(
  params: IntakeLoadParams,
): Promise<{ ok: true; customerPayments: PaymentIntakeCustomerPaymentRow[] } | { ok: false; error: string }> {
  const cid = params.customerId.trim();
  if (!cid) return { ok: false, error: "חסר לקוח" };

  const paymentWorkCountry = normalizeWorkCountryCode(params.paymentWorkCountryRaw);
  if (!paymentWorkCountry) return { ok: false, error: "יש לבחור מדינה תקינה לפני פעולה פיננסית" };
  const intakeWeekCode = params.weekCodeForOpenBalances?.trim() || null;
  const weekEnd = paymentIntakeAhWeekEndDate(intakeWeekCode);
  const customerPaymentRows = await findActiveCustomerPayments({
    where: {
      customerId: cid,
      countryCode: paymentWorkCountry,
      ...(weekEnd ? { OR: [{ paymentDate: null }, { paymentDate: { lte: weekEnd } }] } : {}),
    },
    select: {
      amountUsd: true,
      amountIls: true,
      exchangeRate: true,
      paymentMethod: true,
      usdPaymentMethod: true,
      ilsPaymentMethod: true,
      weekCode: true,
    },
  });

  return {
    ok: true,
    customerPayments: customerPaymentRows
      .filter((p) => recordWeekOnOrBeforeSelected(p.weekCode, intakeWeekCode))
      .map((p) => ({
        amountUsd: p.amountUsd != null ? p.amountUsd.toFixed(4) : null,
        amountIls: p.amountIls != null ? p.amountIls.toFixed(4) : null,
        exchangeRate: p.exchangeRate != null ? p.exchangeRate.toFixed(6) : null,
        paymentMethod: p.paymentMethod,
        usdPaymentMethod: p.usdPaymentMethod,
        ilsPaymentMethod: p.ilsPaymentMethod,
      })),
  };
}

/** יתרה פנימית + חוב פתוח — לטעינה ברקע (SSOT זהה לכרטסת / יתרות) */
export async function loadPaymentIntakeBalancesForCustomer(
  params: IntakeLoadParams,
  opts?: { persistSnapshot?: boolean },
): Promise<
  | {
      ok: true;
      customerBalanceUsd: string;
      openDebtSignedUsd: number;
      internalSignedUsd: string;
      commissionBalanceUsd: number;
      creditBalanceUsd: number;
      financialStatus: "DEBT" | "BALANCED" | "CREDIT";
      /** Σ amountUsd — הזמנות רגילות (ללא משיכות מחוב) */
      totalOrdersBeforeCommissionUsd: number;
      /** Σ totalUsd (עסקה+עמלה) — כרטסת «סה״כ הזמנות» */
      totalOrdersUsd: number;
      totalPaymentsUsd: number;
      /** Σ משיכות מחוב (DEBT_WITHDRAWAL) */
      totalWithdrawalsUsd: number;
    }
  | { ok: false; error: string }
> {
  const cid = params.customerId.trim();
  if (!cid) return { ok: false, error: "חסר לקוח" };

  const paymentWorkCountry = normalizeWorkCountryCode(params.paymentWorkCountryRaw);
  if (!paymentWorkCountry) return { ok: false, error: "יש לבחור מדינה תקינה לפני פעולה פיננסית" };
  const { getCustomerAccountBalances, financialStateFromAccounts } = await import(
    "@/lib/customer-account-balances"
  );

  const { paymentIntakeWeekFinancialScope } = await import("@/lib/customer-financial-scope");
  const { orderSourceCountryFromWorkCountry } = await import("@/lib/work-country");
  const accounts = await getCustomerAccountBalances(
    cid,
    paymentIntakeWeekFinancialScope({
      selectedWeekCode: params.weekCodeForOpenBalances,
      sourceCountry: orderSourceCountryFromWorkCountry(paymentWorkCountry),
    }),
  );
  const financial = financialStateFromAccounts(accounts);
  const internalSignedUsd = Number(
    (accounts.totalPaymentsUsd + accounts.totalWithdrawalsUsd - accounts.totalOrdersUsd).toFixed(2),
  );

  // קריאת קליטה לא כותבת יתרה. השמירה מעדכנת את ה-snapshot אחרי אימות פיננסי.
  if (opts?.persistSnapshot === true) {
    void import("@/lib/customer-open-debt")
      .then(({ persistCustomerBalanceSnapshot }) =>
        persistCustomerBalanceSnapshot(cid, new Prisma.Decimal(internalSignedUsd.toFixed(2))),
      )
      .catch(() => {
        /* snapshot best-effort */
      });
  }

  return {
    ok: true,
    customerBalanceUsd: internalSignedUsd.toFixed(2),
    openDebtSignedUsd: accounts.openDebtUsd,
    internalSignedUsd: internalSignedUsd.toFixed(2),
    commissionBalanceUsd: accounts.commissionBalanceUsd,
    creditBalanceUsd: accounts.availableCreditUsd,
    financialStatus: financial.financialStatus,
    totalOrdersBeforeCommissionUsd: Number(accounts.totalOrdersBeforeCommissionUsd.toFixed(2)),
    totalOrdersUsd: Number(accounts.totalOrdersUsd.toFixed(2)),
    totalPaymentsUsd: Number(accounts.totalPaymentsUsd.toFixed(2)),
    totalWithdrawalsUsd: Number(accounts.totalWithdrawalsUsd.toFixed(2)),
  };
}

export type PaymentIntakeCustomerSnapshot = {
  ok: true;
  customer: PaymentIntakeCustomerPayload;
  orders: PaymentIntakeOrderRow[];
  customerPayments: PaymentIntakeCustomerPaymentRow[];
  customerBalanceUsd: string;
  openDebtSignedUsd: number;
  internalSignedUsd: string;
  commissionBalanceUsd: number;
  creditBalanceUsd: number;
  totalOrdersBeforeCommissionUsd: number;
  totalOrdersUsd: number;
  totalPaymentsUsd: number;
  totalWithdrawalsUsd: number;
  weekCode: string | null;
};

/** Snapshot פיננסי מאומת — לקוח, הזמנות, תשלומים ויתרות בבקשה אחת ובמקביל */
export async function loadPaymentIntakeCustomerSnapshot(
  params: IntakeLoadParams,
): Promise<PaymentIntakeCustomerSnapshot | { ok: false; error: string }> {
  const cid = params.customerId.trim();
  if (!cid) return { ok: false, error: "חסר לקוח" };

  const paymentWorkCountry = normalizeWorkCountryCode(params.paymentWorkCountryRaw);
  if (!paymentWorkCountry) return { ok: false, error: "יש לבחור מדינה תקינה לפני פעולה פיננסית" };

  const intakeWeekCode = params.weekCodeForOpenBalances?.trim() || null;

  const [cust, weekOrders, withdrawalUsd, paymentsRes, balancesRes] = await Promise.all([
    loadIntakeCustomerRecord(cid),
    loadIntakeOrdersWithBreakdown({
      customerId: cid,
      countryCode: paymentWorkCountry,
      weekCode: intakeWeekCode,
    }),
    loadCustomerDebtWithdrawalUsd(cid, paymentWorkCountry, intakeWeekCode),
    loadPaymentIntakeCustomerPaymentsForCustomer(params),
    loadPaymentIntakeBalancesForCustomer(params, { persistSnapshot: false }),
  ]);
  if (!cust) return { ok: false, error: "לקוח לא נמצא" };
  if (!paymentsRes.ok) return paymentsRes;
  if (!balancesRes.ok) return balancesRes;

  const mapped = await attachPaymentsAndMapRows(weekOrders, {
    customerId: cid,
    countryCode: paymentWorkCountry,
  });
  const orders = applyDebtWithdrawalToIntakeOrders(
    mapped,
    withdrawalUsd,
    balancesRes.creditBalanceUsd,
  );

  return {
    ok: true,
    customer: customerPayloadFromRow(cust, balancesRes.customerBalanceUsd),
    orders,
    customerPayments: paymentsRes.customerPayments,
    customerBalanceUsd: balancesRes.customerBalanceUsd,
    openDebtSignedUsd: balancesRes.openDebtSignedUsd,
    internalSignedUsd: balancesRes.internalSignedUsd,
    commissionBalanceUsd: balancesRes.commissionBalanceUsd,
    creditBalanceUsd: balancesRes.creditBalanceUsd,
    totalOrdersBeforeCommissionUsd: balancesRes.totalOrdersBeforeCommissionUsd,
    totalOrdersUsd: balancesRes.totalOrdersUsd,
    totalPaymentsUsd: balancesRes.totalPaymentsUsd,
    totalWithdrawalsUsd: balancesRes.totalWithdrawalsUsd,
    weekCode: intakeWeekCode,
  };
}

/** טעינה מלאה — תאימות לאחור */
export async function loadPaymentIntakeCustomerWorkspace(
  params: IntakeLoadParams,
): Promise<
  | {
      ok: true;
      customer: PaymentIntakeCustomerPayload;
      orders: PaymentIntakeOrderRow[];
      customerPayments: PaymentIntakeCustomerPaymentRow[];
    }
  | { ok: false; error: string }
> {
  const snap = await loadPaymentIntakeCustomerSnapshot(params);
  if (!snap.ok) return snap;
  return {
    ok: true,
    customer: snap.customer,
    orders: snap.orders,
    customerPayments: snap.customerPayments,
  };
}
