"use client";

import type { ReactNode } from "react";
import { AdminFreeWindowFrame } from "@/components/admin/AdminFreeWindowFrame";
import { ORDER_CAPTURE_WINDOW_STORAGE_KEY } from "@/lib/order-capture-window-geometry";

type Props = {
  title: ReactNode;
  isTop: boolean;
  onClose: () => void;
  onFocus?: () => void;
  children: ReactNode;
};

export function OrderCaptureWindowFrame({ title, isTop, onClose, onFocus, children }: Props) {
  return (
    <AdminFreeWindowFrame
      title={title}
      isTop={isTop}
      onClose={onClose}
      onFocus={onFocus}
      storageKey={ORDER_CAPTURE_WINDOW_STORAGE_KEY}
      panelClassName="adm-win-panel--order-capture adm-win-panel--order-capture-free"
      bodyClassName="adm-win-body--order-capture"
      allowMinimize
    >
      {children}
    </AdminFreeWindowFrame>
  );
}
