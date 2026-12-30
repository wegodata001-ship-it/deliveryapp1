/**
 * חסימת אי־התאמת שער חלה רק כשיש רכיב תשלום ממשי בשקלים.
 * תשלום בדולרים בלבד אינו דורש התאמת שער. המודול אינו מעדכן שער הזמנה ואינו יוצר הפרש שער.
 */

import { formatPaymentIntakeDollarRate, parsePaymentIntakeDollarRate } from "@/lib/payment-intake-dollar-rate";
import { fxRatesDiffer } from "@/lib/payment-fx-difference";

export const PAYMENT_ORDER_RATE_BLOCK_TITLE = "לא ניתן לבצע קליטת תשלום";
export const PAYMENT_ORDER_RATE_BLOCK_BODY =
  "לא ניתן לבצע תשלום בשקלים מכיוון ששער הדולר בהזמנה אינו תואם לשער הדולר בקליטת התשלום.";
export const PAYMENT_ORDER_RATE_BLOCK_ACTION =
  "יש להיכנס להזמנה ולעדכן את השער לפני ביצוע התשלום.";

const ALLOC_EPS = 0.02;

export type PaymentOrderRateSubject = {
  id: string;
  orderNumber?: string | null;
  rate?: string | number | null;
};

export type PaymentOrderRateMismatch = {
  orderId: string;
  orderNumber: string;
  orderRate: string;
  paymentRate: string;
};

export type PaymentOrderRateGate =
  | { ok: true; mismatches: [] }
  | { ok: false; error: string; mismatches: PaymentOrderRateMismatch[] };

export type PaymentRateCurrencyLine = {
  usdAmount?: unknown;
  ilsAmount?: unknown;
  amount?: unknown;
  currency?: unknown;
  ilsChecks?: Array<{ amount?: unknown }> | null;
};

function rateLabel(raw: string | number | null | undefined): string {
  const parsed = parsePaymentIntakeDollarRate(raw);
  return parsed == null ? "—" : formatPaymentIntakeDollarRate(parsed);
}

function amountIsPositive(raw: unknown): boolean {
  if (typeof raw === "number") return Number.isFinite(raw) && raw > 0;
  if (typeof raw !== "string") return false;
  const n = Number(raw.replace(/,/g, "").trim());
  return Number.isFinite(n) && n > 0;
}

/** רכיב תשלום ממשי בשקלים לפי הסכומים שהוזנו בפועל. */
export function paymentLinesHaveIlsAmount(
  lines: PaymentRateCurrencyLine[] | null | undefined,
): boolean {
  if (!lines?.length) return false;
  for (const line of lines) {
    if (amountIsPositive(line.ilsAmount)) return true;
    if (Array.isArray(line.ilsChecks) && line.ilsChecks.some((check) => amountIsPositive(check?.amount))) {
      return true;
    }
    const currency = String(line.currency ?? "").trim().toUpperCase();
    if (currency === "ILS" && amountIsPositive(line.amount) && !amountIsPositive(line.usdAmount)) {
      return true;
    }
  }
  return false;
}

export function allocatedOrderIdsForRateCheck(
  entries: Array<{ orderId: string; amountUsd: number }>,
): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const entry of entries) {
    const orderId = entry.orderId.trim();
    if (!orderId || seen.has(orderId)) continue;
    if (!(entry.amountUsd > ALLOC_EPS)) continue;
    seen.add(orderId);
    ids.push(orderId);
  }
  return ids;
}

export function findPaymentOrderRateMismatches(params: {
  paymentRate: string | number | null | undefined;
  orders: PaymentOrderRateSubject[];
  allocatedOrderIds: string[];
}): PaymentOrderRateMismatch[] {
  const paymentParsed = parsePaymentIntakeDollarRate(params.paymentRate);
  const paymentRate = rateLabel(params.paymentRate);
  const byId = new Map(params.orders.map((order) => [order.id, order]));
  const seen = new Set<string>();
  const mismatches: PaymentOrderRateMismatch[] = [];

  for (const rawId of params.allocatedOrderIds) {
    const orderId = rawId.trim();
    if (!orderId || seen.has(orderId)) continue;
    seen.add(orderId);
    const order = byId.get(orderId);
    const orderParsed = parsePaymentIntakeDollarRate(order?.rate);
    const differs =
      order == null ||
      orderParsed == null ||
      paymentParsed == null ||
      fxRatesDiffer(orderParsed, paymentParsed);
    if (!differs) continue;
    mismatches.push({
      orderId,
      orderNumber: order?.orderNumber?.trim() || orderId,
      orderRate: rateLabel(order?.rate),
      paymentRate,
    });
  }

  return mismatches;
}

export function formatPaymentOrderRateMismatchMessage(
  mismatches: PaymentOrderRateMismatch[],
): string {
  const blocks = mismatches.map((row) =>
    [
      `שער ההזמנה ${row.orderRate}`,
      `שער התשלום ${row.paymentRate}`,
      PAYMENT_ORDER_RATE_BLOCK_ACTION,
      `מעבר להזמנה ${row.orderNumber}`,
    ].join("\n"),
  );
  return [PAYMENT_ORDER_RATE_BLOCK_TITLE, PAYMENT_ORDER_RATE_BLOCK_BODY, ...blocks].join("\n");
}

export function paymentIntakeOrderRateGate(params: {
  paymentRate: string | number | null | undefined;
  orders: PaymentOrderRateSubject[];
  allocatedOrderIds: string[];
  hasIlsPayment: boolean;
}): PaymentOrderRateGate {
  if (!params.hasIlsPayment) return { ok: true, mismatches: [] };
  const mismatches = findPaymentOrderRateMismatches(params);
  if (mismatches.length === 0) return { ok: true, mismatches: [] };
  return {
    ok: false,
    error: formatPaymentOrderRateMismatchMessage(mismatches),
    mismatches,
  };
}
