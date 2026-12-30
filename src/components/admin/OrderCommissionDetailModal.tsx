"use client";

import { useCallback, useEffect, useState } from "react";
import { History } from "lucide-react";
import type { OrderCommissionDetailView } from "@/lib/order-commission-ssot";
import { formatUsdDisplay } from "@/lib/money-format";
import { formatCommissionSignedCompact } from "@/lib/commission-lineage-view";
import { CommissionLineageTable } from "@/components/admin/CommissionLineageTable";
import { createPortal } from "react-dom";
import { AdminFreeWindowFrame } from "@/components/admin/AdminFreeWindowFrame";
import { commissionDetailsDefaultGeometry } from "@/lib/admin-free-window-geometry";

type Props = {
  open: boolean;
  orderId: string | null;
  orderNumber?: string | null;
  preview?: {
    baseCommissionUsd: number;
    adjustmentsUsd: number;
    currentCommissionUsd: number;
  } | null;
  onClose: () => void;
  onOpenPayment?: (paymentId: string, paymentCode: string) => void;
  onOpenOrder?: (orderId: string, orderNumber: string) => void;
};

export function OrderCommissionDetailModal({
  open,
  orderId,
  orderNumber,
  preview,
  onClose,
  onOpenPayment,
  onOpenOrder,
}: Props) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [detail, setDetail] = useState<OrderCommissionDetailView | null>(null);

  const load = useCallback(async () => {
    const id = orderId?.trim();
    if (!id) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/payment-intake/order-commission?orderId=${encodeURIComponent(id)}`, {
        credentials: "include",
      });
      const data = (await res.json()) as
        | { ok: true; detail: OrderCommissionDetailView }
        | { ok: false; error: string };
      if (!data.ok) {
        setErr(data.error);
        setDetail(null);
        return;
      }
      setDetail(data.detail);
    } catch {
      setErr("טעינת פירוט עמלה נכשלה");
      setDetail(null);
    } finally {
      setBusy(false);
    }
  }, [orderId]);

  useEffect(() => {
    if (!open || !orderId?.trim()) return;
    void load();
  }, [open, orderId, load]);

  if (!open) return null;

  const view = detail;
  const base = view?.baseCommissionUsd ?? preview?.baseCommissionUsd ?? 0;
  const adjustments = view?.adjustmentsUsd ?? preview?.adjustmentsUsd ?? 0;
  const current = view?.currentCommissionUsd ?? preview?.currentCommissionUsd ?? base;
  const titleNumber = view?.orderNumber ?? orderNumber ?? "—";

  const windowNode = (
    <div className="adm-work-window-layer" role="presentation">
      <AdminFreeWindowFrame
        title={
          <h2 className="adm-win-title" id="order-commission-detail-title">
            פירוט עמלות {titleNumber}
          </h2>
        }
        isTop
        onClose={onClose}
        storageKey="wego.order-commission-detail.window"
        panelClassName="order-commission-detail-window"
        bodyClassName="order-commission-detail-window__body"
        allowMinimize
        defaultGeometry={commissionDetailsDefaultGeometry}
      >
        <div className="order-commission-detail-modal order-commission-detail-modal--wide" dir="rtl">
        {busy ? <p className="payment-modal-hint">טוען…</p> : null}
        {err ? <p className="payment-modal-err">{err}</p> : null}

        <dl className="order-commission-detail-modal__stats">
          <div>
            <dt>עמלה מקורית</dt>
            <dd dir="ltr">{formatUsdDisplay(base)}</dd>
          </div>
          <div>
            <dt>שינויים</dt>
            <dd dir="ltr">{formatCommissionSignedCompact(adjustments)}</dd>
          </div>
          <div className="order-commission-detail-modal__stats--current">
            <dt>עמלה נוכחית</dt>
            <dd dir="ltr">{formatUsdDisplay(current)}</dd>
          </div>
        </dl>

        <h4 className="order-commission-detail-modal__section-title">
          <History size={14} aria-hidden />
          תנועות עמלה
        </h4>

        {!busy && !view?.hasAdjustments ? (
          <p className="payment-modal-hint">אין שינויים — העמלה הנוכחית זהה למקורית.</p>
        ) : null}

        {(view?.movements.length ?? 0) > 0 ? (
          <CommissionLineageTable
            rows={view!.movements}
            onOpenOrder={onOpenOrder}
            onOpenPayment={onOpenPayment}
          />
        ) : null}

        </div>
      </AdminFreeWindowFrame>
    </div>
  );

  if (typeof document === "undefined") return windowNode;
  return createPortal(windowNode, document.body);
}
