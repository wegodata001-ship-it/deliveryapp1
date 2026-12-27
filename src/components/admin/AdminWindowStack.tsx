"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef } from "react";
import { useAdminWindows } from "@/components/admin/AdminWindowProvider";
import { useAdminGlobal } from "@/components/admin/AdminGlobalContext";
import { CreateCustomerWindowBody } from "@/components/admin/AdminWindowBodies";
import { preloadCustomerCaptureIndex } from "@/lib/customer-capture-index";
import { workCountryFromOrderSourceCountry } from "@/lib/work-country";
import { loadFinancialSettingsForCaptureAction } from "@/app/admin/financial/actions";

const OrderCreatePanel = dynamic(
  () => import("@/components/admin/OrderCreatePanel").then((m) => ({ default: m.OrderCreatePanel })),
  {
    ssr: false,
    loading: () => (
      <div className="adm-win-scroll-body" aria-busy="true">
        <p className="adm-win-meta">טוען קליטת הזמנה…</p>
      </div>
    ),
  },
);

const PaymentModalUpdated = dynamic(
  () => import("@/components/admin/PaymentModalUpdated").then((m) => ({ default: m.PaymentModalUpdated })),
  {
    ssr: false,
    loading: () => (
      <div className="adm-win-scroll-body" aria-busy="true">
        <p className="adm-win-meta">טוען קליטת תשלום…</p>
      </div>
    ),
  },
);

const CustomerCardWindowBody = dynamic(
  () => import("@/components/admin/AdminWindowBodies").then((m) => ({ default: m.CustomerCardWindowBody })),
  {
    ssr: false,
    loading: () => (
      <div className="adm-win-scroll-body" aria-busy="true">
        <p className="adm-win-meta">טוען כרטסת…</p>
      </div>
    ),
  },
);

import type { AdminToastFn } from "@/components/admin/AdminNavShell";
import { AdminFreeWindowFrame } from "@/components/admin/AdminFreeWindowFrame";
import { OrderCaptureWindowFrame } from "@/components/admin/OrderCaptureWindowFrame";
import { CUSTOMER_LEDGER_WINDOW_STORAGE_KEY } from "@/lib/customer-ledger-window-geometry";
import type { SerializedFinancial } from "@/lib/financial-settings.shared";
import type { AdminWindowEntry } from "@/lib/admin-windows";

const BASE_Z = 950;

function windowTitle(w: AdminWindowEntry): string {
  switch (w.type) {
    case "orderCapture":
      return w.props.mode === "edit" ? "עריכת הזמנה" : "קליטת הזמנה";
    case "customerCard":
      return w.props.initialTab === "ledger" ? "כרטסת לקוח" : "לקוח";
    case "createCustomer":
      return "לקוח חדש";
    case "payments":
    case "paymentsUpdated":
      return "קליטת תשלום";
    default:
      return "חלון";
  }
}

type Props = {
  financial: SerializedFinancial | null;
  onToast: AdminToastFn;
  canCreateOrders: boolean;
  canEditOrders: boolean;
  canReceivePayments: boolean;
  canViewCustomerCard: boolean;
  canCreateCustomer: boolean;
  viewerIsAdmin: boolean;
};

function isCustomerListWindow(w: AdminWindowEntry): boolean {
  return w.type === "customerCard" && !w.props.customerId?.trim();
}

export function AdminWindowStack({
  financial,
  onToast,
  canCreateOrders,
  canEditOrders,
  canReceivePayments,
  canViewCustomerCard,
  canCreateCustomer,
  viewerIsAdmin,
}: Props) {
  const { stack, closeWindow, closeTop } = useAdminWindows();
  const { globalWeek, globalCountry } = useAdminGlobal();
  const topBodyRef = useRef<HTMLDivElement | null>(null);
  const topId = stack[stack.length - 1]?.id ?? null;

  useEffect(() => {
    void import("@/components/admin/OrderCreatePanel");
    void import("@/components/admin/AdminWindowBodies");
    const workCountry = workCountryFromOrderSourceCountry(globalCountry);
    void preloadCustomerCaptureIndex(workCountry);
    void fetch("/api/orders/boot", { credentials: "include" });
    void fetch(
      `/api/orders/next-number?weekCode=${encodeURIComponent(globalWeek)}&country=${encodeURIComponent(workCountry)}`,
      { credentials: "include" },
    );
    void loadFinancialSettingsForCaptureAction();
  }, [globalCountry, globalWeek]);

  useEffect(() => {
    if (stack.length === 0) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [stack.length]);

  useEffect(() => {
    if (!topId) return;
    const node = topBodyRef.current;
    if (!node) return;
    const active = document.activeElement;
    if (
      !active ||
      active === document.body ||
      active === document.documentElement ||
      active.classList.contains("adm-win-layer-backdrop")
    ) {
      node.focus({ preventScroll: true });
    }
  }, [topId]);

  useEffect(() => {
    if (stack.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      /* עריכת הזמנה מקליטת תשלום — פורטל מחוץ לערימה; אל תסגור את חלון הקליטה */
      if (document.querySelector(".order-edit-modal-root")) return;
      closeTop();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [stack.length, closeTop]);

  return (
    <>
      {stack.map((w, index) => {
        const z = BASE_Z + index * 15;
        const isTop = index === stack.length - 1;
        const orderTitle =
          w.type === "orderCapture" && w.props.mode === "edit" ? (
            <nav className="adm-win-breadcrumb" aria-label="ניווט">
              <span className="adm-win-breadcrumb__root">הזמנות</span>
              <span className="adm-win-breadcrumb__sep" aria-hidden>
                ›
              </span>
              <span className="adm-win-breadcrumb__cur">
                עריכת הזמנה{w.props.orderNumber ? ` ${w.props.orderNumber}` : ""}
              </span>
            </nav>
          ) : (
            <h2 className="adm-win-title">{windowTitle(w)}</h2>
          );
        const orderBody =
          w.type === "orderCapture" && (canCreateOrders || canEditOrders) ? (
            <OrderCreatePanel
              windowId={w.id}
              financial={financial}
              onToast={onToast}
              canCreateOrders={canCreateOrders}
              canEditOrders={canEditOrders}
              target={w.props}
              onClose={() => closeWindow(w.id)}
            />
          ) : null;
        return (
          <div
            key={w.id}
            className={[
              "adm-win-layer",
              isTop ? "adm-win-layer--top" : "",
              w.type === "orderCapture" ? "adm-win-layer--order-capture" : "",
            ]
              .filter(Boolean)
              .join(" ")}
            style={{ zIndex: z }}
            role="presentation"
            aria-hidden={!isTop}
          >
            <button
              type="button"
              className="adm-win-layer-backdrop"
              aria-label="סגירת חלון"
              tabIndex={isTop ? 0 : -1}
              onClick={() => closeWindow(w.id)}
            />
            {w.type === "orderCapture" ? (
              <OrderCaptureWindowFrame title={orderTitle} isTop={isTop} onClose={() => closeWindow(w.id)}>
                <div tabIndex={-1} ref={isTop ? topBodyRef : undefined} className="adm-win-order-focus">
                  {orderBody}
                </div>
              </OrderCaptureWindowFrame>
            ) : isCustomerListWindow(w) ? (
              <AdminFreeWindowFrame
                title={<h2 className="adm-win-title">{windowTitle(w)}</h2>}
                isTop={isTop}
                onClose={() => closeWindow(w.id)}
                storageKey={CUSTOMER_LEDGER_WINDOW_STORAGE_KEY}
                panelClassName="adm-win-panel--customer-card adm-win-panel--customer-list adm-win-panel--customer-list-free"
                bodyClassName="adm-win-body--customer-list"
              >
                <div tabIndex={-1} ref={isTop ? topBodyRef : undefined} className="adm-win-customer-list-focus">
                  {w.type === "customerCard" && canViewCustomerCard ? (
                    <CustomerCardWindowBody
                      customerId={w.props.customerId}
                      customerName={w.props.customerName}
                      initialTab={w.props.initialTab}
                      ledgerFromYmd={w.props.ledgerFromYmd}
                      ledgerToYmd={w.props.ledgerToYmd}
                      ledgerSourceCountry={w.props.ledgerSourceCountry}
                      ledgerSelectedWeekCode={w.props.ledgerSelectedWeekCode}
                      ledgerCutoffWeekCode={w.props.ledgerCutoffWeekCode}
                    />
                  ) : null}
                </div>
              </AdminFreeWindowFrame>
            ) : (
            <div
              className={[
                "adm-win-panel",
                w.type === "payments" ? "adm-win-panel--payment-capture" : "",
                w.type === "paymentsUpdated" ? "adm-win-panel--payment-capture-updated" : "",
                w.type === "customerCard" ? "adm-win-panel--customer-card" : "",
                w.type === "createCustomer" ? "adm-win-panel--create-customer" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              role="dialog"
              aria-modal="true"
              dir="rtl"
            >
              <div className="adm-win-header">
                <h2 className="adm-win-title">{windowTitle(w)}</h2>
                <button type="button" className="ui-close" onClick={() => closeWindow(w.id)} aria-label="סגירה">
                  ×
                </button>
              </div>
              <div
                className={[
                  "adm-win-body",
                  w.type === "payments" ? "adm-win-body--payment-capture" : "",
                  w.type === "paymentsUpdated" ? "adm-win-body--payment-capture" : "",
                  w.type === "createCustomer" ? "adm-win-body--create-customer" : "",
                  w.type === "customerCard" ? "adm-win-body--customer-card" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                tabIndex={-1}
                ref={isTop ? topBodyRef : undefined}
              >
                {(w.type === "payments" || w.type === "paymentsUpdated") && canReceivePayments ? (
                  <PaymentModalUpdated
                    key={w.id}
                    financial={financial}
                    initialPayment={w.props}
                    onToast={onToast}
                    canViewCustomerCard={canViewCustomerCard}
                    canEditOrders={canEditOrders}
                    canCreateOrders={canCreateOrders}
                    viewerIsAdmin={viewerIsAdmin}
                  />
                ) : null}
                {w.type === "customerCard" && canViewCustomerCard ? (
                  <CustomerCardWindowBody
                    customerId={w.props.customerId}
                    customerName={w.props.customerName}
                    initialTab={w.props.initialTab}
                    ledgerFromYmd={w.props.ledgerFromYmd}
                    ledgerToYmd={w.props.ledgerToYmd}
                    ledgerSourceCountry={w.props.ledgerSourceCountry}
                    ledgerSelectedWeekCode={w.props.ledgerSelectedWeekCode}
                    ledgerCutoffWeekCode={w.props.ledgerCutoffWeekCode}
                  />
                ) : null}
                {w.type === "createCustomer" && canCreateCustomer ? (
                  <CreateCustomerWindowBody initialCustomerCode={w.props?.initialCustomerCode} />
                ) : null}
              </div>
            </div>
            )}
          </div>
        );
      })}
    </>
  );
}
