/**
 * ולידציית שמירה אחרי התאמה אוטומטית —
 * מיישמת את החלוקה המעודכנת לפני אכיפת אמצעי התשלום.
 */

import { classifyMethodIntakeGate } from "@/lib/cash-control-intake-breakdown";
import type { EnteredBucketUsd } from "@/lib/payment-breakdown-shared";
import type { PaymentIntakeOrderRow } from "@/lib/payment-intake";
import {
  applyIntentOrderChangesToIntakeOrders,
  intentsFromDraftPaymentLines,
  PAYMENT_INTENT_ALREADY_MATCHED_ERROR,
  planPaymentIntentAdjustments,
  type PaymentIntentLine,
} from "@/lib/payment-method-payment-intent";
import type { PaymentLineVatMode } from "@/lib/payment-updated";

export function isPaymentIntentAlreadyMatchedError(error: string | null | undefined): boolean {
  return (error ?? "").trim() === PAYMENT_INTENT_ALREADY_MATCHED_ERROR;
}

/**
 * מחזיר הזמנות לחלוקה שאחרי התאמה.
 * אם האמצעים כבר תואמים — משאיר את ההזמנות כפי שהן (בלי כתיבה כפולה).
 * תכנון לא תקין משאיר את המקור, והוולידציה הפיננסית ממשיכה לחסום אי־התאמה אמיתית.
 */
export function resolveIntakeOrdersAfterAutoAdjustIntents(params: {
  orders: PaymentIntakeOrderRow[];
  intents: PaymentIntentLine[] | null | undefined;
  exchangeRate?: number | null;
  customerOpenDebtUsd: number;
}): PaymentIntakeOrderRow[] {
  const intents = (params.intents ?? []).filter(
    (intent) => Number(intent.amountNative) > 0 && String(intent.method ?? "").trim(),
  );
  if (intents.length === 0) return params.orders;
  const plan = planPaymentIntentAdjustments({
    orders: params.orders,
    intents,
    exchangeRate: params.exchangeRate,
    customerOpenDebtUsd: params.customerOpenDebtUsd,
  });
  if (!plan.ok) return params.orders;
  if (plan.orderChanges.length === 0) return params.orders;
  return applyIntentOrderChangesToIntakeOrders(params.orders, plan.orderChanges, params.exchangeRate);
}

/**
 * תשלום יתר עם חריגת אמצעי: מתאים רק את סכום סגירת החוב.
 * העודף נשאר מחוץ לחלוקת ההזמנות. תשלום חלקי עם חריגה נשאר חסום עד התאמה מפורשת.
 */
export function overpaymentDebtCloseAutoAdjustIntents(params: {
  orders: PaymentIntakeOrderRow[];
  includedOrderIds: string[] | null;
  enteredByBucket: EnteredBucketUsd[];
  totalPaymentUsd: number;
  paymentLines: Array<{
    usdAmount?: number | "" | null;
    ilsAmount?: number | "" | null;
    usdPaymentMethod?: string | null;
    ilsPaymentMethod?: string | null;
    paymentMethod?: string | null;
    vatMode?: PaymentLineVatMode | null;
  }>;
  exchangeRate?: number | null;
  customerOpenDebtUsd: number;
}): PaymentIntentLine[] | null {
  const gate = classifyMethodIntakeGate({
    orders: params.orders,
    includedOrderIds: params.includedOrderIds,
    enteredByBucket: params.enteredByBucket,
    totalPaymentUsd: params.totalPaymentUsd,
  });
  if (gate.kind !== "METHOD_DEVIATION") return null;
  if (params.totalPaymentUsd + 0.02 < params.customerOpenDebtUsd) return null;
  const intents = intentsFromDraftPaymentLines(params.paymentLines);
  if (intents.length === 0) return null;
  const after = resolveIntakeOrdersAfterAutoAdjustIntents({
    orders: params.orders,
    intents,
    exchangeRate: params.exchangeRate,
    customerOpenDebtUsd: params.customerOpenDebtUsd,
  });
  const nextGate = classifyMethodIntakeGate({
    orders: after,
    includedOrderIds: params.includedOrderIds,
    enteredByBucket: params.enteredByBucket,
    totalPaymentUsd: params.totalPaymentUsd,
  });
  if (nextGate.kind === "METHOD_DEVIATION" || nextGate.kind === "DEBT_TRANSFER") return null;
  return intents;
}
