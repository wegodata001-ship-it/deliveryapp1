"use client";

import { formatMoneyRate, formatUsdDisplay } from "@/lib/money-format";
import type { PaymentRateReconciliationPreview } from "@/lib/payment-intake-rate-reconciliation";

function moneyIls(n: number): string {
  return `₪${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function PaymentRateReconciliationModal({
  open,
  preview,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  preview: PaymentRateReconciliationPreview;
  onSelectOrder?: (orderId: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;
  const primary = preview.orders.find((row) => row.differs) ?? preview.orders[0] ?? null;
  const planOrder = preview.plan.orders.find((row) => row.action !== "none") ?? preview.plan.orders[0] ?? null;
  const splitOrderNumber =
    preview.plan.orders.flatMap((order) => order.after).find((row) => row.kind === "split")?.orderNumber ?? "—";
  const canConfirm = preview.canReconcile && preview.plan.actions.length > 0;
  const splitUsd = preview.plan.actions.reduce(
    (sum, action) => sum + (action.kind === "split" ? action.splitAmountUsd : action.kind === "update-rate" ? action.amountUsd : 0),
    0,
  );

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
            <dt>מספר הזמנה מקורי</dt>
            <dd dir="ltr">{preview.orders.length > 1 ? "מספר הזמנות" : primary?.orderNumber ?? "—"}</dd>
          </div>
          <div>
            <dt>מספר הזמנה לאחר פיצול</dt>
            <dd dir="ltr">{preview.plan.requiresSplit ? splitOrderNumber : primary?.orderNumber ?? "—"}</dd>
          </div>
          <div>
            <dt>סכום ההזמנה</dt>
            <dd dir="ltr">{planOrder ? formatUsdDisplay(planOrder.before.amountUsd) : "—"}</dd>
          </div>
          <div>
            <dt>חוב פתוח</dt>
            <dd dir="ltr">{planOrder ? formatUsdDisplay(planOrder.before.remainingUsd) : "—"}</dd>
          </div>
          <div>
            <dt>שער הזמנה</dt>
            <dd dir="ltr">{primary?.orderRate != null ? formatMoneyRate(primary.orderRate) : "—"}</dd>
          </div>
          <div>
            <dt>שער קליטת תשלום</dt>
            <dd dir="ltr">{formatMoneyRate(preview.intakeRate)}</dd>
          </div>
          <div>
            <dt>סכום לתשלום</dt>
            <dd dir="ltr">{formatUsdDisplay(preview.usdBefore)}</dd>
          </div>
          <div>
            <dt>סכום שמיועד לפיצול</dt>
            <dd dir="ltr">{formatUsdDisplay(splitUsd)}</dd>
          </div>
        </dl>
        {preview.plan.message ? <p>{preview.plan.message}</p> : null}
        <div className="payment-rate-reconcile-modal__orders">
          <table>
            <thead>
              <tr>
                <th>מצב</th>
                <th>מספר הזמנה מקורי</th>
                <th>מספר לאחר פיצול</th>
                <th>סכום בדולר</th>
                <th>שער דולר</th>
                <th>שווי בשקלים</th>
                <th>סכום שמוקצה לתשלום</th>
                <th>יתרה פתוחה</th>
              </tr>
            </thead>
            <tbody>
              {preview.plan.orders.flatMap((order) => [
                <tr key={`${order.orderId}-before`}>
                  <td>לפני</td>
                  <td dir="ltr">{order.before.originalOrderNumber}</td>
                  <td dir="ltr">{order.before.orderNumber}</td>
                  <td dir="ltr">{formatUsdDisplay(order.before.amountUsd)}</td>
                  <td dir="ltr">{formatMoneyRate(order.before.rate)}</td>
                  <td dir="ltr">{moneyIls(order.before.ilsValue)}</td>
                  <td dir="ltr">{formatUsdDisplay(order.before.paymentUsd)}</td>
                  <td dir="ltr">{formatUsdDisplay(order.before.remainingUsd)}</td>
                </tr>,
                ...order.after.map((row) => {
                  const isNew = row.kind === "split" || Math.abs(row.rate - order.before.rate) > 0.0001;
                  return (
                    <tr
                      key={`${order.orderId}-${row.orderNumber}-after`}
                      className={isNew ? "payment-rate-reconcile-modal__row--new" : undefined}
                    >
                      <td>אחרי</td>
                      <td dir="ltr">{row.originalOrderNumber}</td>
                      <td dir="ltr">{row.kind === "split" ? row.orderNumber : "—"}</td>
                      <td dir="ltr">{formatUsdDisplay(row.amountUsd)}</td>
                      <td
                        dir="ltr"
                        className={isNew ? "payment-rate-reconcile-modal__rate--new" : undefined}
                      >
                        {formatMoneyRate(row.rate)}
                      </td>
                      <td dir="ltr">{moneyIls(row.ilsValue)}</td>
                      <td dir="ltr">{formatUsdDisplay(row.paymentUsd)}</td>
                      <td dir="ltr">{formatUsdDisplay(row.remainingUsd)}</td>
                    </tr>
                  );
                }),
              ])}
            </tbody>
          </table>
        </div>
        <footer className="payment-rate-reconcile-modal__actions">
          <button type="button" className="payment-rate-reconcile-modal__confirm" disabled={!canConfirm} onClick={onConfirm}>
            אשר התאמה ופיצול
          </button>
          <button type="button" className="payment-rate-reconcile-modal__cancel" onClick={onCancel}>
            ביטול
          </button>
        </footer>
      </div>
    </div>
  );
}
