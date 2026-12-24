import { CASH_EXPENSE_AMOUNT_ERROR, CASH_EXPENSE_AMOUNT_INVALID_ERROR, parseSignedCashExpenseAmount } from "@/lib/cash-control-movement";
import { normalizeWorkCountryCode, type WorkCountryCode } from "@/lib/work-country";
import type { CashCurrency } from "@/app/admin/cash-control/constants";
import type { CashExpensePaymentMethod } from "@/lib/cash-expense-payment-method";

export const CASH_EXPENSE_DESCRIPTION_ERROR = "יש להזין תיאור הוצאה";
export const CASH_EXPENSE_COUNTRY_ERROR = "לא ניתן לשייך את ההוצאה לסביבת העבודה הנוכחית";
export const CASH_EXPENSE_CURRENCY_ERROR = "לא ניתן לשייך מטבע לקופה באופן חד-משמעי";
export const CASH_EXPENSE_CASH_ERROR = "לא ניתן לשייך את ההוצאה לקופה באופן חד-משמעי";

export type QuickCashExpenseAssignment = {
  workCountry: WorkCountryCode;
  currency: CashCurrency;
  paymentMethod: CashExpensePaymentMethod;
};

export function validateQuickCashExpenseDescription(raw: string | null | undefined): string | null {
  return raw?.trim() ? null : CASH_EXPENSE_DESCRIPTION_ERROR;
}

export function validateQuickCashExpenseAmount(raw: string | null | undefined): string | null {
  const amount = parseSignedCashExpenseAmount(raw);
  if (amount === null) return CASH_EXPENSE_AMOUNT_INVALID_ERROR;
  if (amount === 0) return CASH_EXPENSE_AMOUNT_ERROR;
  return null;
}

export function resolveQuickCashExpenseCountry(
  urlCountry: string | null | undefined,
  storedCountry?: string | null,
): WorkCountryCode | null {
  const urlRaw = urlCountry?.trim() ?? "";
  if (urlRaw) return normalizeWorkCountryCode(urlRaw);
  return normalizeWorkCountryCode(storedCountry);
}

export function resolveQuickCashExpenseCurrency(
  raw: string | null | undefined,
): CashCurrency | null {
  const value = (raw ?? "").trim().toUpperCase();
  if (value === "USD" || value === "$") return "USD";
  if (value === "ILS" || value === "NIS" || value === "₪") return "ILS";
  return null;
}

export function resolveQuickCashExpensePaymentMethod(
  raw: string | null | undefined,
): CashExpensePaymentMethod | null {
  const value = (raw ?? "").trim().toUpperCase();
  if (
    value === "CASH" ||
    value === "CREDIT_CARD" ||
    value === "CHECK" ||
    value === "BANK_TRANSFER" ||
    value === "OTHER"
  ) {
    return value;
  }
  return null;
}

/**
 * שיוך הוצאה מהירה: מדינה מהמסך הנוכחי, קופה = מזומן,
 * מטבע מהמסך אם צוין, אחרת שקל כפי שמנגנון ההזנה הקיים פותח הוצאה חדשה.
 */
export function resolveQuickCashExpenseAssignment(input: {
  urlCountry?: string | null;
  storedCountry?: string | null;
  urlCurrency?: string | null;
  urlPaymentMethod?: string | null;
}): { ok: true; assignment: QuickCashExpenseAssignment } | { ok: false; error: string } {
  const workCountry = resolveQuickCashExpenseCountry(input.urlCountry, input.storedCountry);
  if (!workCountry) return { ok: false, error: CASH_EXPENSE_COUNTRY_ERROR };

  const explicitCurrency = resolveQuickCashExpenseCurrency(input.urlCurrency);
  const currency = explicitCurrency ?? (input.urlCurrency?.trim() ? null : "ILS");
  if (!currency) return { ok: false, error: CASH_EXPENSE_CURRENCY_ERROR };

  const explicitMethod = resolveQuickCashExpensePaymentMethod(input.urlPaymentMethod);
  const paymentMethod = explicitMethod ?? (input.urlPaymentMethod?.trim() ? null : "CASH");
  if (!paymentMethod) return { ok: false, error: CASH_EXPENSE_CASH_ERROR };

  return {
    ok: true,
    assignment: { workCountry, currency, paymentMethod },
  };
}
