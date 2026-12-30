"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { getOrderEditEntryHintAction } from "@/app/admin/order-edit-requests/actions";
import type { OrderEditEntryHint } from "@/app/admin/order-edit-requests/actions";
import { OrderCreatePanel } from "@/components/admin/OrderCreatePanel";
import { OrderEditLockGateModal } from "@/components/admin/OrderEditLockGateModal";
import { AdminFreeWindowFrame } from "@/components/admin/AdminFreeWindowFrame";
import { orderEditDefaultGeometry } from "@/lib/admin-free-window-geometry";
import type { SerializedFinancial } from "@/lib/financial-settings.shared";

type Props = {
  orderId: string | null;
  financial: SerializedFinancial | null;
  onToast: (msg: string) => void;
  canCreateOrders: boolean;
  canEditOrders: boolean;
  onClose: () => void;
  /** רק אחרי עדכון מוצלח מהטופס */
  onSaved?: () => void;
};

const ORDER_EDIT_FROM_INTAKE_STORAGE_KEY = "wego-order-edit-from-intake-window";

/**
 * עריכת הזמנה מעל המסך הנוכחי — אותו טופס כמו „עריכת הזמנה” בחלון הקליטה הגלובלי.
 */
export function OrderEditModal({
  orderId,
  financial,
  onToast,
  canCreateOrders,
  canEditOrders,
  onClose,
  onSaved,
}: Props) {
  const [mounted, setMounted] = useState(false);
  const windowId = useMemo(() => `pm-order-edit-${orderId ?? "x"}`, [orderId]);
  const [entryHint, setEntryHint] = useState<OrderEditEntryHint | "loading" | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!orderId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [orderId, onClose]);

  useEffect(() => {
    if (!orderId) {
      setEntryHint(null);
      return;
    }
    setEntryHint("loading");
    let cancelled = false;
    void getOrderEditEntryHintAction(orderId).then((h) => {
      if (cancelled) return;
      setEntryHint(h);
    });
    return () => {
      cancelled = true;
    };
  }, [orderId]);

  if (!orderId || !mounted || typeof document === "undefined") return null;

  if (entryHint === "loading") {
    return createPortal(
      <div className="adm-win-layer adm-win-layer--work adm-win-layer--top order-edit-modal-root" style={{ zIndex: 12000 }} role="status">
        <div className="adm-win-layer-backdrop adm-win-layer-backdrop--work" aria-hidden />
        <div className="adm-order-edit-modal-loading" dir="rtl">
          <p>בודק הרשאות עריכה…</p>
        </div>
      </div>,
      document.body,
    );
  }

  if (entryHint?.kind === "prelock") {
    return createPortal(
      <div className="adm-win-layer adm-win-layer--top order-edit-modal-root" style={{ zIndex: 12000 }} role="presentation">
        <button type="button" className="adm-win-layer-backdrop" aria-label="סגירה" onClick={onClose} />
        <OrderEditLockGateModal
          open
          payload={entryHint}
          onClose={onClose}
          onToast={onToast}
          onAfterRequestSent={() => {
            void getOrderEditEntryHintAction(orderId).then((h) => {
              setEntryHint(h);
            });
          }}
        />
      </div>,
      document.body,
    );
  }

  const panel = (
    <div
      className="adm-win-layer adm-win-layer--work adm-win-layer--top adm-win-layer--order-capture order-edit-modal-root"
      style={{ zIndex: 12000 }}
      role="presentation"
    >
      <div className="adm-win-layer-backdrop adm-win-layer-backdrop--work" aria-hidden />
      <AdminFreeWindowFrame
        title={<h2 className="adm-win-title">עריכת הזמנה</h2>}
        isTop
        onClose={onClose}
        storageKey={ORDER_EDIT_FROM_INTAKE_STORAGE_KEY}
        panelClassName="adm-win-panel--order-capture adm-win-panel--order-capture-free order-edit-modal-panel"
        bodyClassName="adm-win-body--order-capture"
        allowMinimize
        defaultGeometry={orderEditDefaultGeometry}
      >
        <OrderCreatePanel
          key={orderId}
          windowId={windowId}
          financial={financial}
          onToast={onToast}
          canCreateOrders={canCreateOrders}
          canEditOrders={canEditOrders}
          target={{ mode: "edit", orderId }}
          onClose={onClose}
          onSaved={onSaved}
        />
      </AdminFreeWindowFrame>
    </div>
  );

  return createPortal(panel, document.body);
}
