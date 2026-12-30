import "server-only";

import { Prisma, type WorkCountryCode as DbWorkCountryCode } from "@prisma/client";
import { requireExplicitCountryScope } from "@/lib/country-data-scope";
import { invalidateCustomerLedgerCache } from "@/lib/customer-ledger-cache";
import { invalidateFlowWeekPaymentsCache } from "@/lib/flow-control/flow-week-payments-cache";
import { revalidateAllKpiCaches } from "@/lib/kpi-cache-revalidate";
import { removeObject } from "@/lib/documents/storage";
import { ensureOrderEditRequestTablesOnce } from "@/lib/order-edit-request-bootstrap";
import { OS } from "@/lib/order-status-slugs";
import { PAYMENT_RECORD_STATUS_ACTIVE } from "@/lib/payment-record-status-shared";
import { prisma } from "@/lib/prisma";
import { WORK_COUNTRY_CODES, isWorkCountryCode, type WorkCountryCode } from "@/lib/work-country";
import { endOfLocalDay, formatLocalYmd, parseLocalDate } from "@/lib/work-week";
import { ensureWeekOpenOrderAutoCancelTablesOnce } from "@/lib/week-open-order-auto-cancel-bootstrap";
import {
  WEEK_END_AUTO_CANCEL_ACTOR_NAME,
  WEEK_END_AUTO_CANCEL_REVIEW_KIND,
  WEEK_END_AUTO_CANCEL_REVIEW_REASON,
  WEEK_END_OPEN_ORDER_DELETE_ACTION,
  WEEK_END_OPEN_ORDER_DELETE_REASON,
  classifyWeekEndOpenOrder,
  resolveBusinessWeekCode,
  type WeekEndFinancialActivity,
} from "@/lib/week-open-order-auto-cancel-policy";
import { getAhWeekRange, normalizeAhWeekCode, parseAhWeekNumber } from "@/lib/weeks/ah-week";

export type WeekOpenOrderAutoCancelResult = {
  currentWeekCode: string;
  deletedCount: number;
  /** תאימות לריצה הישנה. מחיקה חדשה אינה מסמנת סטטוס מבוטלת. */
  cancelledCount: number;
  reviewCount: number;
  skippedCount: number;
  blockedCount: number;
};

export type WeekOpenOrderCleanupPreviewRow = {
  orderId: string;
  orderNumber: string | null;
  weekCode: string | null;
  countryCode: string;
  totalUsd: number;
  decision: "delete" | "review" | "skip";
  paymentCount: number;
  breakdownPaidUsd: number;
  debtWithdrawalUsd: number;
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

function money(value: Prisma.Decimal | number | null | undefined): number {
  if (value == null) return 0;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

async function loadFinancialActivityByOrderId(
  orderIds: string[],
  countryCode: WorkCountryCode,
): Promise<Map<string, WeekEndFinancialActivity>> {
  const out = new Map<string, WeekEndFinancialActivity>();
  for (const id of orderIds) {
    out.set(id, {
      activePaymentCount: 0,
      paymentCount: 0,
      breakdownPaidUsd: 0,
      debtWithdrawalUsd: 0,
      adjustmentFeeCount: 0,
    });
  }
  if (orderIds.length === 0) return out;

  const [payments, allPayments, breakdowns, fees] = await Promise.all([
    prisma.payment.groupBy({
      by: ["orderId"],
      where: {
        orderId: { in: orderIds },
        countryCode,
        status: PAYMENT_RECORD_STATUS_ACTIVE,
      },
      _count: { _all: true },
    }),
    prisma.payment.groupBy({
      by: ["orderId"],
      where: {
        orderId: { in: orderIds },
        countryCode,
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
  for (const row of allPayments) {
    if (!row.orderId) continue;
    const cur = out.get(row.orderId);
    if (cur) cur.paymentCount = row._count._all;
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

async function orderStillHasBlockingFinance(
  tx: Prisma.TransactionClient,
  orderId: string,
): Promise<boolean> {
  const [paymentCount, paidBreakdown, feeCount, splitChildren, fresh] = await Promise.all([
    tx.payment.count({ where: { orderId } }),
    tx.orderPaymentBreakdown.aggregate({
      where: { orderId },
      _sum: { paidAmount: true },
    }),
    tx.paymentAdjustmentFee.count({ where: { orderId } }),
    tx.order.count({ where: { rateSplitRootOrderId: orderId } }),
    tx.order.findFirst({
      where: { id: orderId, deletedAt: null, status: OS.OPEN, isCompleted: false },
      select: { debtWithdrawalUsd: true, rateSplitRootOrderId: true },
    }),
  ]);
  if (!fresh) return true;
  if (fresh.rateSplitRootOrderId) return true;
  if (splitChildren > 0) return true;
  if (paymentCount > 0 || feeCount > 0) return true;
  if (money(paidBreakdown._sum.paidAmount) > 0.02) return true;
  if (money(fresh.debtWithdrawalUsd) > 0.02) return true;
  return false;
}

async function hardDeleteOpenOrder(
  order: CandidateOrder,
  actor: { userId: string | null; fullName: string },
  closedWeekCode: string,
): Promise<"deleted" | "blocked" | "skipped"> {
  try {
    const outcome = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id" = ${order.id} FOR UPDATE`;
      const fresh = await tx.order.findFirst({
        where: { id: order.id, deletedAt: null, status: OS.OPEN, isCompleted: false },
        select: { id: true },
      });
      if (!fresh) return { result: "skipped" as const, paths: [] as string[] };
      if (await orderStillHasBlockingFinance(tx, order.id)) {
        return { result: "blocked" as const, paths: [] as string[] };
      }
      const docs = await tx.document.findMany({
        where: { entityType: "ORDER", entityId: order.id },
        select: { storagePath: true },
      });
      await tx.document.deleteMany({
        where: { entityType: "ORDER", entityId: order.id },
      });
      await tx.order.delete({ where: { id: order.id } });
      await tx.auditLog.create({
        data: {
          userId: actor.userId,
          actionType: WEEK_END_OPEN_ORDER_DELETE_ACTION,
          entityType: "Order",
          entityId: order.id,
          oldValue: {
            orderNumber: order.orderNumber,
            weekCode: order.weekCode ?? closedWeekCode,
            status: OS.OPEN,
            customerId: order.customerId,
            amountUsd: money(order.amountUsd),
            commissionUsd: money(order.commissionUsd),
          },
          newValue: {
            deleted: true,
            reason: WEEK_END_OPEN_ORDER_DELETE_REASON,
            actor: actor.fullName,
          },
        },
      });
      return {
        result: "deleted" as const,
        paths: docs.map((doc) => doc.storagePath).filter(Boolean),
      };
    });
    if (outcome.result === "deleted") {
      for (const path of outcome.paths) {
        const stillUsed = await prisma.document.count({ where: { storagePath: path } });
        if (stillUsed === 0) await removeObject(path).catch(() => {});
      }
    }
    return outcome.result;
  } catch (error) {
    console.error("[week-open-order-hard-delete] blocked", order.orderNumber ?? order.id, error);
    return "blocked";
  }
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
  const afterSnapshot = { ...beforeSnapshot, status: OS.OPEN, blockedDelete: true };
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
        title: "הזמנה פתוחה לא נמחקה — קיימת פעילות פיננסית",
        body: `הזמנה ${order.orderNumber ?? order.id} משבוע ${closedWeekCode} לא נמחקה כי קיימת פעילות פיננסית.`,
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
): Promise<{ deletedCount: number; reviewCount: number; skippedCount: number; blockedCount: number }> {
  const scope = requireExplicitCountryScope(countryCode);
  const run = async () => {
    if (!onlyCustomerId) {
      const inserted = await prisma.$executeRaw`
        INSERT INTO "WeekOpenOrderLifecycleRun" ("closedWeekCode", "countryCode", "startedAt")
        VALUES (${closedWeekCode}, ${scope.workCountry}, CURRENT_TIMESTAMP)
        ON CONFLICT ("closedWeekCode", "countryCode") DO NOTHING
      `;
      const existing = await prisma.$queryRaw<Array<{ completedAt: Date | null; startedAt: Date }>>`
        SELECT "completedAt", "startedAt"
        FROM "WeekOpenOrderLifecycleRun"
        WHERE "closedWeekCode" = ${closedWeekCode} AND "countryCode" = ${scope.workCountry}
        LIMIT 1
      `;
      const alreadyCompleted = Boolean(existing[0]?.completedAt);
      if (!alreadyCompleted && inserted === 0) {
        const startedAt = existing[0]?.startedAt ? new Date(existing[0].startedAt).getTime() : 0;
        const stale = Date.now() - startedAt > 15 * 60 * 1000;
        if (!stale) {
          return { deletedCount: 0, reviewCount: 0, skippedCount: 0, blockedCount: 0 };
        }
        await prisma.$executeRaw`
          UPDATE "WeekOpenOrderLifecycleRun"
          SET "startedAt" = CURRENT_TIMESTAMP
          WHERE "closedWeekCode" = ${closedWeekCode}
            AND "countryCode" = ${scope.workCountry}
            AND "completedAt" IS NULL
        `;
      }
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

    let deletedCount = 0;
    let reviewCount = 0;
    let skippedCount = 0;
    let blockedCount = 0;
    let incomplete = false;
    const touchedCustomers = new Set<string>();

    for (const order of orders) {
      if (!isWorkCountryCode(order.countryCode) || order.countryCode !== scope.workCountry) {
        skippedCount += 1;
        continue;
      }
      const activity = activityByOrder.get(order.id) ?? {
        activePaymentCount: 0,
        paymentCount: 0,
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
      const deleted = await hardDeleteOpenOrder(order, actor, closedWeekCode);
      if (deleted === "deleted") {
        deletedCount += 1;
        if (order.customerId) touchedCustomers.add(order.customerId);
      } else if (deleted === "blocked") {
        blockedCount += 1;
        const queued = await queueReviewRequest(order, closedWeekCode, actor);
        if (queued) reviewCount += 1;
      } else skippedCount += 1;
    }

    if (deletedCount > 0) {
      try {
        invalidateCustomerLedgerCache();
        invalidateFlowWeekPaymentsCache(closedWeekCode, scope.workCountry);
        revalidateAllKpiCaches();
        for (const customerId of touchedCustomers) invalidateCustomerLedgerCache(customerId);
      } catch (error) {
        console.error("[week-open-order-hard-delete] cache invalidation failed", error);
      }
    }

    if (!incomplete && !onlyCustomerId) {
      await prisma.$executeRaw`
        UPDATE "WeekOpenOrderLifecycleRun"
        SET
          "completedAt" = COALESCE("completedAt", CURRENT_TIMESTAMP),
          "cancelledCount" = 0,
          "deletedCount" = "deletedCount" + ${deletedCount},
          "reviewCount" = "reviewCount" + ${reviewCount}
        WHERE "closedWeekCode" = ${closedWeekCode} AND "countryCode" = ${scope.workCountry}
      `;
    }

    return { deletedCount, reviewCount, skippedCount, blockedCount };
  };

  return run();
}

/**
 * מחיקה מלאה של הזמנות פתוחות לפי מעבר השבוע העסקי בלוח.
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

  let deletedCount = 0;
  let reviewCount = 0;
  let skippedCount = 0;
  let blockedCount = 0;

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
      deletedCount += result.deletedCount;
      reviewCount += result.reviewCount;
      skippedCount += result.skippedCount;
      blockedCount += result.blockedCount;
    }
  }

  return {
    currentWeekCode,
    deletedCount,
    cancelledCount: 0,
    reviewCount,
    skippedCount,
    blockedCount,
  };
}

/** Dry Run בלבד — לא מוחק ולא כותב בקשות בדיקה */
export async function previewWeekOpenOrderAutoCancel(opts?: {
  now?: Date;
}): Promise<{
  currentWeekCode: string;
  eligible: WeekOpenOrderCleanupPreviewRow[];
  protectedRows: WeekOpenOrderCleanupPreviewRow[];
}> {
  const currentWeekCode = resolveBusinessWeekCode(opts?.now ?? new Date());
  const currentN = parseAhWeekNumber(currentWeekCode) ?? 1;
  const openOrders = await prisma.order.findMany({
    where: {
      deletedAt: null,
      status: OS.OPEN,
      isCompleted: false,
    },
    select: {
      id: true,
      orderNumber: true,
      status: true,
      weekCode: true,
      orderDate: true,
      countryCode: true,
      debtWithdrawalUsd: true,
      totalUsd: true,
    },
  });

  const eligible: WeekOpenOrderCleanupPreviewRow[] = [];
  const protectedRows: WeekOpenOrderCleanupPreviewRow[] = [];

  for (const country of WORK_COUNTRY_CODES) {
    const countryOrders = openOrders.filter((order) => order.countryCode === country);
    const prior = countryOrders.filter((order) => {
      const week =
        normalizeAhWeekCode(order.weekCode) ||
        (order.orderDate ? resolveBusinessWeekCode(order.orderDate) : null);
      const weekN = parseAhWeekNumber(week);
      return Boolean(week && weekN && weekN < currentN);
    });
    const activityByOrder = await loadFinancialActivityByOrderId(
      prior.map((order) => order.id),
      country,
    );
    for (const order of prior) {
      const week =
        normalizeAhWeekCode(order.weekCode) ||
        (order.orderDate ? resolveBusinessWeekCode(order.orderDate) : null);
      const activity = activityByOrder.get(order.id) ?? {
        activePaymentCount: 0,
        paymentCount: 0,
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
        closedWeekCode: week ?? "",
        currentWeekCode,
        activity,
      });
      const row: WeekOpenOrderCleanupPreviewRow = {
        orderId: order.id,
        orderNumber: order.orderNumber,
        weekCode: week,
        countryCode: order.countryCode,
        totalUsd: money(order.totalUsd),
        decision,
        paymentCount: activity.paymentCount,
        breakdownPaidUsd: activity.breakdownPaidUsd,
        debtWithdrawalUsd: activity.debtWithdrawalUsd,
      };
      if (decision === "delete") eligible.push(row);
      else if (decision === "review") protectedRows.push(row);
    }
  }

  return { currentWeekCode, eligible, protectedRows };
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
