/**
 * התאמת שער הזמנה לשער קליטת התשלום.
 * שער הקליטה וסכום הכסף שהתקבל נשארים.
 * הזמנה שמשולמת במלואה מתעדכנת, ותשלום חלקי מפצל את ההזמנה.
 */

import { projectCustomerNetBalanceUsd } from "@/lib/customer-account-balances-shared";
import { computePaymentIntakeApplyUsd } from "@/lib/payment-intake-customer-debt";
import {
  parsePaymentIntakeOrderRate,
  paymentIntakeRatesDiffer,
  selectPaymentIntakeFxOrders,
} from "@/lib/payment-intake-fx-detail";
import { formatPaymentIntakeDollarRate } from "@/lib/payment-intake-dollar-rate";
import { planOrderRateSplits, type RateSplitPlan } from "@/lib/payment-intake-rate-split";
import {
  calculateTotals,
  DEFAULT_VAT_RATE,
  roundMoney2,
  type PaymentLine,
} from "@/lib/payment-updated";

export const PAYMENT_RATE_RECONCILIATION_ACTION = "PAYMENT_RATE_RECONCILED";

export type PaymentRateReconciliationOrder = {
  id: string;
  orderNumber: string | null;
  rate: string;
  totalUsd?: number;
  paidUsd?: number;
  remainingUsd?: number;
  commissionUsd?: number;
  rootOrderId?: string | null;
  splitSequence?: number | null;
};

const OPEN_DEBT_EPS = 0.001;

export function paymentRateReconciliationRemainingUsd(order: PaymentRateReconciliationOrder, openDebtUsd = 0): number {
  if (order.remainingUsd != null && Number.isFinite(Number(order.remainingUsd))) {
    return roundMoney2(Math.max(0, Number(order.remainingUsd)));
  }
  const totalUsd = roundMoney2(order.totalUsd ?? openDebtUsd);
  const paidUsd = roundMoney2(order.paidUsd ?? 0);
  return roundMoney2(Math.max(0, totalUsd - paidUsd));
}

export function allocatePaymentRateReconciliationFifo(
  orders: PaymentRateReconciliationOrder[],
  paymentUsd: number,
  openDebtUsd = 0,
): Map<string, number> {
  const allocated = new Map<string, number>();
  let paymentLeft = roundMoney2(Math.max(0, paymentUsd));
  for (const order of orders) {
    if (paymentLeft <= OPEN_DEBT_EPS) break;
    const remaining = paymentRateReconciliationRemainingUsd(order, openDebtUsd);
    if (remaining <= OPEN_DEBT_EPS) continue;
    const take = roundMoney2(Math.min(paymentLeft, remaining));
    if (take <= OPEN_DEBT_EPS) continue;
    allocated.set(order.id, take);
    paymentLeft = roundMoney2(paymentLeft - take);
  }
  return allocated;
}

export type PaymentRateReconciliationOrderRow = {
  orderId: string;
  orderNumber: string;
  orderRate: number | null;
  intakeRate: number;
  differs: boolean;
};

export type PaymentRateReconciliationMode = "none" | "uniform" | "mixed";

export type PaymentRateReconciliationPreview = {
  canReconcile: boolean;
  mode: PaymentRateReconciliationMode;
  orders: PaymentRateReconciliationOrderRow[];
  ilsReceived: number;
  usdReceived: number;
  intakeRate: number;
  proposedRate: number | null;
  selectedOrderId: string | null;
  usdBefore: number;
  usdAfter: number | null;
  differenceUsd: number | null;
  netBalanceBefore: number;
  netBalanceAfter: number | null;
  needsOrderSelection: boolean;
  plan: RateSplitPlan;
};

export type PaymentRateReconciliationAudit = {
  originalIntakeRate: number;
  adjustedIntakeRate: number;
  orderRates: Array<{ orderId: string; orderNumber: string; orderRate: number }>;
  originalPaymentUsd: number;
  adjustedPaymentUsd: number;
  differenceBeforeUsd: number;
  differenceAfterUsd: number;
  ilsReceived: number;
  countryCode: string;
  selectedOrderId: string | null;
};

function ilsReceivedFromLines(lines: PaymentLine[]): number {
  return roundMoney2(
    lines.reduce((sum, line) => {
      const amount = typeof line.ilsAmount === "number" ? line.ilsAmount : 0;
      return sum + (amount > 0 ? amount : 0);
    }, 0),
  );
}

function usdReceivedFromLines(lines: PaymentLine[]): number {
  return roundMoney2(
    lines.reduce((sum, line) => {
      const amount = typeof line.usdAmount === "number" ? line.usdAmount : 0;
      return sum + (amount > 0 ? amount : 0);
    }, 0),
  );
}

function uniqueRates(rates: number[]): number[] {
  const out: number[] = [];
  for (const rate of rates) {
    if (!out.some((existing) => !paymentIntakeRatesDiffer(existing, rate))) out.push(rate);
  }
  return out;
}

export function previewPaymentRateReconciliation(input: {
  orders: PaymentRateReconciliationOrder[];
  includedIds: string[] | null;
  allocatedOrderIds?: string[] | null;
  lines: PaymentLine[];
  intakeRate: number;
  vatRate?: number;
  selectedOrderId?: string | null;
  openDebtUsd: number;
  availableCreditUsd: number;
  isExistingPayment?: boolean;
  savedBaselineTotalUsd?: number;
}): PaymentRateReconciliationPreview {
  const intakeRate = Number(input.intakeRate) || 0;
  const vatRate = input.vatRate ?? DEFAULT_VAT_RATE;
  const associated = selectPaymentIntakeFxOrders({
    orders: input.orders,
    includedIds: input.includedIds,
    allocatedOrderIds: input.allocatedOrderIds,
  });
  const openOrders = associated.filter(
    (order) => paymentRateReconciliationRemainingUsd(order, input.openDebtUsd) > OPEN_DEBT_EPS,
  );
  const orders = openOrders.map((order) => {
    const orderRate = parsePaymentIntakeOrderRate(order.rate);
    return {
      orderId: order.id,
      orderNumber: order.orderNumber?.trim() || "—",
      orderRate,
      intakeRate,
      differs: paymentIntakeRatesDiffer(orderRate, intakeRate),
    };
  });
  const differing = orders.filter((row) => row.differs && row.orderRate != null);
  const distinctRates = uniqueRates(differing.map((row) => row.orderRate!));
  const ilsReceived = ilsReceivedFromLines(input.lines);
  const usdReceived = usdReceivedFromLines(input.lines);
  const usdBefore = calculateTotals(input.lines, intakeRate, vatRate).totalUsd;
  const applyBefore = computePaymentIntakeApplyUsd({
    isExistingPayment: Boolean(input.isExistingPayment),
    formTotalUsd: usdBefore,
    savedBaselineTotalUsd: Number(input.savedBaselineTotalUsd) || 0,
  });
  const netBalanceBefore = projectCustomerNetBalanceUsd({
    openDebtUsd: input.openDebtUsd,
    availableCreditUsd: input.availableCreditUsd,
    applyUsd: applyBefore,
  });

  const mixed = distinctRates.length > 1;
  const canReconcile = (ilsReceived > 0.001 || usdReceived > 0.001) && intakeRate > 0 && differing.length > 0;
  const mode: PaymentRateReconciliationMode = !canReconcile ? "none" : mixed ? "mixed" : "uniform";
  const proposedRate = canReconcile ? intakeRate : null;
  const allocated = allocatePaymentRateReconciliationFifo(openOrders, usdBefore, input.openDebtUsd);
  const plan = planOrderRateSplits({
    orders: openOrders.map((order) => {
      const totalUsd = roundMoney2(order.totalUsd ?? order.remainingUsd ?? input.openDebtUsd);
      const paidUsd = roundMoney2(order.paidUsd ?? 0);
      return {
        id: order.id,
        orderNumber: order.orderNumber?.trim() || order.id,
        totalUsd,
        paidUsd,
        remainingUsd: paymentRateReconciliationRemainingUsd(order, input.openDebtUsd),
        commissionUsd: roundMoney2(order.commissionUsd ?? 0),
        rate: parsePaymentIntakeOrderRate(order.rate) ?? 0,
        rootOrderId: order.rootOrderId,
        splitSequence: order.splitSequence,
      };
    }),
    allocatedUsdByOrderId: allocated,
    paymentRate: intakeRate,
    existingOrderNumbers: input.orders.map((order) => order.orderNumber?.trim() || "").filter(Boolean),
  });

  const usdAfter = canReconcile ? usdBefore : null;
  const differenceUsd = canReconcile ? 0 : null;
  const netBalanceAfter = canReconcile ? netBalanceBefore : null;

  return {
    canReconcile,
    mode,
    orders,
    ilsReceived,
    usdReceived,
    intakeRate,
    proposedRate,
    selectedOrderId: null,
    usdBefore,
    usdAfter,
    differenceUsd,
    netBalanceBefore,
    netBalanceAfter,
    needsOrderSelection: false,
    plan,
  };
}

export function applyPaymentRateReconciliation(input: {
  preview: PaymentRateReconciliationPreview;
  lines: PaymentLine[];
  previousAudit?: PaymentRateReconciliationAudit | null;
  countryCode: string;
}): {
  applied: boolean;
  dollarRate: string;
  lines: PaymentLine[];
  audit: PaymentRateReconciliationAudit | null;
} {
  const lines = input.lines.map((line) => ({ ...line }));
  if (!input.preview.canReconcile || input.preview.proposedRate == null || input.preview.usdAfter == null) {
    return {
      applied: false,
      dollarRate: formatPaymentIntakeDollarRate(input.preview.intakeRate),
      lines,
      audit: input.previousAudit ?? null,
    };
  }
  const adjusted = input.preview.intakeRate;
  if (input.previousAudit && input.preview.plan.actions.length === 0) {
    return {
      applied: false,
      dollarRate: formatPaymentIntakeDollarRate(adjusted),
      lines,
      audit: input.previousAudit,
    };
  }
  const originalIntakeRate = input.previousAudit?.originalIntakeRate ?? input.preview.intakeRate;
  const originalPaymentUsd = input.previousAudit?.originalPaymentUsd ?? input.preview.usdBefore;
  return {
    applied: true,
    dollarRate: formatPaymentIntakeDollarRate(adjusted),
    lines,
    audit: {
      originalIntakeRate,
      adjustedIntakeRate: adjusted,
      orderRates: input.preview.orders
        .filter((row) => row.orderRate != null)
        .map((row) => ({
          orderId: row.orderId,
          orderNumber: row.orderNumber,
          orderRate: row.orderRate!,
        })),
      originalPaymentUsd,
      adjustedPaymentUsd: input.preview.usdAfter,
      differenceBeforeUsd: roundMoney2(input.preview.usdAfter - originalPaymentUsd),
      differenceAfterUsd: 0,
      ilsReceived: input.preview.ilsReceived,
      countryCode: input.countryCode,
      selectedOrderId: input.preview.selectedOrderId,
    },
  };
}

export function paymentRateReconciliationAuditForSave(input: {
  audit: PaymentRateReconciliationAudit | null | undefined;
  savedRate: number;
  savedPaymentUsd: number;
}): PaymentRateReconciliationAudit | null {
  const audit = input.audit;
  if (!audit) return null;
  if (!(audit.originalIntakeRate > 0) || !(audit.adjustedIntakeRate > 0)) return null;
  if (paymentIntakeRatesDiffer(audit.adjustedIntakeRate, input.savedRate)) return null;
  if (Math.abs(roundMoney2(audit.adjustedPaymentUsd) - roundMoney2(input.savedPaymentUsd)) > 0.02) return null;
  if (!(audit.ilsReceived > 0)) return null;
  return audit;
}
