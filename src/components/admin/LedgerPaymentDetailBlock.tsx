"use client";

import {
  formatLedgerPaymentMethodAmount,
  ledgerPaymentMethodDisplayLines,
  type LedgerPaymentDetail,
} from "@/lib/ledger-payment-detail";
import { formatLedgerPaymentTotalUsd } from "@/lib/ledger-payment-display";
import { formatUsdDisplay, parseMoneyStringOrZero } from "@/lib/money-format";
import { LedgerPaymentMethodBadge } from "@/components/admin/LedgerPaymentMethodBadge";

type Props = {
  detail: LedgerPaymentDetail;
  dateYmd?: string;
  onOpenCommissionOrder?: (orderId: string, orderNumber: string) => void;
};

function displayDate(ymd: string | undefined): string | null {
  const m = (ymd ?? "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return ymd?.trim() || null;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export function LedgerPaymentDetailBlock({ detail, dateYmd, onOpenCommissionOrder }: Props) {
  const methodLines = ledgerPaymentMethodDisplayLines(detail);
  const debtClosed = parseMoneyStringOrZero(detail.debtClosedUsd ?? "0");
  const creditSurplus = parseMoneyStringOrZero(detail.creditSurplusUsd ?? "0");
  const capturedOn = displayDate(dateYmd);
  const cancelledOn = displayDate(detail.cancelledAtYmd ?? undefined);
  const isCancelled = detail.isCancelled === true;

  return (
    <div
      className={`adm-ledger-payment-detail${isCancelled ? " adm-ledger-payment-detail--cancelled" : ""}`}
      dir="rtl"
    >
      {isCancelled ? (
        <div className="adm-ledger-payment-detail-cancelled-banner" role="status">
          <span className="adm-ledger-payment-detail-cancelled-badge">מבוטל</span>
          <span>תשלום מבוטל — קריאה בלבד</span>
        </div>
      ) : null}
      <div className="adm-ledger-payment-detail-head">
        <div>
          <div className="adm-ledger-payment-detail-kicker">פרטי תשלום</div>
          <span className="adm-ledger-payment-detail-code" dir="ltr">
            {detail.paymentCode}
          </span>
          {isCancelled ? (
            <div className="adm-ledger-payment-detail-status">סטטוס: מבוטל</div>
          ) : null}
        </div>
        {capturedOn ? (
          <div className="adm-ledger-payment-detail-captured">
            <span>תאריך ביצוע</span>
            <strong dir="ltr">{capturedOn}</strong>
          </div>
        ) : null}
      </div>
      {isCancelled && (cancelledOn || detail.cancelReason) ? (
        <div className="adm-ledger-payment-detail-cancel-meta">
          {cancelledOn ? (
            <div>
              <span>תאריך ביטול</span>
              <strong dir="ltr">{cancelledOn}</strong>
            </div>
          ) : null}
          {detail.cancelReason ? (
            <div>
              <span>סיבת ביטול</span>
              <strong>{detail.cancelReason}</strong>
            </div>
          ) : null}
        </div>
      ) : null}

      <section className="adm-ledger-payment-detail-section">
        <h4 className="adm-ledger-payment-detail-section-title">פירוט אמצעי תשלום</h4>
        {methodLines.length > 0 ? (
          <ul className="adm-ledger-payment-detail-methods">
            {methodLines.map((line, idx) => {
              const amount = formatLedgerPaymentMethodAmount(line, detail.exchangeRate);
              return (
                <li key={`${line.method}-${line.label}-${idx}`} className="adm-ledger-payment-detail-method">
                  <LedgerPaymentMethodBadge method={line.method} label={line.label} />
                  <span className="adm-ledger-payment-detail-method-amount" dir="ltr">
                    <strong>{amount.native}</strong>
                    {amount.usdEquivalent ? (
                      <span className="adm-ledger-payment-detail-method-fx">
                        {amount.usdEquivalent}
                        {amount.rateLabel ? ` · שער ${amount.rateLabel}` : ""}
                      </span>
                    ) : null}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="adm-ledger-payment-detail-empty">אין פירוט אמצעי תשלום שמור</p>
        )}
      </section>

      <div className="adm-ledger-payment-detail-total-row">
        <span>{isCancelled ? "סכום מקורי" : "סה״כ תשלום"}</span>
        <strong dir="ltr">{formatLedgerPaymentTotalUsd(detail.totalUsd)}</strong>
      </div>

      <div className="adm-ledger-payment-detail-alloc">
        <div>
          <span>סכום שהוקצה לחוב</span>
          <strong dir="ltr">{formatUsdDisplay(debtClosed)}</strong>
        </div>
        {creditSurplus > 0.005 ? (
          <div className="adm-ledger-payment-detail-credit">
            <span>יתרת זכות שנוצרה</span>
            <strong dir="ltr">+{formatUsdDisplay(creditSurplus).replace(/^\$\s?/, "$")}</strong>
          </div>
        ) : null}
      </div>

      {(detail.commissionFees?.length ?? 0) > 0 ? (
        <section className="adm-ledger-payment-detail-section">
          <h4 className="adm-ledger-payment-detail-section-title">עמלות</h4>
          <ul className="adm-ledger-payment-detail-list">
            {detail.commissionFees!.map((fee, idx) => (
              <li key={`${fee.orderId ?? "fee"}-${idx}`} className="adm-ledger-payment-detail-line--commission">
                <span>תשלום יתר → עמלות</span>
                {fee.orderId && onOpenCommissionOrder ? (
                  <button
                    type="button"
                    className="commission-lineage-link"
                    dir="ltr"
                    onClick={() => onOpenCommissionOrder(fee.orderId!, fee.orderNumber ?? "")}
                  >
                    {formatUsdDisplay(parseMoneyStringOrZero(fee.amountUsd))}
                    {fee.orderNumber ? ` → ${fee.orderNumber}` : ""}
                  </button>
                ) : (
                  <span dir="ltr">{formatUsdDisplay(parseMoneyStringOrZero(fee.amountUsd))}</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="adm-ledger-payment-detail-section">
        <h4 className="adm-ledger-payment-detail-section-title">הזמנות ששולמו ע״י התשלום</h4>
        {detail.orders.length > 0 ? (
          <ul className="adm-ledger-payment-detail-list adm-ledger-payment-detail-list--orders">
            {detail.orders.map((o) => (
              <li key={`${o.orderNumber}-${o.amountUsd}`} dir="ltr">
                {o.orderNumber} → ${o.amountUsd}
              </li>
            ))}
          </ul>
        ) : (
          <p className="adm-ledger-payment-detail-empty">לא שויך להזמנות ספציפיות</p>
        )}
      </section>
    </div>
  );
}
