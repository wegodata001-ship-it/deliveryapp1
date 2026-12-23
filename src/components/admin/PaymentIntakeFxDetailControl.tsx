"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { formatMoneyRate, formatUsdDisplay } from "@/lib/money-format";
import type { PaymentIntakeFxDetailView } from "@/lib/payment-intake-fx-detail";

type Props = {
  view: PaymentIntakeFxDetailView;
};

function formatRateOrDash(rate: number | null): string {
  if (rate == null || !(rate > 0)) return "—";
  return formatMoneyRate(rate);
}

function formatSignedRateDiff(diff: number | null): string {
  if (diff == null || !Number.isFinite(diff)) return "—";
  const abs = Math.abs(diff).toLocaleString("en-US", {
    minimumFractionDigits: 4,
    maximumFractionDigits: 4,
  });
  if (Math.abs(diff) <= 0.00005) return "0.0000";
  return `${diff > 0 ? "+" : "-"}${abs}`;
}

export function PaymentIntakeFxDetailControl({ view }: Props) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const hasDiff = view.hasRateDifference;

  useEffect(() => {
    if (!open) return;
    const place = () => {
      const btn = buttonRef.current;
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      const width = Math.min(460, window.innerWidth - 16);
      const left = Math.min(
        Math.max(8, rect.right - width),
        window.innerWidth - width - 8,
      );
      setCoords({ top: rect.bottom + 6, left });
    };
    place();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      setOpen(false);
    };
    const onPointer = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (buttonRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("mousedown", onPointer);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("mousedown", onPointer);
    };
  }, [open, view]);

  return (
    <span className="payment-intake-fx-anchor">
      <button
        ref={buttonRef}
        type="button"
        className={[
          "payment-intake-fx-icon",
          hasDiff ? "payment-intake-fx-icon--diff" : "payment-intake-fx-icon--idle",
        ].join(" ")}
        aria-label="פירוט שערי דולר"
        aria-expanded={open}
        aria-haspopup="dialog"
        title={hasDiff ? "קיימים הפרשי שער דולר" : "פירוט שערי דולר"}
        onClick={() => setOpen((cur) => !cur)}
      >
        !
      </button>
      {open && coords
        ? createPortal(
            <div
              ref={panelRef}
              className="payment-intake-fx-pop"
              role="dialog"
              aria-labelledby={titleId}
              dir="rtl"
              style={{ top: coords.top, left: coords.left }}
            >
              <div className="payment-intake-fx-pop__head">
                <strong id={titleId}>פירוט שערי דולר</strong>
                <button
                  type="button"
                  className="payment-intake-fx-pop__close"
                  onClick={() => setOpen(false)}
                  aria-label="סגור"
                >
                  ×
                </button>
              </div>
              {view.kind === "orders" ? (
                <div className="payment-intake-fx-pop__table-wrap">
                  <table className="payment-intake-fx-pop__table">
                    <thead>
                      <tr>
                        <th>מספר הזמנה</th>
                        <th>תאריך הזמנה</th>
                        <th>שער הזמנה</th>
                        <th>שער קליטה</th>
                        <th>הפרש</th>
                      </tr>
                    </thead>
                    <tbody>
                      {view.rows.map((row) => (
                        <tr key={row.orderId}>
                          <td dir="ltr">{row.orderNumber}</td>
                          <td dir="ltr">{row.orderDateYmd}</td>
                          <td dir="ltr">{formatRateOrDash(row.orderRate)}</td>
                          <td dir="ltr">{formatRateOrDash(row.intakeRate)}</td>
                          <td dir="ltr">{formatSignedRateDiff(row.rateDiff)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <dl className="payment-intake-fx-pop__intake">
                  <div>
                    <dt>סוג פעולה</dt>
                    <dd>{view.actionType}</dd>
                  </div>
                  <div>
                    <dt>תאריך הקליטה</dt>
                    <dd dir="ltr">{view.intakeDateYmd || "—"}</dd>
                  </div>
                  <div>
                    <dt>שער ייחוס</dt>
                    <dd dir="ltr">{formatRateOrDash(view.referenceRate)}</dd>
                  </div>
                  <div>
                    <dt>שער דולר בקליטה</dt>
                    <dd dir="ltr">{formatRateOrDash(view.intakeRate)}</dd>
                  </div>
                  <div>
                    <dt>הפרש שער</dt>
                    <dd dir="ltr">{formatSignedRateDiff(view.rateDiff)}</dd>
                  </div>
                  <div>
                    <dt>סכום הקליטה</dt>
                    <dd dir="ltr">{formatUsdDisplay(view.amountUsd)}</dd>
                  </div>
                </dl>
              )}
            </div>,
            document.body,
          )
        : null}
    </span>
  );
}
