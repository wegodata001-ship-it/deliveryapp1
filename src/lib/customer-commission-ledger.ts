/**
 * כרטסת עמלות לקוח — תנועות + יתרה רצה.
 * יתרה נוכחית = SUM(getCustomerCommissionMovements הפעילים).
 */
import { prisma } from "@/lib/prisma";
import type { CustomerBalanceScope } from "@/lib/customer-balance-calculator";
import { isLegacyCommissionOrderMutationFee } from "@/lib/customer-commission-balance-shared";
import {
  computeOrderCommissionBreakdown,
  summarizeCustomerOrderCommissions,
  type OrderCommissionBreakdown,
} from "@/lib/order-commission-ssot";
import {
  projectCustomerCommissionMovements,
  sumActiveCommissionMovementUsd,
  type CommissionMovementRow,
} from "@/lib/customer-commission-movements";
import { loadPaymentFxDifferenceMovements } from "@/lib/payment-fx-difference-load";
import { FX_DIFFERENCE_TYPE_LABEL, fxDifferenceReason } from "@/lib/payment-fx-difference";
import { requireExplicitCountryScope } from "@/lib/country-data-scope";
import {
  commissionCountryScope,
  commissionFeeBusinessDateWhere,
  commissionFeeCountryWhere,
  feeBelongsToCancelledOrder,
} from "@/lib/customer-commission-scope";

export type {
  CommissionMovementType,
  CommissionMovementDirection,
  CommissionMovementRow,
} from "@/lib/customer-commission-movements";
export {
  projectCustomerCommissionMovements,
  sumActiveCommissionMovementUsd,
} from "@/lib/customer-commission-movements";

function commissionDateFilter(scope: CustomerBalanceScope = {}): { gte?: Date; lte?: Date } | undefined {
  if (!scope.from && !scope.to) return undefined;
  return {
    ...(scope.from ? { gte: scope.from } : {}),
    ...(scope.to ? { lte: scope.to } : {}),
  };
}

export async function getCustomerCommissionMovements(
  customerId: string,
  scope: CustomerBalanceScope = {},
): Promise<CommissionMovementRow[]> {
  const cid = customerId.trim();
  if (!cid) return [];
  const dateFilter = commissionDateFilter(scope);
  const country = commissionCountryScope(scope.sourceCountry);

  const [orders, fees] = await Promise.all([
    prisma.order.findMany({
      where: {
        customerId: cid,
        deletedAt: null,
        sourceCountry: country.sourceCountry,
        countryCode: country.workCountry,
        ...(dateFilter ? { orderDate: dateFilter } : {}),
      },
      orderBy: [{ orderDate: "asc" }, { createdAt: "asc" }],
      select: {
        id: true,
        orderNumber: true,
        orderDate: true,
        commissionUsd: true,
        createdAt: true,
        status: true,
      },
    }),
    prisma.paymentAdjustmentFee.findMany({
      where: {
        customerId: cid,
        AND: [
          commissionFeeCountryWhere(country.sourceCountry),
          commissionFeeBusinessDateWhere(scope),
        ],
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        orderId: true,
        paymentId: true,
        paymentCaptureCode: true,
        sourceDocumentCode: true,
        amountUsd: true,
        reason: true,
        userChoice: true,
        notes: true,
        status: true,
        createdAt: true,
        createdById: true,
        createdBy: { select: { fullName: true } },
        payment: { select: { paymentCode: true, paymentDate: true } },
      },
    }),
  ]);

  return projectCustomerCommissionMovements({
    customerId: cid,
    orders,
    fees: fees.map((f) => ({
      ...f,
      createdAt: f.payment?.paymentDate ?? f.createdAt,
      reason: String(f.reason),
    })),
  });
}

export type CustomerCommissionLedgerPayload = {
  customerId: string;
  currentBalanceUsd: number;
  movements: CommissionMovementRow[];
  /** פירוט לפי הזמנה — מקורית / שינויים / נוכחית */
  orderRows: Array<OrderCommissionBreakdown & { orderNumber: string }>;
  orderSummary: { baseUsd: number; adjustmentsUsd: number; currentUsd: number };
};

const EPS = 0.001;

/** בונה תנועות עמלה מאותו מקור כמו Fee SSOT. */
export async function buildCustomerCommissionLedger(
  customerId: string,
  scope: CustomerBalanceScope = {},
): Promise<CustomerCommissionLedgerPayload> {
  const cid = customerId.trim();
  if (!cid) {
    return {
      customerId: "",
      currentBalanceUsd: 0,
      movements: [],
      orderRows: [],
      orderSummary: { baseUsd: 0, adjustmentsUsd: 0, currentUsd: 0 },
    };
  }

  const dateFilter = commissionDateFilter(scope);
  const country = commissionCountryScope(scope.sourceCountry);
  const [movements, orders, fees] = await Promise.all([
    getCustomerCommissionMovements(cid, { ...scope, sourceCountry: country.sourceCountry }),
    prisma.order.findMany({
      where: {
        customerId: cid,
        deletedAt: null,
        status: { not: "CANCELLED" },
        sourceCountry: country.sourceCountry,
        countryCode: country.workCountry,
        ...(dateFilter ? { orderDate: dateFilter } : {}),
      },
      orderBy: [{ orderDate: "asc" }, { createdAt: "asc" }],
      select: {
        id: true,
        orderNumber: true,
        commissionUsd: true,
      },
    }),
    prisma.paymentAdjustmentFee.findMany({
      where: {
        customerId: cid,
        status: { not: "CANCELLED" },
        AND: [
          commissionFeeCountryWhere(country.sourceCountry),
          commissionFeeBusinessDateWhere(scope),
        ],
      },
      select: {
        orderId: true,
        amountUsd: true,
        userChoice: true,
        order: { select: { status: true } },
      },
    }),
  ]);

  const currentBalanceUsd = sumActiveCommissionMovementUsd(movements);
  const customer = await prisma.customer.findFirst({
    where: { id: cid },
    select: { countryCode: true },
  });
  const fxMovements = await loadPaymentFxDifferenceMovements({
    scope: requireExplicitCountryScope(country.workCountry ?? customer?.countryCode),
    customerId: cid,
  });
  const fxRows: CommissionMovementRow[] = fxMovements
    .filter((row) => {
      if (!scope.from && !scope.to) return true;
      const at = row.dateYmd ? new Date(`${row.dateYmd}T00:00:00`) : null;
      if (!at) return true;
      if (scope.from && at < scope.from) return false;
      if (scope.to && at > scope.to) return false;
      return true;
    })
    .map((row) => ({
      id: row.id,
      customerId: cid,
      dateYmd: row.dateYmd,
      createdAt: `${row.dateYmd}T00:00:00.000Z`,
      type: "FX_DIFFERENCE" as const,
      kind: row.differenceUsd >= 0 ? ("ADD" as const) : ("REMOVE" as const),
      actionLabel: FX_DIFFERENCE_TYPE_LABEL,
      sourceType: "PAYMENT" as const,
      sourceId: row.paymentId,
      paymentId: row.paymentId,
      paymentCode: row.paymentCode,
      orderId: row.orderId,
      orderNumber: row.orderNumber,
      sourceDocument: row.paymentCode,
      amountUsd: row.differenceUsd,
      direction: row.differenceUsd >= 0 ? ("CREDIT" as const) : ("DEBIT" as const),
      reason: fxDifferenceReason(row),
      balanceAfterUsd: currentBalanceUsd,
      createdById: null,
      createdByName: null,
      countsTowardBalance: false,
      differenceIls: row.differenceIls,
      orderRate: row.orderRate,
      paymentRate: row.paymentRate,
      paidIlsUsd: row.paidIlsUsd,
    }));
  const historyMovements = [...movements, ...fxRows].sort((a, b) => {
    const date = a.dateYmd.localeCompare(b.dateYmd);
    if (date !== 0) return date;
    return a.id.localeCompare(b.id);
  });

  const feesByOrder = new Map<string, Array<{ amountUsd: number; userChoice: string | null }>>();
  for (const f of fees) {
    if (!f.orderId || isLegacyCommissionOrderMutationFee(f.userChoice)) continue;
    if (feeBelongsToCancelledOrder(f.order?.status)) continue;
    const list = feesByOrder.get(f.orderId) ?? [];
    list.push({ amountUsd: Number(f.amountUsd ?? 0), userChoice: f.userChoice });
    feesByOrder.set(f.orderId, list);
  }

  const orderRows = orders
    .map((o) => {
      const breakdown = computeOrderCommissionBreakdown({
        orderId: o.id,
        baseCommissionUsd: Number(o.commissionUsd ?? 0),
        fees: feesByOrder.get(o.id) ?? [],
      });
      if (Math.abs(breakdown.currentCommissionUsd) <= EPS && !breakdown.hasAdjustments) {
        return null;
      }
      return {
        ...breakdown,
        orderNumber: o.orderNumber?.trim() || o.id.slice(0, 8),
      };
    })
    .filter((row): row is OrderCommissionBreakdown & { orderNumber: string } => row != null);

  const orderSummary = summarizeCustomerOrderCommissions(orderRows);

  return {
    customerId: cid,
    currentBalanceUsd,
    movements: historyMovements,
    orderRows,
    orderSummary,
  };
}
