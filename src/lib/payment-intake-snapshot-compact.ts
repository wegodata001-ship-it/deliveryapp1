import type { PaymentIntakeOrderRow } from "@/lib/payment-intake";

export type CompactPaymentIntakeOrderRow = Omit<
  PaymentIntakeOrderRow,
  "breakdown" | "actualMethods" | "paymentPlan" | "hasMethodDeviation" | "isComposite" | "commissionHasAdjustments"
> &
  Partial<
    Pick<
      PaymentIntakeOrderRow,
      "breakdown" | "actualMethods" | "paymentPlan" | "hasMethodDeviation" | "isComposite" | "commissionHasAdjustments"
    >
  >;

export function compactPaymentIntakeOrders(orders: PaymentIntakeOrderRow[]): CompactPaymentIntakeOrderRow[] {
  return orders.map((row) => {
    const out: CompactPaymentIntakeOrderRow = { ...row };
    if (!row.breakdown.length) delete out.breakdown;
    if (!row.actualMethods.length) delete out.actualMethods;
    if (!row.paymentPlan) delete out.paymentPlan;
    if (!row.hasMethodDeviation) delete out.hasMethodDeviation;
    if (!row.isComposite) delete out.isComposite;
    if (!row.commissionHasAdjustments) delete out.commissionHasAdjustments;
    return out;
  });
}

export function restorePaymentIntakeOrders(
  orders: Array<Partial<PaymentIntakeOrderRow> & Pick<PaymentIntakeOrderRow, "id">>,
): PaymentIntakeOrderRow[] {
  return orders.map((row) => ({
    ...(row as PaymentIntakeOrderRow),
    breakdown: row.breakdown ?? [],
    actualMethods: row.actualMethods ?? [],
    paymentPlan: row.paymentPlan ?? null,
    hasMethodDeviation: row.hasMethodDeviation === true,
    isComposite: row.isComposite === true,
    commissionHasAdjustments: row.commissionHasAdjustments === true,
  }));
}
