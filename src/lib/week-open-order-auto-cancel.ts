import "server-only";

import { Prisma, type WorkCountryCode as DbWorkCountryCode } from "@prisma/client";
import { requireExplicitCountryScope } from "@/lib/country-data-scope";
import { getCustomerInternalBalanceUsd } from "@/lib/customer-open-debt";
import { executeOrderCancellation } from "@/lib/order-cancellation";
import { ensureOrderEditRequestTablesOnce } from "@/lib/order-edit-request-bootstrap";
import { OS } from "@/lib/order-status-slugs";
import { PAYMENT_RECORD_STATUS_ACTIVE } from "@/lib/payment-record-status-shared";
import { prisma } from "@/lib/prisma";
import { WORK_COUNTRY_CODES, isWorkCountryCode, type WorkCountryCode } from "@/lib/work-country";
import { endOfLocalDay, formatLocalYmd, parseLocalDate } from "@/lib/work-week";
import { ensureWeekOpenOrderAutoCancelTablesOnce } from "@/lib/week-open-order-auto-cancel-bootstrap";
import {
  WEEK_END_AUTO_CANCEL_ACTOR_NAME,
  WEEK_END_AUTO_CANCEL_REASON,
  WEEK_END_AUTO_CANCEL_REVIEW_KIND,
  WEEK_END_AUTO_CANCEL_REVIEW_REASON,
  classifyWeekEndOpenOrder,
  resolveBusinessWeekCode,
  type WeekEndFinancialActivity,
} from "@/lib/week-open-order-auto-cancel-policy";
import { getAhWeekRange, normalizeAhWeekCode, parseAhWeekNumber } from "@/lib/weeks/ah-week";

export type WeekOpenOrderAutoCancelResult = {
  currentWeekCode: string;
  cancelledCount: number;
  reviewCount: number;
  skippedCount: number;
};

type CandidateOrder = {
  id: string;
  orderNumber: string | null;
  customerId: string | null;
  status: string;
  weekCode: string | null;
  orderDate: Date | null;
  countryCode: DbWorkCountryCode;
  sourceCountry: string | null;
  debtWithdrawalUsd: Prisma.Decimal | null;
  amountUsd: Prisma.Decimal | null;
  commissionUsd: Prisma.Decimal | null;
  totalUsd: Prisma.Decimal | null;
  customerNameSnapshot: string | null;
  customerCodeSnapshot: string | null;
};

const RUN_LOCK_NAMESPACE = 87421056;

function money(value: Prisma.Decimal | number | null | undefined): number {
  if (value == null) return 0;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

async function withWeekCountryLock<T>(
  closedWeekCode: string,
  countryCode: string,
  fn: () => Promise<T>,
): Promise<T> {
  const weekN = parseAhWeekNumber(closedWeekCode) ?? 0;
  const countryN = countryCode === "CN" ? 2 : countryCode === "AE" ? 3 : 1;
  const lockKey = RUN_LOCK_NAMESPACE + weekN * 10 + countryN;
  await prisma.$queryRaw`SELECT pg_advisory_lock(${lockKey})::text AS locked`;
  try {
    return await fn();
  } finally {
    await prisma.$queryRaw`SELECT pg_advisory_unlock(${lockKey})::text AS unlocked`;
  }
}

async function loadFinancialActivityByOrderId(
  orderIds: string[],
  countryCode: WorkCountryCode,
): Promise<Map<string, WeekEndFinancialActivity>> {
  const out = new Map<string, WeekEndFinancialActivity>();
  for (const id of orderIds) {
    out.set(id, {
      activePaymentCount: 0,
      breakdownPaidUsd: 0,
      debtWithdrawalUsd: 0,
      adjustmentFeeCount: 0,
    });
  }
  if (orderIds.length === 0) return out;

  const [payments, breakdowns, fees] = await Promise.all([
    prisma.payment.groupBy({
      by: ["orderId"],
      where: {
        orderId: { in: orderIds },
        countryCode,
        status: PAYMENT_RECORD_STATUS_ACTIVE,
      },
      _count: { _all: true },
    }),
    prisma.orderPaymentBreakdown.groupBy({
      by: ["orderId"],
      where: { orderId: { in: orderIds } },
      _sum: { paidAmount: true },
    }),
    prisma.paymentAdjustmentFee.groupBy({
      by: ["orderId"],
      where: {
        orderId: { in: orderIds },
        status: { not: "CANCELLED" },
      },
      _count: { _all: true },
    }),
  ]);

  for (const row of payments) {
    if (!row.orderId) continue;
    const cur = out.get(row.orderId);
    if (cur) cur.activePaymentCount = row._count._all;
  }
  for (const row of breakdowns) {
    const cur = out.get(row.orderId);
    if (cur) cur.breakdownPaidUsd = money(row._sum.paidAmount);
  }
  for (const row of fees) {
    if (!row.orderId) continue;
    const cur = out.get(row.orderId);
    if (cur) cur.adjustmentFeeCount = row._count._all;
  }
  return out;
}

async function resolveSystemActor(): Promise<{ userId: string | null; fullName: string }> {
  const admin = await prisma.user.findFirst({
    where: { role: "ADMIN", isActive: true },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  return { userId: admin?.id ?? null, fullName: WEEK_END_AUTO_CANCEL_ACTOR_NAME };
}

async function cancelOpenOrder(order: CandidateOrder, actor: { userId: string | null; fullName: string }) {
  const scope = requireExplicitCountryScope(order.sourceCountry ?? order.countryCode);
  const balanceBefore = order.customerId
    ? await getCustomerInternalBalanceUsd(order.customerId, { sourceCountry: scope.sourceCountry })
    : 0;

  const updated = await prisma.order.updateMany({
    where: {
      id: order.id,
      deletedAt: null,
      status: OS.OPEN,
      isCompleted: false,
      countryCode: order.countryCode,
    },
    data: { status: OS.CANCELLED },
  });
  if (updated.count === 0) return false;

  await executeOrderCancellation({
    orderId: order.id,
    actorUserId: actor.userId,
    actorFullName: actor.fullName,
    reason: WEEK_END_AUTO_CANCEL_REASON,
    directByAdmin: true,
    statusAlreadyCancelled: true,
    priorStatus: OS.OPEN,
    balanceBeforeInternalUsd: balanceBefore,
  });
  return true;
}

async function queueReviewRequest(
  order: CandidateOrder,
  closedWeekCode: string,
  actor: { userId: string | null; fullName: string },
): Promise<boolean> {
  if (!actor.userId) return false;
  await ensureOrderEditRequestTablesOnce();

  const existing = await prisma.orderEditRequest.findFirst({
    where: {
      orderId: order.id,
      status: "PENDING",
      requestReason: WEEK_END_AUTO_CANCEL_REVIEW_REASON,
    },
    select: { id: true },
  });
  if (existing) return false;

  const beforeSnapshot = {
    customerLabel: order.customerNameSnapshot ?? "",
    customerCode: order.customerCodeSnapshot,
    amountUsd: money(order.amountUsd).toFixed(2),
    feeUsd: money(order.commissionUsd).toFixed(2),
    commissionPercent: "0",
    paymentMethod: "",
    paymentBreakdown: "",
    usdRateUsed: "",
    status: OS.OPEN,
    notes: "",
    sourceCountry: order.sourceCountry ?? "",
    locationName: null,
    orderExecutionDateYmd: "",
    intakeDateYmd: "",
    intakeTimeHm: "",
    weekCode: order.weekCode ?? closedWeekCode,
  };
  const afterSnapshot = { ...beforeSnapshot, status: OS.CANCELLED };
  const proposedPayload = {
    kind: WEEK_END_AUTO_CANCEL_REVIEW_KIND,
    orderId: order.id,
    closedWeekCode,
    countryCode: order.countryCode,
  };

  await prisma.orderEditRequest.create({
    data: {
      orderId: order.id,
      requestedByUserId: actor.userId,
      requestReason: WEEK_END_AUTO_CANCEL_REVIEW_REASON,
      status: "PENDING",
    },
  });
  const created = await prisma.orderEditRequest.findFirst({
    where: {
      orderId: order.id,
      requestedByUserId: actor.userId,
      requestReason: WEEK_END_AUTO_CANCEL_REVIEW_REASON,
      status: "PENDING",
    },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  if (!created) return false;

  await prisma.$executeRaw`
    UPDATE "OrderEditRequest"
    SET
      "beforeSnapshot" = ${JSON.stringify(beforeSnapshot)}::jsonb,
      "afterSnapshot" = ${JSON.stringify(afterSnapshot)}::jsonb,
      "proposedPayload" = ${JSON.stringify(proposedPayload)}::jsonb
    WHERE "id" = ${created.id}
  `;

  const admins = await prisma.user.findMany({
    where: { role: "ADMIN", isActive: true },
    select: { id: true },
  });
  if (admins.length > 0) {
    await prisma.userNotification.createMany({
      data: admins.map((admin) => ({
        userId: admin.id,
        kind: WEEK_END_AUTO_CANCEL_REVIEW_KIND,
        title: "הזמנה ממתינה לבדיקה לפני ביטול שבועי",
        body: `הזמנה ${order.orderNumber ?? order.id} משבוע ${closedWeekCode} כוללת תשלום או תנועה פיננסית.`,
        payload: proposedPayload as Prisma.InputJsonValue,
      })),
    });
  }
  return true;
}

async function processCountryWeek(
  countryCode: WorkCountryCode,
  closedWeekCode: string,
  currentWeekCode: string,
  actor: { userId: string | null; fullName: string },
  onlyCustomerId?: string,
): Promise<{ cancelledCount: number; reviewCount: number; skippedCount: number }> {
  const scope = requireExplicitCountryScope(countryCode);
  const run = async () => {
    if (!onlyCustomerId) {
      const existing = await prisma.$queryRaw<Array<{ completedAt: Date | null }>>`
        SELECT "completedAt"
        FROM "WeekOpenOrderLifecycleRun"
        WHERE "closedWeekCode" = ${closedWeekCode} AND "countryCode" = ${scope.workCountry}
        LIMIT 1
      `;
      if (existing[0]?.completedAt) {
        return { cancelledCount: 0, reviewCount: 0, skippedCount: 0 };
      }

      await prisma.$executeRaw`
        INSERT INTO "WeekOpenOrderLifecycleRun" ("closedWeekCode", "countryCode", "startedAt")
        VALUES (${closedWeekCode}, ${scope.workCountry}, CURRENT_TIMESTAMP)
        ON CONFLICT ("closedWeekCode", "countryCode") DO NOTHING
      `;
    }

    const range = getAhWeekRange(closedWeekCode);
    const orders = await prisma.order.findMany({
      where: {
        deletedAt: null,
        status: OS.OPEN,
        isCompleted: false,
        countryCode: scope.workCountry,
        ...(onlyCustomerId ? { customerId: onlyCustomerId } : {}),
        OR: [
          { weekCode: closedWeekCode },
          ...(range
            ? [
                {
                  weekCode: null,
                  orderDate: {
                    gte: parseLocalDate(range.from),
                    lte: endOfLocalDay(range.to),
                  },
                },
              ]
            : []),
        ],
      },
      select: {
        id: true,
        orderNumber: true,
        customerId: true,
        status: true,
        weekCode: true,
        orderDate: true,
        countryCode: true,
        sourceCountry: true,
        debtWithdrawalUsd: true,
        amountUsd: true,
        commissionUsd: true,
        totalUsd: true,
        customerNameSnapshot: true,
        customerCodeSnapshot: true,
      },
    });

    const activityByOrder = await loadFinancialActivityByOrderId(
      orders.map((o) => o.id),
      scope.workCountry,
    );

    let cancelledCount = 0;
    let reviewCount = 0;
    let skippedCount = 0;
    let incomplete = false;

    for (const order of orders) {
      if (!isWorkCountryCode(order.countryCode) || order.countryCode !== scope.workCountry) {
        skippedCount += 1;
        continue;
      }
      const activity = activityByOrder.get(order.id) ?? {
        activePaymentCount: 0,
        breakdownPaidUsd: 0,
        debtWithdrawalUsd: 0,
        adjustmentFeeCount: 0,
      };
      activity.debtWithdrawalUsd = money(order.debtWithdrawalUsd);
      const decision = classifyWeekEndOpenOrder({
        order: {
          status: order.status,
          weekCode: order.weekCode,
          orderDateYmd: order.orderDate ? formatLocalYmd(order.orderDate) : null,
        },
        closedWeekCode,
        currentWeekCode,
        activity,
      });
      if (decision === "skip") {
        skippedCount += 1;
        continue;
      }
      if (decision === "review") {
        const queued = await queueReviewRequest(order, closedWeekCode, actor);
        if (queued) reviewCount += 1;
        else {
          const pending = await prisma.orderEditRequest.findFirst({
            where: {
              orderId: order.id,
              status: "PENDING",
              requestReason: WEEK_END_AUTO_CANCEL_REVIEW_REASON,
            },
            select: { id: true },
          });
          if (pending) skippedCount += 1;
          else incomplete = true;
        }
        continue;
      }
      const cancelled = await cancelOpenOrder(order, actor);
      if (cancelled) cancelledCount += 1;
      else skippedCount += 1;
    }

    if (!incomplete && !onlyCustomerId) {
      await prisma.$executeRaw`
        UPDATE "WeekOpenOrderLifecycleRun"
        SET
          "completedAt" = CURRENT_TIMESTAMP,
          "cancelledCount" = ${cancelledCount},
          "reviewCount" = ${reviewCount}
        WHERE "closedWeekCode" = ${closedWeekCode} AND "countryCode" = ${scope.workCountry}
      `;
    }

    return { cancelledCount, reviewCount, skippedCount };
  };

  if (onlyCustomerId) return run();
  return withWeekCountryLock(closedWeekCode, scope.workCountry, run);
}

/**
 * ביטול אוטומטי לפי מעבר השבוע העסקי בלוח.
 * לא מקבל שבוע מממשק המשתמש.
 */
export async function runWeekOpenOrderAutoCancel(opts?: {
  now?: Date;
  /** לבדיקות בלבד — לא בשימוש במעבר שבוע אמיתי */
  onlyCustomerId?: string;
}): Promise<WeekOpenOrderAutoCancelResult> {
  await ensureWeekOpenOrderAutoCancelTablesOnce();
  const currentWeekCode = resolveBusinessWeekCode(opts?.now ?? new Date());
  const currentN = parseAhWeekNumber(currentWeekCode) ?? 1;
  const actor = await resolveSystemActor();
  const onlyCustomerId = opts?.onlyCustomerId?.trim() || undefined;

  let cancelledCount = 0;
  let reviewCount = 0;
  let skippedCount = 0;

  const openOrders = await prisma.order.findMany({
    where: {
      deletedAt: null,
      status: OS.OPEN,
      isCompleted: false,
      ...(onlyCustomerId ? { customerId: onlyCustomerId } : {}),
    },
    select: { weekCode: true, orderDate: true, countryCode: true },
  });

  const weeksByCountry = new Map<WorkCountryCode, Set<string>>();
  for (const country of WORK_COUNTRY_CODES) weeksByCountry.set(country, new Set());

  for (const order of openOrders) {
    if (!isWorkCountryCode(order.countryCode)) continue;
    const country = order.countryCode;
    const week =
      normalizeAhWeekCode(order.weekCode) ||
      (order.orderDate ? resolveBusinessWeekCode(order.orderDate) : null);
    const weekN = parseAhWeekNumber(week);
    if (!week || !weekN || weekN >= currentN) continue;
    weeksByCountry.get(country)?.add(week);
  }

  for (const country of WORK_COUNTRY_CODES) {
    const weeks = [...(weeksByCountry.get(country) ?? [])].sort(
      (a, b) => (parseAhWeekNumber(a) ?? 0) - (parseAhWeekNumber(b) ?? 0),
    );
    for (const closedWeek of weeks) {
      const result = await processCountryWeek(
        country,
        closedWeek,
        currentWeekCode,
        actor,
        onlyCustomerId,
      );
      cancelledCount += result.cancelledCount;
      reviewCount += result.reviewCount;
      skippedCount += result.skippedCount;
    }
  }

  return { currentWeekCode, cancelledCount, reviewCount, skippedCount };
}

let inFlight: Promise<WeekOpenOrderAutoCancelResult> | null = null;

/** נקודת כניסה לשרת — בטוחה לקריאה חוזרת */
export async function ensureWeekOpenOrderAutoCancel(): Promise<WeekOpenOrderAutoCancelResult | null> {
  if (inFlight) return inFlight;
  inFlight = runWeekOpenOrderAutoCancel().finally(() => {
    inFlight = null;
  });
  return inFlight;
}
