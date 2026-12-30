"use client";

import type { CustomerLedgerRow } from "@/app/admin/capture/actions";
import { buildLedgerRowDetailView } from "@/lib/ledger-row-detail";
import { LedgerPaymentDetailBlock } from "@/components/admin/LedgerPaymentDetailBlock";

type Props = {
  row: CustomerLedgerRow | null;
  onClose: () => void;
  onOpenPayment?: (paymentId: string) => void;
  onOpenOrder?: (orderId: string) => void;
};

export function LedgerRowDetailModal({ row, onClose, onOpenPayment, onOpenOrder }: Props) {
  if (!row) return null;
  const view = buildLedgerRowDetailView(row);
  const paymentDetail = row.kind === "PAYMENT" ? row.paymentDetail : undefined;
  const paymentCancelled = row.isPaymentCancelled === true || paymentDetail?.isCancelled === true;

  return (
    <div className="adm-mini-modal-layer" role="presentation" onClick={onClose}>
      <div
        className={`adm-mini-modal ledger-row-detail-modal${paymentDetail ? " ledger-row-detail-modal--payment" : ""}${paymentCancelled ? " ledger-row-detail-modal--cancelled" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={paymentDetail ? (paymentCancelled ? "פרטי תשלום מבוטל" : "פרטי תשלום") : view.title}
        onClick={(e) => e.stopPropagation()}
        dir="rtl"
      >
        <div className="ledger-row-detail-modal__head">
          <h3 className="adm-mini-modal-title">
            {paymentDetail ? (paymentCancelled ? "פרטי תשלום מבוטל" : "פרטי תשלום") : view.title}
          </h3>
          <button type="button" className="adm-btn adm-btn--ghost adm-btn--dense" onClick={onClose}>
            סגור
          </button>
        </div>
        {paymentDetail ? (
          <LedgerPaymentDetailBlock detail={paymentDetail} dateYmd={row.dateYmd} />
        ) : view.fields.length === 0 ? (
          <p className="adm-win-meta">אין פירוט נוסף לתנועה זו.</p>
        ) : (
          <dl className="ledger-row-detail-modal__list">
            {view.fields.map((field) => (
              <div key={`${field.label}:${field.value}`} className="ledger-row-detail-modal__row">
                <dt>{field.label}</dt>
                <dd dir="auto">{field.value}</dd>
              </div>
            ))}
          </dl>
        )}
        <div className="adm-mini-modal-actions">
          {view.openPaymentId && onOpenPayment ? (
            <button
              type="button"
              className="adm-btn adm-btn--ghost"
              onClick={() => onOpenPayment(view.openPaymentId!)}
            >
              {paymentCancelled ? "צפה בתשלום" : "פתח תשלום"}
            </button>
          ) : null}
          {view.openOrderId && onOpenOrder ? (
            <button
              type="button"
              className="adm-btn adm-btn--ghost"
              onClick={() => onOpenOrder(view.openOrderId!)}
            >
              פתח הזמנה
            </button>
          ) : null}
          <button type="button" className="adm-btn adm-btn--primary" onClick={onClose}>
            סגור
          </button>
        </div>
      </div>
    </div>
  );
}
