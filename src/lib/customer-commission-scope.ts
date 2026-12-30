/**
 * סינון עמלות לפי מדינה ולפי הזמנה מבוטלת.
 * עמלה עצמאית בלי הזמנה נשארת בספר המדינה של הלקוח.
 */
import type { OrderSourceCountry, Prisma } from "@prisma/client";
import { requireExplicitCountryScope } from "@/lib/country-data-scope";

export function commissionCountryScope(sourceCountry: OrderSourceCountry | string | null | undefined) {
  return requireExplicitCountryScope(sourceCountry);
}

export function commissionFeeCountryWhere(
  sourceCountry: OrderSourceCountry | string,
): Prisma.PaymentAdjustmentFeeWhereInput {
  const scope = commissionCountryScope(sourceCountry);
  return {
    OR: [
      {
        order: {
          deletedAt: null,
          countryCode: scope.workCountry,
          sourceCountry: scope.sourceCountry,
        },
      },
      { payment: { countryCode: scope.workCountry } },
      {
        orderId: null,
        paymentId: null,
        customer: { countryCode: scope.workCountry },
      },
    ],
  };
}

export function feeBelongsToCancelledOrder(orderStatus: string | null | undefined): boolean {
  return (orderStatus ?? "").trim().toUpperCase() === "CANCELLED";
}

/** תאריך עסקי של שינוי עמלה: תאריך התשלום אם יש, אחרת מועד הרישום. */
export function commissionFeeBusinessDateWhere(scope: {
  from?: Date | null;
  to?: Date | null;
}): Prisma.PaymentAdjustmentFeeWhereInput {
  if (!scope.from && !scope.to) return {};
  const range = {
    ...(scope.from ? { gte: scope.from } : {}),
    ...(scope.to ? { lte: scope.to } : {}),
  };
  return {
    OR: [
      { paymentId: { not: null }, payment: { paymentDate: range } },
      { paymentId: null, createdAt: range },
      { paymentId: { not: null }, payment: { paymentDate: null }, createdAt: range },
    ],
  };
}
