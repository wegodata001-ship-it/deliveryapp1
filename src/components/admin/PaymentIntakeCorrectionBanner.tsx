"use client";

import type { IntakeSaveDeviationRow } from "@/lib/cash-control-intake-breakdown";

type ButtonProps = {
  visible: boolean;
  onOpen: () => void;
};

type PopupProps = {
  open: boolean;
  rows: IntakeSaveDeviationRow[];
  canAutoAdjust: boolean;
  onClose: () => void;
  onAutoAdjust: () => void;
};

export function PaymentIntakeCorrectionAlertButton({ visible, onOpen }: ButtonProps) {
  if (!visible) return null;
  return (
    <button
      type="button"
      className="payment-balance-summary__fix-btn"
      onClick={onOpen}
      title="תיקון חלוקת אמצעי תשלום"
    >
      ⚠ תיקון אמצעי תשלום
    </button>
  );
}

export function PaymentIntakeCorrectionPopup({
  open,
  rows,
  canAutoAdjust,
  onClose,
  onAutoAdjust,
}: PopupProps) {
  if (!open || rows.length === 0) return null;

  return (
    <div className="payment-intake-correction-popup" dir="rtl" role="presentation">
      <button
        type="button"
        className="payment-intake-correction-popup__backdrop"
        aria-label="סגור"
        onClick={onClose}
      />
      <div
        className="payment-intake-correction-popup__panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="payment-intake-correction-title"
      >
        <div className="payment-intake-correction-popup__head">
          <h3 id="payment-intake-correction-title">תיקון חלוקת אמצעי תשלום</h3>
          <button type="button" className="payment-intake-correction-popup__close" onClick={onClose} aria-label="סגור">
            ×
          </button>
        </div>
        <div className="payment-intake-correction-popup__table-wrap">
          <table className="payment-intake-correction-popup__table">
            <thead>
              <tr>
                <th>אמצעי תשלום</th>
                <th>סכום שהוגדר</th>
                <th>סכום שנקלט בפועל</th>
                <th>הפרש</th>
                <th>פירוט התיקון הנדרש</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td>{row.typeLabel}</td>
                  <td dir="ltr">{row.plannedDisplay}</td>
                  <td dir="ltr">{row.receivedDisplay}</td>
                  <td dir="ltr">{row.diffDisplay}</td>
                  <td>{row.statusLabel}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="payment-intake-correction-popup__foot">
          <button type="button" className="adm-btn" onClick={onClose}>
            סגור
          </button>
          {canAutoAdjust ? (
            <button type="button" className="adm-btn adm-btn--primary" onClick={onAutoAdjust}>
              התאמה אוטומטית
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
