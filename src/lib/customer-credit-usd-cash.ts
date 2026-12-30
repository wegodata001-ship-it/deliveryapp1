/**
 * יתרת זכות מנוהלת כמזומן דולר.
 * מקור התקבול האמיתי נשאר על קליטת ה-STANDARD / methodAllocations,
 * ואינו משנה את שורת הזכות ואינו יוצר תקבול נוסף.
 */
import { PaymentMethod } from "@prisma/client";

export const CUSTOMER_CREDIT_USD_CASH_METHOD = PaymentMethod.CASH;

export function customerCreditUsdCashPaymentFields(): {
  currency: "USD";
  sourceCurrency: "USD";
  amountIls: null;
  paymentMethod: typeof PaymentMethod.CASH;
  usdPaymentMethod: typeof PaymentMethod.CASH;
  ilsPaymentMethod: null;
} {
  return {
    currency: "USD",
    sourceCurrency: "USD",
    amountIls: null,
    paymentMethod: PaymentMethod.CASH,
    usdPaymentMethod: PaymentMethod.CASH,
    ilsPaymentMethod: null,
  };
}

export function customerCreditSourceReceiptNote(params: {
  originalMethod?: string | null;
  originalUsdMethod?: string | null;
  originalIlsMethod?: string | null;
  excessByMethod?: string | null;
}): string {
  const methods = [
    params.originalUsdMethod,
    params.originalIlsMethod,
    params.originalMethod,
  ]
    .map((value) => String(value ?? "").trim())
    .filter(Boolean);
  const unique = [...new Set(methods)];
  const source = unique.length > 0 ? unique.join(" · ") : "לא ידוע";
  const excess = params.excessByMethod?.trim();
  return excess
    ? `מקור תקבול: ${source} · עודף לפי אמצעי: ${excess}`
    : `מקור תקבול: ${source}`;
}
