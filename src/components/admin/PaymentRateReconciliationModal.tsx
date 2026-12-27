"use client";

import { formatMoneyRate, formatUsdDisplay } from "@/lib/money-format";
import type { PaymentRateReconciliationPreview } from "@/lib/payment-intake-rate-reconciliation";
import type { RateSplitOrderPlan } from "@/lib/payment-intake-rate-split";

function moneyIls(n: number): string {
  return `₪${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function allocationValue(preview: PaymentRateReconciliationPreview, orderId: string): number {
  return preview.allocations.find((row) => row.orderId === orderId)?.amountUsd ?? 0;
}

function OrderAllocationField({
  orderId,
  remainingUsd,
  value,
  onAllocationChange,
}: {
  orderId: string;
  remainingUsd: number;
  value: number;
  onAllocationChange?: (orderId: string, amountUsd: number) => void;
}) {
  return (
    <label className="payment-rate-reconcile-modal__alloc">
      <span>הקצאה</span>
      <input
        type="number"
        min={0}
        max={remainingUsd}
        step="0.01"
        dir="ltr"
        value={Number.isFinite(value) ? value : 0}
        onChange={(event) => onAllocationChange?.(orderId, Number(event.target.value))}
      />
    </label>
  );
}

function SplitCard({
  order,
  preview,
  onAllocationChange,
}: {
  order: RateSplitOrderPlan;
  preview: PaymentRateReconciliationPreview;
  onAllocationChange?: (orderId: string, amountUsd: number) => void;
}) {
  const original = order.after.find((row) => row.kind === "original") ?? order.after[0];
  const split = order.after.find((row) => row.kind === "split");
  return (
    <article className="payment-rate-reconcile-modal__card">
      <header className="payment-rate-reconcile-modal__card-head">
        <strong dir="ltr">{order.before.orderNumber}</strong>
        <span dir="ltr">{formatUsdDisplay(order.before.amountUsd)}</span>
        <span dir="ltr">{formatMoneyRate(order.before.rate)}</span>
        <span dir="ltr">חוב {formatUsdDisplay(order.before.remainingUsd)}</span>
        <OrderAllocationField
          orderId={order.orderId}
          remainingUsd={order.before.remainingUsd}
          value={allocationValue(preview, order.orderId)}
          onAllocationChange={onAllocationChange}
        />
      </header>
      {order.action === "update-rate" ? (
        <p className="payment-rate-reconcile-modal__updated">
          שער ההזמנה יעודכן ל־{formatMoneyRate(preview.intakeRate)} בלי פיצול
        </p>
      ) : null}
      {order.action === "split" && original && split ? (
        <div className="payment-rate-reconcile-modal__split">
          <div className="payment-rate-reconcile-modal__arrows" aria-hidden="true">
            <span>↓</span>
            <span>↓</span>
          </div>
          <div className="payment-rate-reconcile-modal__parts">
            <div>
              <small>יתרה בשער המקורי</small>
              <strong dir="ltr">{original.orderNumber}</strong>
              <span dir="ltr">{formatUsdDisplay(original.amountUsd)}</span>
              <span dir="ltr">{formatMoneyRate(original.rate)}</span>
              <span dir="ltr">שווי {moneyIls(original.ilsValue)}</span>
            </div>
            <div className="payment-rate-reconcile-modal__part--new">
              <small>סכום מותאם בשער הקליטה</small>
              <strong dir="ltr">{split.orderNumber}</strong>
              <span dir="ltr">{formatUsdDisplay(split.amountUsd)}</span>
              <span dir="ltr">{formatMoneyRate(split.rate)}</span>
              <span dir="ltr">שווי {moneyIls(split.ilsValue)}</span>
            </div>
          </div>
        </div>
      ) : null}
    </article>
  );
}

export function PaymentRateReconciliationModal({
  open,
  preview,
  onConfirm,
  onCancel,
  onAllocationChange,
  onResetFifo,
}: {
  open: boolean;
  preview: PaymentRateReconciliationPreview;
  onSelectOrder?: (orderId: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
  onAllocationChange?: (orderId: string, amountUsd: number) => void;
  onResetFifo?: () => void;
}) {
  if (!open) return null;
  const changed = preview.plan.orders.filter((order) => order.action !== "none");
  const unchanged = preview.plan.orders.filter((order) => order.action === "none");
  const canConfirm = preview.canConfirm;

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
            <dt>שער קליטת תשלום</dt>
            <dd dir="ltr">{formatMoneyRate(preview.intakeRate)}</dd>
          </div>
          <div>
            <dt>סכום התשלום</dt>
            <dd dir="ltr">{formatUsdDisplay(preview.usdBefore)}</dd>
          </div>
          <div>
            <dt>דולר שהתקבל</dt>
            <dd dir="ltr">{formatUsdDisplay(preview.usdReceived)}</dd>
          </div>
          <div>
            <dt>שקל שהתקבל</dt>
            <dd dir="ltr">{moneyIls(preview.ilsReceived)}</dd>
          </div>
          <div>
            <dt>סכום מותאם</dt>
            <dd dir="ltr">{formatUsdDisplay(preview.allocatedUsd)}</dd>
          </div>
        </dl>
        {!preview.ilsValueIsReceipt && preview.usdReceived > 0.001 ? (
          <p className="payment-rate-reconcile-modal__note">
            התשלום התקבל בדולרים. השווי בשקלים הוא ערך ההזמנה ואינו תקבול בפועל בשקלים.
          </p>
        ) : null}
        {preview.blockReason ? (
          <p className="payment-rate-reconcile-modal__block" role="status">
            {preview.blockReason}
          </p>
        ) : preview.plan.message ? (
          <p className="payment-rate-reconcile-modal__note">{preview.plan.message}</p>
        ) : null}
        <div className="payment-rate-reconcile-modal__toolbar">
          <button type="button" className="payment-rate-reconcile-modal__fifo" onClick={onResetFifo}>
            הקצאה אוטומטית לפי FIFO
          </button>
        </div>
        <div className="payment-rate-reconcile-modal__cards">
          {changed.map((order) => (
            <SplitCard
              key={order.orderId}
              order={order}
              preview={preview}
              onAllocationChange={onAllocationChange}
            />
          ))}
          {unchanged.map((order) => (
            <div key={order.orderId} className="payment-rate-reconcile-modal__short">
              <span dir="ltr">{order.orderNumber}</span>
              <span dir="ltr">חוב {formatUsdDisplay(order.before.remainingUsd)}</span>
              <span>ללא שינוי</span>
              <OrderAllocationField
                orderId={order.orderId}
                remainingUsd={order.before.remainingUsd}
                value={allocationValue(preview, order.orderId)}
                onAllocationChange={onAllocationChange}
              />
            </div>
          ))}
        </div>
        <footer className="payment-rate-reconcile-modal__actions">
          <button
            type="button"
            className="payment-rate-reconcile-modal__confirm"
            disabled={!canConfirm}
            onClick={onConfirm}
          >
            אשר התאמה
          </button>
          <button type="button" className="payment-rate-reconcile-modal__cancel" onClick={onCancel}>
            ביטול
          </button>
        </footer>
      </div>
    </div>
  );
}
