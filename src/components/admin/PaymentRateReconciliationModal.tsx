"use client";

import { formatCustomerNetBalanceUsd } from "@/lib/customer-account-balances-shared";
import { formatMoneyRate, formatUsdDisplay } from "@/lib/money-format";
import type { PaymentRateReconciliationPreview } from "@/lib/payment-intake-rate-reconciliation";

function moneyIls(n: number): string {
  return `₪${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function PaymentRateReconciliationModal({
  open,
  preview,
  onSelectOrder,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  preview: PaymentRateReconciliationPreview;
  onSelectOrder: (orderId: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;
  const primary = preview.orders.find((row) => row.differs) ?? preview.orders[0] ?? null;
  const canConfirm = preview.canReconcile && preview.proposedRate != null && preview.usdAfter != null;

  return (
    <div className="payment-rate-reconcile-backdrop" role="presentation" onClick={onCancel}>
      <div
        className="payment-rate-reconcile-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="payment-rate-reconcile-title"
        dir="rtl"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="payment-rate-reconcile-modal__head">
          <strong id="payment-rate-reconcile-title">התאמת שער דולר</strong>
          <button type="button" className="payment-rate-reconcile-modal__close" onClick={onCancel} aria-label="סגור">
            ×
          </button>
        </header>
        <dl className="payment-rate-reconcile-modal__grid">
          <div>
            <dt>מספר הזמנה</dt>
            <dd dir="ltr">{preview.mode === "mixed" ? "מספר הזמנות" : primary?.orderNumber ?? "—"}</dd>
          </div>
          <div>
            <dt>שער ההזמנה המקורי</dt>
            <dd dir="ltr">{primary?.orderRate != null ? formatMoneyRate(primary.orderRate) : "—"}</dd>
          </div>
          <div>
            <dt>שער קליטת התשלום הנוכחי</dt>
            <dd dir="ltr">{formatMoneyRate(preview.intakeRate)}</dd>
          </div>
          <div>
            <dt>סכום השקלים שהתקבל</dt>
            <dd dir="ltr">{moneyIls(preview.ilsReceived)}</dd>
          </div>
          <div>
            <dt>שווי התשלום בדולר לפני התאמה</dt>
            <dd dir="ltr">{formatUsdDisplay(preview.usdBefore)}</dd>
          </div>
          <div>
            <dt>שער מוצע לאחר התאמה</dt>
            <dd dir="ltr">{preview.proposedRate != null ? formatMoneyRate(preview.proposedRate) : "בחרו הזמנה"}</dd>
          </div>
          <div>
            <dt>שווי התשלום בדולר לאחר התאמה</dt>
            <dd dir="ltr">{preview.usdAfter != null ? formatUsdDisplay(preview.usdAfter) : "—"}</dd>
          </div>
          <div>
            <dt>הפרש כספי</dt>
            <dd dir="ltr">{preview.differenceUsd != null ? formatUsdDisplay(preview.differenceUsd) : "—"}</dd>
          </div>
          <div>
            <dt>יתרת הלקוח הצפויה לאחר השינוי</dt>
            <dd dir="ltr">
              {preview.netBalanceAfter != null ? formatCustomerNetBalanceUsd(preview.netBalanceAfter) : "—"}
            </dd>
          </div>
        </dl>
        {preview.orders.length > 0 ? (
          <div className="payment-rate-reconcile-modal__orders">
            <table>
              <thead>
                <tr>
                  {preview.mode === "mixed" ? <th>בחירה</th> : null}
                  <th>הזמנה</th>
                  <th>שער הזמנה</th>
                  <th>שער קליטה</th>
                </tr>
              </thead>
              <tbody>
                {preview.orders.map((row) => (
                  <tr key={row.orderId}>
                    {preview.mode === "mixed" ? (
                      <td>
                        <input
                          type="radio"
                          name="payment-rate-reconcile-order"
                          checked={preview.selectedOrderId === row.orderId}
                          onChange={() => onSelectOrder(row.orderId)}
                          disabled={row.orderRate == null}
                        />
                      </td>
                    ) : null}
                    <td dir="ltr">{row.orderNumber}</td>
                    <td dir="ltr">{row.orderRate != null ? formatMoneyRate(row.orderRate) : "—"}</td>
                    <td dir="ltr">{formatMoneyRate(row.intakeRate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {preview.mode === "mixed" ? (
              <p>לכל הזמנה שער נפרד. יש לבחור שער הזמנה לפני האישור.</p>
            ) : null}
          </div>
        ) : null}
        <footer className="payment-rate-reconcile-modal__actions">
          <button type="button" className="payment-rate-reconcile-modal__confirm" disabled={!canConfirm} onClick={onConfirm}>
            אשר התאמת שער
          </button>
          <button type="button" className="payment-rate-reconcile-modal__cancel" onClick={onCancel}>
            ביטול
          </button>
        </footer>
      </div>
    </div>
  );
}
