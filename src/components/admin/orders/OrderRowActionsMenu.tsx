"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CreditCard, Eye, FileText, MoreVertical, Pencil } from "lucide-react";
import type { OrderListRow } from "@/components/admin/OrdersListShell";
import { canUserEditOrder } from "@/lib/order-edit-lock";
import { placeOrderActionsMenu } from "@/lib/order-row-actions-menu-position";

export type OrderRowActionsMenuProps = {
  row: OrderListRow;
  canEditOrders: boolean;
  viewerIsAdmin: boolean;
  canReceivePayments: boolean;
  onView: (row: OrderListRow) => void;
  onEdit: (row: OrderListRow) => void;
  onPayment: (row: OrderListRow) => void;
  onExportPdf?: (row: OrderListRow) => void;
};

const MENU_FALLBACK_HEIGHT = 112;
const MENU_FALLBACK_WIDTH = 148;

export function OrderRowActionsMenu({
  row,
  canEditOrders,
  viewerIsAdmin,
  canReceivePayments,
  onView,
  onEdit,
  onPayment,
  onExportPdf,
}: OrderRowActionsMenuProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  function closeMenu() {
    setOpen(false);
    setCoords(null);
  }

  function updateMenuPosition() {
    const trigger = rootRef.current?.querySelector("button");
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const menuHeight = panelRef.current?.offsetHeight ?? MENU_FALLBACK_HEIGHT;
    const menuWidth = panelRef.current?.offsetWidth ?? MENU_FALLBACK_WIDTH;
    const placed = placeOrderActionsMenu({
      trigger: { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right },
      menuWidth,
      menuHeight,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    });
    setCoords({ top: placed.top, left: placed.left });
  }

  useLayoutEffect(() => {
    if (!open) return;
    updateMenuPosition();
    const onReposition = () => updateMenuPosition();
    window.addEventListener("resize", onReposition);
    window.addEventListener("scroll", onReposition, true);
    return () => {
      window.removeEventListener("resize", onReposition);
      window.removeEventListener("scroll", onReposition, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      const target = e.target as Node;
      if (rootRef.current?.contains(target)) return;
      if (panelRef.current?.contains(target)) return;
      closeMenu();
    }
    function onEsc(e: KeyboardEvent) {
      if (e.key === "Escape") closeMenu();
    }
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onEsc);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onEsc);
    };
  }, [open]);

  function run(action: () => void) {
    closeMenu();
    action();
  }

  const panel =
    open && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={panelRef}
            className="adm-ord-actions-menu__panel adm-ord-actions-menu__panel--portal"
            role="menu"
            style={{
              position: "fixed",
              top: coords?.top ?? -9999,
              left: coords?.left ?? -9999,
              zIndex: 12000,
            }}
          >
            <button type="button" role="menuitem" onClick={() => run(() => onView(row))}>
              <Eye size={14} aria-hidden />
              צפייה
            </button>
            {canEditOrders &&
            canUserEditOrder(
              { id: "ui", role: viewerIsAdmin ? "ADMIN" : "EMPLOYEE" },
              {
                status: row.status,
                isCompleted: row.isCompleted,
                cancelledEditUnlocked: row.editBadge === "unlock",
              },
            ) ? (
              <button type="button" role="menuitem" onClick={() => run(() => onEdit(row))}>
                <Pencil size={14} aria-hidden />
                עריכה
              </button>
            ) : null}
            {canReceivePayments ? (
              <button type="button" role="menuitem" onClick={() => run(() => onPayment(row))}>
                <CreditCard size={14} aria-hidden />
                קליטת תשלום
              </button>
            ) : null}
            {onExportPdf ? (
              <button type="button" role="menuitem" onClick={() => run(() => onExportPdf(row))}>
                <FileText size={14} aria-hidden />
                PDF
              </button>
            ) : null}
          </div>,
          document.body,
        )
      : null;

  return (
    <div className="adm-ord-actions-menu" ref={rootRef}>
      <button
        type="button"
        className="adm-ord-actions-menu__trigger"
        aria-label="פעולות הזמנה"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={(e) => {
          e.stopPropagation();
          if (open) {
            closeMenu();
            return;
          }
          setOpen(true);
        }}
      >
        <MoreVertical size={16} aria-hidden />
      </button>
      {panel}
    </div>
  );
}
