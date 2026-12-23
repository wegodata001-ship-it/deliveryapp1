/**
 * כללי מטבע לאמצעי תשלום.
 * דולר: מזומן והעברה בנקאית בלבד.
 * אשראי וצ׳קים: שקלים בלבד.
 */

import { paymentMethodRequiresIlsOnly } from "@/lib/payment-updated";

export const USD_CREDIT_OR_CHECK_ERROR = "אשראי וצ׳קים מותרים בשקלים בלבד";

export function paymentMethodAllowedForCurrency(
  method: string | null | undefined,
  currency: string | null | undefined,
): boolean {
  const cur = (currency ?? "").trim().toUpperCase();
  if (cur !== "USD") return true;
  return !paymentMethodRequiresIlsOnly(method);
}

export function paymentMethodCurrencyError(
  method: string | null | undefined,
  currency: string | null | undefined,
): string | null {
  return paymentMethodAllowedForCurrency(method, currency) ? null : USD_CREDIT_OR_CHECK_ERROR;
}

export function firstPaymentMethodCurrencyError(
  rows: Array<{ method?: string | null; paymentMethod?: string | null; currency?: string | null }>,
): string | null {
  for (const row of rows) {
    const err = paymentMethodCurrencyError(row.method ?? row.paymentMethod, row.currency);
    if (err) return err;
  }
  return null;
}

export function firstUsdCreditOrCheckLineError(
  lines: Array<{
    paymentMethod?: string | null;
    usdPaymentMethod?: string | null;
    usdAmount?: number | string | null;
  }>,
): string | null {
  for (const line of lines) {
    const usd = Number(line.usdAmount);
    if (!Number.isFinite(usd) || usd <= 0.001) continue;
    const err = paymentMethodCurrencyError(line.usdPaymentMethod ?? line.paymentMethod, "USD");
    if (err) return err;
  }
  return null;
}
