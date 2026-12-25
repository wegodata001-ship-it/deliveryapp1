import type { OrderSourceCountry, Prisma } from "@prisma/client";
import {
  DEFAULT_WORK_COUNTRY,
  normalizeWorkCountryCode,
  orderSourceCountryFromWorkCountry,
  resolveWorkCountryFromSearchParams,
  type WorkCountryCode,
} from "@/lib/work-country";

export type CountryScope = {
  workCountry: WorkCountryCode;
  sourceCountry: OrderSourceCountry;
};

export function resolveCountryScope(
  sp: URLSearchParams | Record<string, string | string[] | undefined>,
): CountryScope {
  const workCountry = resolveWorkCountryFromSearchParams(sp);
  return {
    workCountry,
    sourceCountry: orderSourceCountryFromWorkCountry(workCountry),
  };
}

export const COUNTRY_SCOPE_REQUIRED_ERROR = "יש לבחור מדינה תקינה לפני פעולה פיננסית";

export class CountryScopeError extends Error {
  constructor(message = COUNTRY_SCOPE_REQUIRED_ERROR) {
    super(message);
    this.name = "CountryScopeError";
  }
}

export function resolveCountryScopeFromCode(
  workCountry: WorkCountryCode | string | null | undefined,
): CountryScope {
  const wc = normalizeWorkCountryCode(workCountry != null ? String(workCountry) : null) ?? DEFAULT_WORK_COUNTRY;
  return {
    workCountry: wc,
    sourceCountry: orderSourceCountryFromWorkCountry(wc),
  };
}

/** Financial operations: missing or invalid country stops the action. */
export function requireExplicitCountryScope(
  workCountry: WorkCountryCode | string | null | undefined,
): CountryScope {
  const wc = normalizeWorkCountryCode(workCountry != null ? String(workCountry) : null);
  if (!wc) throw new CountryScopeError();
  return {
    workCountry: wc,
    sourceCountry: orderSourceCountryFromWorkCountry(wc),
  };
}

export function tryExplicitCountryScope(
  workCountry: WorkCountryCode | string | null | undefined,
): CountryScope | null {
  const wc = normalizeWorkCountryCode(workCountry != null ? String(workCountry) : null);
  if (!wc) return null;
  return {
    workCountry: wc,
    sourceCountry: orderSourceCountryFromWorkCountry(wc),
  };
}

/** סינון הזמנות — אין ערבוב בין מדינות */
export function orderWhereForCountryScope(scope: CountryScope): Prisma.OrderWhereInput {
  return {
    countryCode: scope.workCountry,
    sourceCountry: scope.sourceCountry,
  };
}

export function paymentWhereForCountryScope(scope: CountryScope): Prisma.PaymentWhereInput {
  return { countryCode: scope.workCountry };
}

/** לקוח — סביבת עבודה (TR / CN / AE) */
export function customerWhereForCountryScope(scope: CountryScope): Prisma.CustomerWhereInput {
  return { countryCode: scope.workCountry };
}

export function mergeOrderWhere(
  base: Prisma.OrderWhereInput,
  scope: CountryScope,
): Prisma.OrderWhereInput {
  const countryPart = orderWhereForCountryScope(scope);
  if (base.AND) {
    const and = Array.isArray(base.AND) ? base.AND : [base.AND];
    return { ...base, AND: [...and, countryPart] };
  }
  return { ...base, ...countryPart };
}

export function mergePaymentWhere(
  base: Prisma.PaymentWhereInput,
  scope: CountryScope,
): Prisma.PaymentWhereInput {
  const countryPart = paymentWhereForCountryScope(scope);
  if (base.AND) {
    const and = Array.isArray(base.AND) ? base.AND : [base.AND];
    return { ...base, AND: [...and, countryPart] };
  }
  return { ...base, ...countryPart };
}

export function mergeCustomerWhere(
  base: Prisma.CustomerWhereInput,
  scope: CountryScope,
): Prisma.CustomerWhereInput {
  const countryPart = customerWhereForCountryScope(scope);
  if (base.AND) {
    const and = Array.isArray(base.AND) ? base.AND : [base.AND];
    return { ...base, AND: [...and, countryPart] };
  }
  return { ...base, ...countryPart };
}

/** CashWeekFlow / CashDailyDrawerCount / CashCount — scope by work country + week */
export function cashWeekFlowWhere(scope: CountryScope, weekCode: string): Prisma.CashWeekFlowWhereUniqueInput {
  return {
    countryCode_weekCode: {
      countryCode: scope.workCountry,
      weekCode: weekCode.trim(),
    },
  };
}

export function cashWeekFlowRowWhere(
  scope: CountryScope,
  weekCode: string,
): Pick<Prisma.CashWeekFlowWhereInput, "countryCode" | "weekCode"> {
  return { countryCode: scope.workCountry, weekCode: weekCode.trim() };
}

export function cashDrawerCountWhere(
  scope: CountryScope,
  weekCode: string,
): Prisma.CashDailyDrawerCountWhereInput {
  return { countryCode: scope.workCountry, weekCode: weekCode.trim() };
}

export function cashExpenseWhereForCountryScope(
  scope: CountryScope,
): Pick<Prisma.CashExpenseWhereInput, "countryCode"> {
  return { countryCode: scope.workCountry };
}

/** Server write guard — reject cross-country payloads */
export function assertWriteCountryScope(
  active: WorkCountryCode,
  requested: WorkCountryCode | string | null | undefined,
): void {
  const req = normalizeWorkCountryCode(requested != null ? String(requested) : null);
  if (req && req !== active) {
    throw new Error(`פעולה לא שייכת למדינה הפעילה (${active}, התקבל ${req})`);
  }
}

export function resolveWorkCountryParam(
  workCountry: WorkCountryCode | string | null | undefined,
): WorkCountryCode {
  return requireExplicitCountryScope(workCountry).workCountry;
}

export function countryCacheKey(
  scope: CountryScope,
  ...parts: Array<string | number | null | undefined>
): string {
  return [scope.workCountry, ...parts.map((part) => String(part ?? "").trim()).filter(Boolean)].join(":");
}

export function recordWorkCountry(
  record: { countryCode?: string | null; sourceCountry?: string | null } | null | undefined,
): WorkCountryCode | null {
  if (!record) return null;
  return (
    normalizeWorkCountryCode(record.countryCode) ??
    normalizeWorkCountryCode(record.sourceCountry)
  );
}

export function recordMatchesCountryScope(
  record: { countryCode?: string | null; sourceCountry?: string | null } | null | undefined,
  scope: CountryScope,
): boolean {
  const country = recordWorkCountry(record);
  if (!country) return false;
  if (country !== scope.workCountry) return false;
  const source = record?.sourceCountry?.trim();
  if (source && normalizeWorkCountryCode(source) && normalizeWorkCountryCode(source) !== scope.workCountry) {
    return false;
  }
  return true;
}

export function assertRecordCountryScope(
  record: { countryCode?: string | null; sourceCountry?: string | null } | null | undefined,
  scope: CountryScope,
  label = "הרשומה",
): void {
  if (!recordMatchesCountryScope(record, scope)) {
    throw new CountryScopeError(`${label} אינה שייכת למדינה הפעילה (${scope.workCountry})`);
  }
}

export function assertSameCountryAllocation(
  paymentCountry: WorkCountryCode | string | null | undefined,
  orderCountry: WorkCountryCode | string | null | undefined,
): void {
  const payment = requireExplicitCountryScope(paymentCountry);
  const order = normalizeWorkCountryCode(orderCountry != null ? String(orderCountry) : null);
  if (!order || order !== payment.workCountry) {
    throw new CountryScopeError("לא ניתן להקצות תשלום להזמנה במדינה אחרת");
  }
}

export function classifyCountryAssignment<T extends { countryCode?: string | null; sourceCountry?: string | null }>(
  rows: T[],
): { scoped: T[]; unscoped: T[] } {
  const scoped: T[] = [];
  const unscoped: T[] = [];
  for (const row of rows) {
    if (recordWorkCountry(row)) scoped.push(row);
    else unscoped.push(row);
  }
  return { scoped, unscoped };
}

export function isStaleCountryResponse(
  requestedCountry: WorkCountryCode | string | null | undefined,
  activeCountry: WorkCountryCode | string | null | undefined,
): boolean {
  const requested = normalizeWorkCountryCode(requestedCountry != null ? String(requestedCountry) : null);
  const active = normalizeWorkCountryCode(activeCountry != null ? String(activeCountry) : null);
  return !requested || !active || requested !== active;
}

export function countryScopeErrorMessage(error: unknown): string | null {
  if (error instanceof CountryScopeError) return error.message;
  if (error instanceof Error && error.message === COUNTRY_SCOPE_REQUIRED_ERROR) return error.message;
  return null;
}
