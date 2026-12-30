"use client";

import {
  PAYMENT_ORDER_RATE_BLOCK_ACTION,
  PAYMENT_ORDER_RATE_BLOCK_BODY,
  PAYMENT_ORDER_RATE_BLOCK_TITLE,
  type PaymentOrderRateMismatch,
} from "@/lib/payment-intake-order-rate-match";

export function PaymentIntakeOrderRateMismatchNotice({
  mismatches,
  onOpenOrder,
}: {
  mismatches: PaymentOrderRateMismatch[];
  onOpenOrder: (orderId: string) => void;
}) {
  if (mismatches.length === 0) return null;
  return (
    <div className="payment-rate-mismatch" role="alert">
      <strong>{PAYMENT_ORDER_RATE_BLOCK_TITLE}</strong>
      <p>{PAYMENT_ORDER_RATE_BLOCK_BODY}</p>
      {mismatches.map((row) => (
        <div key={row.orderId} className="payment-rate-mismatch-order">
          <div>
            שער ההזמנה <span dir="ltr">{row.orderRate}</span>
          </div>
          <div>
            שער התשלום <span dir="ltr">{row.paymentRate}</span>
          </div>
          <p>{PAYMENT_ORDER_RATE_BLOCK_ACTION}</p>
          <button type="button" className="payment-rate-mismatch-link" onClick={() => onOpenOrder(row.orderId)}>
            מעבר להזמנה {row.orderNumber}
          </button>
        </div>
      ))}
    </div>
  );
}
