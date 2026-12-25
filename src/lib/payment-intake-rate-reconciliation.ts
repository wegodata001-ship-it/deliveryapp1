/**
 * התאמת שער קליטת תשלום לשער ההזמנה.
 * משנה רק את שער הקליטה ואת שווי השקלים בדולר.
 * סכום השקלים, תשלומי דולר, שערי הזמנה ורכישת מט״ח נשארים כמו שהם.
 */

import { projectCustomerNetBalanceUsd } from "@/lib/customer-account-balances-shared";
import { computePaymentIntakeApplyUsd } from "@/lib/payment-intake-customer-debt";
import {
  parsePaymentIntakeOrderRate,
  paymentIntakeRatesDiffer,
  selectPaymentIntakeFxOrders,
} from "@/lib/payment-intake-fx-detail";
import { formatPaymentIntakeDollarRate } from "@/lib/payment-intake-dollar-rate";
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
};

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
  const orders = associated.map((order) => {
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
  const selected =
    input.selectedOrderId != null
      ? orders.find((row) => row.orderId === input.selectedOrderId && row.orderRate != null) ?? null
      : null;
  const uniformRate = !mixed && distinctRates.length === 1 ? distinctRates[0]! : null;
  const proposedRate = mixed ? (selected?.orderRate ?? null) : uniformRate;
  const canReconcile = ilsReceived > 0.001 && intakeRate > 0 && differing.length > 0;
  const mode: PaymentRateReconciliationMode = !canReconcile ? "none" : mixed ? "mixed" : "uniform";

  let usdAfter: number | null = null;
  let differenceUsd: number | null = null;
  let netBalanceAfter: number | null = null;
  if (canReconcile && proposedRate != null && proposedRate > 0) {
    usdAfter = calculateTotals(input.lines, proposedRate, vatRate).totalUsd;
    differenceUsd = roundMoney2(usdAfter - usdBefore);
    const applyAfter = computePaymentIntakeApplyUsd({
      isExistingPayment: Boolean(input.isExistingPayment),
      formTotalUsd: usdAfter,
      savedBaselineTotalUsd: Number(input.savedBaselineTotalUsd) || 0,
    });
    netBalanceAfter = projectCustomerNetBalanceUsd({
      openDebtUsd: input.openDebtUsd,
      availableCreditUsd: input.availableCreditUsd,
      applyUsd: applyAfter,
    });
  }

  return {
    canReconcile,
    mode,
    orders,
    ilsReceived,
    usdReceived,
    intakeRate,
    proposedRate,
    selectedOrderId: selected?.orderId ?? null,
    usdBefore,
    usdAfter,
    differenceUsd,
    netBalanceBefore,
    netBalanceAfter,
    needsOrderSelection: mode === "mixed" && proposedRate == null,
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
  const adjusted = input.preview.proposedRate;
  if (!paymentIntakeRatesDiffer(input.preview.intakeRate, adjusted) && input.previousAudit) {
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
