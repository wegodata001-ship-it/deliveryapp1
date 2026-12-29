/**
 * Soft-refresh of the shared payment-intake orders source (and open-debt balances).
 * Used after order edit / manual refresh so the main table and planned-methods
 * modal stay on the same `orders` snapshot — without remounting the intake form.
 */

import { fetchPaymentIntakeSnapshotClient } from "@/lib/payment-intake-client";
import type { PaymentIntakeOrderRow } from "@/lib/payment-intake";

export type SoftRefreshPaymentIntakeOrdersResult =
  | {
      ok: true;
      orders: PaymentIntakeOrderRow[];
      customerBalanceUsd: string;
      openDebtSignedUsd: number;
      internalSignedUsd: string;
      commissionBalanceUsd: number;
      creditBalanceUsd?: number;
      totalOrdersBeforeCommissionUsd?: number;
      totalOrdersUsd?: number;
      totalPaymentsUsd?: number;
      totalWithdrawalsUsd?: number;
    }
  | { ok: false; error: string };

/**
 * One network refresh for the shared orders entity.
 * Caller applies `orders` (+ balances) to the single React source of truth.
 */
export async function softRefreshPaymentIntakeOrders(params: {
  customerId: string;
  weekCode: string | null;
  workCountry: string;
}): Promise<SoftRefreshPaymentIntakeOrdersResult> {
  const cid = params.customerId.trim();
  if (!cid) return { ok: false, error: "חסר לקוח" };

  const snapshot = await fetchPaymentIntakeSnapshotClient(cid, params.weekCode, params.workCountry, {
    forceNetwork: true,
  });
  if (!snapshot.ok) return { ok: false, error: snapshot.error };

  return {
    ok: true,
    orders: snapshot.orders,
    customerBalanceUsd: snapshot.customerBalanceUsd,
    openDebtSignedUsd: snapshot.openDebtSignedUsd,
    internalSignedUsd: snapshot.internalSignedUsd,
    commissionBalanceUsd: snapshot.commissionBalanceUsd,
    creditBalanceUsd: snapshot.creditBalanceUsd,
    totalOrdersBeforeCommissionUsd: snapshot.totalOrdersBeforeCommissionUsd,
    totalOrdersUsd: snapshot.totalOrdersUsd,
    totalPaymentsUsd: snapshot.totalPaymentsUsd,
    totalWithdrawalsUsd: snapshot.totalWithdrawalsUsd,
  };
}
