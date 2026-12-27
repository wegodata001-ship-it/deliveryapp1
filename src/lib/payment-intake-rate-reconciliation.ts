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
  normalizePaymentLine,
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
  dateYmd?: string | null;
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

export function clampPaymentRateReconciliationAllocations(
  orders: PaymentRateReconciliationOrder[],
  paymentUsd: number,
  overrides?: Record<string, number> | null,
  openDebtUsd = 0,
): Map<string, number> {
  if (!overrides) return allocatePaymentRateReconciliationFifo(orders, paymentUsd, openDebtUsd);
  const allocated = new Map<string, number>();
  let paymentLeft = roundMoney2(Math.max(0, paymentUsd));
  for (const order of orders) {
    const remaining = paymentRateReconciliationRemainingUsd(order, openDebtUsd);
    if (remaining <= OPEN_DEBT_EPS) continue;
    const requested = roundMoney2(Math.max(0, Number(overrides[order.id]) || 0));
    const take = roundMoney2(Math.min(requested, remaining, paymentLeft));
    if (take > OPEN_DEBT_EPS) allocated.set(order.id, take);
    paymentLeft = roundMoney2(Math.max(0, paymentLeft - take));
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

export type PaymentRateReconciliationAllocation = {
  orderId: string;
  amountUsd: number;
};

export type PaymentRateReconciliationPreview = {
  canReconcile: boolean;
  canConfirm: boolean;
  blockReason: string | null;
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
  allocations: PaymentRateReconciliationAllocation[];
  allocatedUsd: number;
  ilsValueIsReceipt: boolean;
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
  usdReceived?: number;
  countryCode: string;
  selectedOrderId: string | null;
  allocations?: PaymentRateReconciliationAllocation[];
};

function receivedAmount(raw: unknown): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function ilsReceivedFromLines(lines: PaymentLine[]): number {
  return roundMoney2(
    lines.reduce((sum, line) => {
      const normalized = normalizePaymentLine(line);
      return sum + receivedAmount(normalized.ilsAmount);
    }, 0),
  );
}

function usdReceivedFromLines(lines: PaymentLine[]): number {
  return roundMoney2(
    lines.reduce((sum, line) => {
      const normalized = normalizePaymentLine(line);
      return sum + receivedAmount(normalized.usdAmount);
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

function allocationList(allocated: Map<string, number>): PaymentRateReconciliationAllocation[] {
  return [...allocated.entries()]
    .filter(([, amountUsd]) => amountUsd > OPEN_DEBT_EPS)
    .map(([orderId, amountUsd]) => ({ orderId, amountUsd: roundMoney2(amountUsd) }));
}

export function paymentRateReconciliationBlockReason(input: {
  paymentUsd: number;
  ilsReceived: number;
  usdReceived: number;
  intakeRate: number;
  openOrderCount: number;
  differingCount: number;
  allocatedUsd: number;
  actionCount: number;
}): string | null {
  if (!(input.intakeRate > 0)) return "יש להזין שער קליטה תקין";
  if (!(input.paymentUsd > OPEN_DEBT_EPS || input.ilsReceived > OPEN_DEBT_EPS || input.usdReceived > OPEN_DEBT_EPS)) {
    return "יש להזין סכום תשלום לפני התאמת השער";
  }
  if (!(input.openOrderCount > 0)) return "אין הזמנות עם חוב פתוח להתאמת שער";
  if (!(input.differingCount > 0)) return "שערי ההזמנות הפתוחות תואמים לשער הקליטה";
  if (!(input.allocatedUsd > OPEN_DEBT_EPS)) return "אין סכום מוקצה להזמנה עם חוב פתוח";
  if (!(input.actionCount > 0)) return "ההקצאה הנוכחית אינה משנה שער של הזמנה פתוחה";
  return null;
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
  allocationOverrides?: Record<string, number> | null;
}): PaymentRateReconciliationPreview {
  const intakeRate = Number(input.intakeRate) || 0;
  const vatRate = input.vatRate ?? DEFAULT_VAT_RATE;
  const associated = selectPaymentIntakeFxOrders({
    orders: input.orders,
    includedIds: input.includedIds,
    allocatedOrderIds: input.allocatedOrderIds,
  });
  const openOrders = associated
    .filter((order) => paymentRateReconciliationRemainingUsd(order, input.openDebtUsd) > OPEN_DEBT_EPS)
    .slice()
    .sort((a, b) => {
      const dateCmp = String(a.dateYmd ?? "").localeCompare(String(b.dateYmd ?? ""));
      if (dateCmp !== 0) return dateCmp;
      return String(a.orderNumber ?? "").localeCompare(String(b.orderNumber ?? ""));
    });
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
  const paymentReceived = usdBefore > OPEN_DEBT_EPS || ilsReceived > OPEN_DEBT_EPS || usdReceived > OPEN_DEBT_EPS;
  const canReconcile = paymentReceived && intakeRate > 0 && differing.length > 0;
  const mode: PaymentRateReconciliationMode = !canReconcile ? "none" : mixed ? "mixed" : "uniform";
  const proposedRate = canReconcile ? intakeRate : null;
  const allocated = clampPaymentRateReconciliationAllocations(
    openOrders,
    usdBefore,
    input.allocationOverrides,
    input.openDebtUsd,
  );
  const allocations = allocationList(allocated);
  const allocatedUsd = roundMoney2(allocations.reduce((sum, row) => sum + row.amountUsd, 0));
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

  const blockReason = paymentRateReconciliationBlockReason({
    paymentUsd: usdBefore,
    ilsReceived,
    usdReceived,
    intakeRate,
    openOrderCount: openOrders.length,
    differingCount: differing.length,
    allocatedUsd,
    actionCount: plan.actions.length,
  });
  const canConfirm = canReconcile && blockReason == null && plan.actions.length > 0;
  const usdAfter = canReconcile ? usdBefore : null;
  const differenceUsd = canReconcile ? 0 : null;
  const netBalanceAfter = canReconcile ? netBalanceBefore : null;

  return {
    canReconcile,
    canConfirm,
    blockReason,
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
    allocations,
    allocatedUsd,
    ilsValueIsReceipt: ilsReceived > OPEN_DEBT_EPS,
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
  if (!input.preview.canConfirm || input.preview.proposedRate == null || input.preview.usdAfter == null) {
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
      usdReceived: input.preview.usdReceived,
      countryCode: input.countryCode,
      selectedOrderId: input.preview.selectedOrderId,
      allocations: input.preview.allocations,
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
  const receivedIls = Number(audit.ilsReceived) || 0;
  const receivedUsd = Number(audit.usdReceived) || 0;
  const paymentUsd = Number(audit.adjustedPaymentUsd) || 0;
  if (!(receivedIls > 0 || receivedUsd > 0 || paymentUsd > 0)) return null;
  return audit;
}
