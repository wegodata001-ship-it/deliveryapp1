/**
 * ולידציית שמירה אחרי התאמה אוטומטית —
 * מיישמת את החלוקה המעודכנת לפני אכיפת אמצעי התשלום.
 */

import type { EnteredBucketUsd } from "@/lib/payment-breakdown-shared";
import type { PaymentIntakeOrderRow } from "@/lib/payment-intake";
import {
  applyIntentOrderChangesToIntakeOrders,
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
 * חריגת אמצעי אינה נסגרת אוטומטית כשהתשלום מכסה את החוב או יוצר עודף.
 * התאמת אמצעים נעשית רק אחרי אישור מפורש במסך ההתאמה.
 */
export function overpaymentDebtCloseAutoAdjustIntents(_params: {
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
  return null;
}
