/**
 * תצוגת פירוט שערי דולר בקליטת תשלום.
 * זיהוי ההפרש משתמש באותה השוואת שערים כמו דוח הפרשי שער מט״ח.
 * אינו משנה חישובי כסף, שערי הזמנה או יתרות.
 */

import {
  FX_INTAKE_ORDER_LABEL,
  FX_RATE_EPS,
  fxRateDiff,
  fxRatesDiffer,
} from "@/lib/payment-fx-difference";

export const PAYMENT_INTAKE_FX_RATE_EPS = FX_RATE_EPS;

export type PaymentIntakeFxDetailOrder = {
  id: string;
  orderNumber: string | null;
  dateYmd: string;
  rate: string;
};

export type PaymentIntakeFxOrderRow = {
  orderId: string;
  orderNumber: string;
  orderDateYmd: string;
  orderRate: number | null;
  intakeRate: number;
  rateDiff: number | null;
};

export type PaymentIntakeFxDetailView =
  | {
      kind: "orders";
      hasRateDifference: boolean;
      intakeRate: number;
      rows: PaymentIntakeFxOrderRow[];
    }
  | {
      kind: "intake";
      hasRateDifference: boolean;
      actionType: typeof FX_INTAKE_ORDER_LABEL;
      intakeDateYmd: string;
      intakeRate: number;
      referenceRate: number | null;
      rateDiff: number | null;
      amountUsd: number;
    };

export function parsePaymentIntakeOrderRate(rate: string | null | undefined): number | null {
  const n = Number(String(rate ?? "").replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function paymentIntakeRatesDiffer(orderRate: number | null, intakeRate: number): boolean {
  return fxRatesDiffer(orderRate, intakeRate);
}

export function selectPaymentIntakeFxOrders<T extends { id: string }>(params: {
  orders: T[];
  includedIds: string[] | null;
  allocatedOrderIds?: string[] | null;
}): T[] {
  if (params.includedIds && params.includedIds.length > 0) {
    const selected = new Set(params.includedIds);
    return params.orders.filter((order) => selected.has(order.id));
  }
  if (params.allocatedOrderIds && params.allocatedOrderIds.length > 0) {
    const allocated = new Set(params.allocatedOrderIds);
    return params.orders.filter((order) => allocated.has(order.id));
  }
  return params.orders;
}

export function buildPaymentIntakeFxDetail(params: {
  orders: PaymentIntakeFxDetailOrder[];
  includedIds: string[] | null;
  allocatedOrderIds?: string[] | null;
  intakeRate: number;
  defaultRate?: number | null;
  intakeDateYmd: string;
  amountUsd: number;
}): PaymentIntakeFxDetailView {
  const intakeRate = Number(params.intakeRate) || 0;
  const associated = selectPaymentIntakeFxOrders({
    orders: params.orders,
    includedIds: params.includedIds,
    allocatedOrderIds: params.allocatedOrderIds,
  });

  if (associated.length === 0) {
    const referenceRate = parsePaymentIntakeOrderRate(
      params.defaultRate != null ? String(params.defaultRate) : null,
    );
    const rateDiff =
      referenceRate != null && intakeRate > 0 ? fxRateDiff(intakeRate, referenceRate) : null;
    return {
      kind: "intake",
      hasRateDifference: paymentIntakeRatesDiffer(referenceRate, intakeRate),
      actionType: FX_INTAKE_ORDER_LABEL,
      intakeDateYmd: params.intakeDateYmd,
      intakeRate,
      referenceRate,
      rateDiff,
      amountUsd: Number(params.amountUsd) || 0,
    };
  }

  const rows = associated.map((order) => {
    const orderRate = parsePaymentIntakeOrderRate(order.rate);
    const rateDiff =
      orderRate != null && intakeRate > 0 ? fxRateDiff(intakeRate, orderRate) : null;
    return {
      orderId: order.id,
      orderNumber: order.orderNumber?.trim() || "—",
      orderDateYmd: order.dateYmd?.trim() || "—",
      orderRate,
      intakeRate,
      rateDiff,
    };
  });

  return {
    kind: "orders",
    hasRateDifference: rows.some((row) => paymentIntakeRatesDiffer(row.orderRate, intakeRate)),
    intakeRate,
    rows,
  };
}
