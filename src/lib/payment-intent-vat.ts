import type { PaymentBalanceCurrency } from "@/lib/payment-method-captured-balances";
import { paymentMethodBucketKey } from "@/lib/payment-breakdown-shared";
import {
  paymentMethodAllowsVatMode,
  type PaymentLineVatMode,
} from "@/lib/payment-updated";

export const PAYMENT_INTENT_ILS_VAT_RATE = 0.18;

function roundMoney2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export type PaymentIntentDeduction = {
  currency: PaymentBalanceCurrency;
  /** הסכום שהלקוח מוסר — כולל מע"מ כשמדובר ב-ILS */
  grossNative: number;
  /** מע"מ שנוטרל; תמיד 0 עבור USD */
  vatIls: number;
  /** סכום לפני מע"מ ב-ILS; זהה ל-grossNative עבור USD */
  netNative: number;
  /** הסכום שמותר לקזז מחוב הלקוח */
  amountUsd: number | null;
};

/** מצב מע״מ האפקטיבי להתאמה: מזומן/אחר פטורים; אשראי/צ׳ק/העברה לפי בחירת השורה, ובלי בחירה — כולל מע״מ. */
export function effectivePaymentIntentVatMode(
  method: string | null | undefined,
  vatMode?: PaymentLineVatMode | null,
): PaymentLineVatMode {
  const key = paymentMethodBucketKey(String(method ?? "").trim());
  if (!paymentMethodAllowsVatMode(key)) {
    return "EXEMPT";
  }
  if (vatMode === "BEFORE_VAT" || vatMode === "INCLUDING_VAT" || vatMode === "EXEMPT") {
    return vatMode;
  }
  return "INCLUDING_VAT";
}

/** מוציא 18% מע"מ מתוך מחיר ILS הכולל מע"מ: gross / 1.18. */
export function extractIncludedVatIls(grossIlsRaw: number): {
  grossIls: number;
  netIls: number;
  vatIls: number;
} {
  const grossIls = roundMoney2(Math.max(0, Number(grossIlsRaw) || 0));
  const netIls = roundMoney2(grossIls / (1 + PAYMENT_INTENT_ILS_VAT_RATE));
  const vatIls = roundMoney2(grossIls - netIls);
  return { grossIls, netIls, vatIls };
}

/**
 * SSOT לחישוב הסכום לקיזוז בהתאמה אוטומטית — אותם כללי המרה כמו קליטת תשלום.
 * העברה בנקאית, אשראי וצ׳ק ב-ILS: נטרול מע"מ כשהמצב כולל מע״מ, ואז חלוקה בשער.
 * מזומן ואחר ב-ILS: הסכום שהוקלד חלקי השער, בלי נטרול מע"מ.
 * USD: ללא נטרול מע"מ.
 * בלי method נשמרת התנהגות העברה בנקאית לתאימות בדיקות ישנות.
 */
export function calculatePaymentIntentDeduction(params: {
  amountNative: number;
  currency: PaymentBalanceCurrency;
  exchangeRate?: number | null;
  method?: string | null;
  vatMode?: PaymentLineVatMode | null;
}): PaymentIntentDeduction {
  const currency: PaymentBalanceCurrency = params.currency === "ILS" ? "ILS" : "USD";
  const grossNative = roundMoney2(Math.max(0, Number(params.amountNative) || 0));

  if (currency === "USD") {
    return {
      currency,
      grossNative,
      vatIls: 0,
      netNative: grossNative,
      amountUsd: grossNative,
    };
  }

  const method = (params.method ?? "BANK_TRANSFER").trim() || "BANK_TRANSFER";
  const cloakVat =
    params.vatMode === "EXEMPT" || params.vatMode === "BEFORE_VAT"
      ? false
      : params.vatMode === "INCLUDING_VAT"
        ? true
        : paymentMethodAllowsVatMode(paymentMethodBucketKey(method));
  const rate = Number(params.exchangeRate);
  if (!cloakVat) {
    return {
      currency,
      grossNative,
      vatIls: 0,
      netNative: grossNative,
      amountUsd: Number.isFinite(rate) && rate > 0 ? roundMoney2(grossNative / rate) : null,
    };
  }

  const { netIls, vatIls } = extractIncludedVatIls(grossNative);
  return {
    currency,
    grossNative,
    vatIls,
    netNative: netIls,
    amountUsd: Number.isFinite(rate) && rate > 0 ? roundMoney2(netIls / rate) : null,
  };
}

export type IlsBreakdownNativeRow = {
  method: string;
  currency: string;
  native: number;
};

function ilsBreakdownRowUsd(params: {
  row: IlsBreakdownNativeRow;
  rate: number;
  nativeIncludesVat: boolean;
}): number {
  const native = roundMoney2(Math.max(0, Number(params.row.native) || 0));
  if (!(params.rate > 0) || native <= 0) return 0;
  if (String(params.row.currency).toUpperCase() !== "ILS") return native;
  return (
    calculatePaymentIntentDeduction({
      amountNative: native,
      currency: "ILS",
      exchangeRate: params.rate,
      method: params.row.method,
      vatMode: params.nativeIncludesVat ? "INCLUDING_VAT" : "EXEMPT",
    }).amountUsd ?? 0
  );
}

/** שורת ILS של העברה/אשראי/צ׳ק יכולה להישמר כנטו או כברוטו כולל מע״מ. בוחרים לפי סכום ההזמנה. */
export function ilsBreakdownNativeIncludesVat(params: {
  rows: IlsBreakdownNativeRow[];
  rate: number;
  orderUsd: number;
}): boolean {
  const rate = Number(params.rate);
  const orderUsd = roundMoney2(Math.max(0, Number(params.orderUsd) || 0));
  if (!(rate > 0) || !(orderUsd > 0) || params.rows.length === 0) return false;
  const hasVatCapableIls = params.rows.some(
    (row) =>
      String(row.currency).toUpperCase() === "ILS" &&
      paymentMethodAllowsVatMode(paymentMethodBucketKey(row.method)) &&
      Number(row.native) > 0,
  );
  if (!hasVatCapableIls) return false;
  const sum = (nativeIncludesVat: boolean) =>
    roundMoney2(
      params.rows.reduce(
        (total, row) => total + ilsBreakdownRowUsd({ row, rate, nativeIncludesVat }),
        0,
      ),
    );
  const asNet = sum(false);
  const asGross = sum(true);
  return Math.abs(asGross - orderUsd) + 0.001 < Math.abs(asNet - orderUsd);
}

export function convertIlsBreakdownNativeToUsd(params: {
  native: number;
  rate: number;
  method: string;
  nativeIncludesVat: boolean;
}): number {
  return ilsBreakdownRowUsd({
    row: { method: params.method, currency: "ILS", native: params.native },
    rate: params.rate,
    nativeIncludesVat: params.nativeIncludesVat,
  });
}
