/**
 * שער הדולר במסך קליטת תשלום — מקור אמת יחיד לכל הרכיבים, החישובים והשמירה.
 * השער שמופיע בראש המסך קובע המרה, סה״כ, יתרה צפויה והפרשי שער.
 */

export const PAYMENT_INTAKE_RATE_ERROR = "שער דולר חסר או לא תקין";
export const PAYMENT_INTAKE_AMOUNT_ERROR = "יש להוסיף סכום תשלום";

export function parsePaymentIntakeDollarRate(raw: string | number | null | undefined): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw > 0 ? raw : null;
  }
  const text = String(raw ?? "")
    .trim()
    .replace(",", ".");
  if (!text) return null;
  const n = Number(text);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** קלט שער: ספרות ונקודה אחת, עד 4 ספרות אחרי הנקודה. */
export function sanitizePaymentIntakeRateInput(raw: string): string {
  let text = String(raw ?? "")
    .replace(/,/g, ".")
    .replace(/[^\d.]/g, "");
  const dot = text.indexOf(".");
  if (dot >= 0) {
    text = `${text.slice(0, dot + 1)}${text.slice(dot + 1).replace(/\./g, "").slice(0, 4)}`;
  }
  return text;
}

export function formatPaymentIntakeDollarRate(rate: number): string {
  return rate.toFixed(4);
}

/**
 * שער פעיל לטופס: השער שהוקלד/הוצג אם תקין, אחרת שער ברירת המחדל שכבר מופיע למעלה.
 * שער ידני תקין אינו מוחלף בברירת המחדל.
 */
export function resolvePaymentIntakeDollarRate(
  formRate: string | number | null | undefined,
  defaultRate: number,
): number {
  const selected = parsePaymentIntakeDollarRate(formRate);
  if (selected != null) return selected;
  const fallback = parsePaymentIntakeDollarRate(defaultRate);
  return fallback ?? 0;
}

export function paymentIntakeRateForSave(
  formRate: string | number | null | undefined,
  defaultRate: number,
): string {
  const resolved = resolvePaymentIntakeDollarRate(formRate, defaultRate);
  return resolved > 0 ? formatPaymentIntakeDollarRate(resolved) : String(formRate ?? "").trim();
}

export type PaymentIntakeCaptureValidation =
  | { ok: true; rate: number; resetOnly: boolean }
  | { ok: false; error: string; field: "dollarRate" | "amount" };

export function validatePaymentIntakeCapture(params: {
  formRate: string | number | null | undefined;
  defaultRate?: number;
  totalUsd: number;
  allowZeroPaymentForCommissionReset?: boolean;
  eps?: number;
}): PaymentIntakeCaptureValidation {
  const rate = resolvePaymentIntakeDollarRate(params.formRate, params.defaultRate ?? 0);
  if (!(rate > 0)) {
    return { ok: false, error: PAYMENT_INTAKE_RATE_ERROR, field: "dollarRate" };
  }
  const eps = params.eps ?? 0.02;
  const resetOnly = Boolean(params.allowZeroPaymentForCommissionReset) && !(params.totalUsd > eps);
  if (!(params.totalUsd > eps) && !resetOnly) {
    return { ok: false, error: PAYMENT_INTAKE_AMOUNT_ERROR, field: "amount" };
  }
  return { ok: true, rate, resetOnly };
}
