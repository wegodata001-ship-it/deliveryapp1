"use client";

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import type { ClientCreateResult } from "@/app/admin/customers/ledger-types";
import { dispatchCustomerCreated } from "@/lib/customer-created-bus";
import type { AdminWindowEntry, AdminWindowPayload, AdminWindowType } from "@/lib/admin-windows";
import { newWindowId } from "@/lib/admin-windows";

type AdminWindowContextValue = {
  stack: AdminWindowEntry[];
  openWindow: (payload: AdminWindowPayload) => string;
  closeWindow: (id: string) => void;
  closeTop: () => void;
  focusWindow: (id: string) => void;
  /** True if any stacked window matches (for nav highlight). */
  isWindowTypeOpen: (type: AdminWindowType) => boolean;
  /** פותח "לקוח חדש" ומחזיר את הנתונים לקליטת הזמנה אחרי שמירה */
  openCreateCustomerForOrder: (
    onCreated: (client: ClientCreateResult) => void,
    opts?: { initialCustomerCode?: string },
  ) => string;
  /** מחזיר true אם הוחל על קליטת הזמנה (המודאל נסגר) */
  completeCustomerCreate: (client: ClientCreateResult) => boolean;
};

const AdminWindowContext = createContext<AdminWindowContextValue | null>(null);

/**
 * גיבוי ל-SSR / router.refresh חלקי — Next.js עלול לרנדר מחדש רק את segment של הדף
 * בלי להריץ שוב את boundary של ה-Provider מה-layout.
 */
const SSR_ADMIN_WINDOWS_FALLBACK: AdminWindowContextValue = {
  stack: [],
  openWindow: () => "",
  closeWindow: () => {},
  closeTop: () => {},
  focusWindow: () => {},
  isWindowTypeOpen: () => false,
  openCreateCustomerForOrder: () => "",
  completeCustomerCreate: () => false,
};

export function AdminWindowProvider({ children }: { children: ReactNode }) {
  const [stack, setStack] = useState<AdminWindowEntry[]>([]);
  const customerCreatedListenerRef = useRef<((client: ClientCreateResult) => void) | null>(null);

  const openWindow = useCallback((payload: AdminWindowPayload) => {
    // Unification step: the legacy "קליטת תשלום" (payments) is fully retired in
    // favor of "קליטת תשלום מעודכן" (paymentsUpdated). Any caller still emitting
    // the old type is silently routed to the updated screen — keeps every existing
    // wiring (balances table, receipt control, deep links, dashboard, customer
    // card, etc.) functional without touching each call-site.
    const normalized: AdminWindowPayload =
      payload.type === "payments" ? { type: "paymentsUpdated", props: payload.props } : payload;
    const id = newWindowId();
    setStack((s) => [...s, { id, ...normalized }]);
    return id;
  }, []);

  const closeWindow = useCallback((id: string) => {
    setStack((s) => s.filter((w) => w.id !== id));
  }, []);

  const closeTop = useCallback(() => {
    setStack((s) => (s.length ? s.slice(0, -1) : s));
  }, []);

  const focusWindow = useCallback((id: string) => {
    setStack((s) => {
      const index = s.findIndex((w) => w.id === id);
      if (index < 0 || index === s.length - 1) return s;
      const next = s.slice();
      const [entry] = next.splice(index, 1);
      if (!entry) return s;
      next.push(entry);
      return next;
    });
  }, []);

  const isWindowTypeOpen = useCallback(
    (type: AdminWindowType) => stack.some((w) => w.type === type),
    [stack],
  );

  const openCreateCustomerForOrder = useCallback(
    (onCreated: (client: ClientCreateResult) => void, opts?: { initialCustomerCode?: string }) => {
      customerCreatedListenerRef.current = onCreated;
      const id = newWindowId();
      const code = opts?.initialCustomerCode?.trim();
      setStack((s) => {
        if (s.some((w) => w.type === "createCustomer")) return s;
        return [
          ...s,
          {
            id,
            type: "createCustomer",
            ...(code ? { props: { initialCustomerCode: code } } : {}),
          },
        ];
      });
      return id;
    },
    [],
  );

  const completeCustomerCreate = useCallback((client: ClientCreateResult): boolean => {
    const listener = customerCreatedListenerRef.current;
    customerCreatedListenerRef.current = null;
    setStack((s) => (s.length && s[s.length - 1]?.type === "createCustomer" ? s.slice(0, -1) : s));
    dispatchCustomerCreated(client);
    if (listener) {
      listener(client);
      return true;
    }
    return false;
  }, []);

  const value = useMemo(
    () => ({
      stack,
      openWindow,
      closeWindow,
      closeTop,
      focusWindow,
      isWindowTypeOpen,
      openCreateCustomerForOrder,
      completeCustomerCreate,
    }),
    [stack, openWindow, closeWindow, closeTop, focusWindow, isWindowTypeOpen, openCreateCustomerForOrder, completeCustomerCreate],
  );

  return <AdminWindowContext.Provider value={value}>{children}</AdminWindowContext.Provider>;
}

export function useAdminWindows(): AdminWindowContextValue {
  const ctx = useContext(AdminWindowContext);
  if (ctx) return ctx;
  if (typeof window === "undefined") {
    return SSR_ADMIN_WINDOWS_FALLBACK;
  }
  throw new Error("useAdminWindows must be used within AdminWindowProvider");
}
