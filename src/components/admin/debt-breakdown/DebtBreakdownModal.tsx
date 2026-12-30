"use client";

import { useCallback, useEffect, useState } from "react";
import { FileText, Loader2 } from "lucide-react";
import type { CustomerDebtBreakdownDto, DebtBreakdownOpenOrder } from "@/lib/customer-debt-breakdown-types";
import type { PaymentIntakeOrderRow } from "@/lib/payment-intake";
import { formatUsdDisplay } from "@/lib/money-format";
import { CustomerDebtSummary } from "@/components/admin/debt-breakdown/CustomerDebtSummary";
import { OpenDebtOrdersTable } from "@/components/admin/debt-breakdown/OpenDebtOrdersTable";
import { DebtPaymentHistoryTable } from "@/components/admin/debt-breakdown/DebtPaymentHistoryTable";
import { DebtAdjustmentsTable } from "@/components/admin/debt-breakdown/DebtAdjustmentsTable";
import { DebtMismatchAlert } from "@/components/admin/debt-breakdown/DebtMismatchAlert";
import { DebtOrderDetailPanel } from "@/components/admin/debt-breakdown/DebtOrderDetailPanel";
import { createPortal } from "react-dom";
import { AdminFreeWindowFrame } from "@/components/admin/AdminFreeWindowFrame";
import { commissionDetailsDefaultGeometry } from "@/lib/admin-free-window-geometry";

type TabId = "orders" | "payments" | "adjustments" | "sources";

const debtBreakdownCache = new Map<string, { at: number; data: CustomerDebtBreakdownDto }>();
const DEBT_BREAKDOWN_CACHE_MS = 15_000;

function debtBreakdownCacheKey(customerId: string, country?: string | null, weekCode?: string | null): string {
  return `${customerId}|${country ?? ""}|${weekCode ?? ""}`;
}

function money(n: number): string {
  return `$${formatUsdDisplay(n)}`;
}

export type DebtBreakdownModalProps = {
  open: boolean;
  customerId: string | null;
  country?: string | null;
  weekCode?: string | null;
  seedOrders?: PaymentIntakeOrderRow[];
  seedOpenDebtUsd?: number;
  seedCreditUsd?: number;
  onClose: () => void;
  onOrderClick?: (orderId: string) => void;
};

function seedBreakdownFromIntakeOrders(
  customerId: string,
  weekCode: string | null | undefined,
  orders: PaymentIntakeOrderRow[],
  openDebtUsd: number,
  creditUsd: number,
): CustomerDebtBreakdownDto {
  const openOrders: DebtBreakdownOpenOrder[] = orders
    .filter((row) => Number(row.dbRemainingUsd) > 0.02)
    .map((row) => ({
      orderId: row.id,
      orderNumber: row.orderNumber ?? row.id.slice(0, 8),
      orderDateYmd: row.dateYmd,
      weekCode: row.week,
      sourceCountry: row.sourceCountry,
      originalAmount: Number(row.amountUsd) || 0,
      commission: Number(row.commissionUsd) || 0,
      totalDue: Number(row.totalAmountUsd) || 0,
      paidAmount: Number(row.dbPaidUsd) || 0,
      creditedAmount: 0,
      remainingBalance: Number(row.dbRemainingUsd) || 0,
      lastPaymentDate: row.lastPaymentDateYmd,
      status: row.status,
      statusLabel: row.status === "paid" ? "שולם" : row.status === "partial" ? "תשלום חלקי" : "יתרה פתוחה",
      visibleInIntakeWeek: true,
    }));
  const openOrdersDebt = openOrders.reduce((sum, row) => sum + row.remainingBalance, 0);
  return {
    customerId,
    currency: "USD",
    intakeWeekCode: weekCode ?? null,
    summary: {
      currentDebt: openDebtUsd,
      openOrdersCount: openOrders.length,
      totalOriginalAmount: openOrders.reduce((sum, row) => sum + row.originalAmount, 0),
      totalCommission: openOrders.reduce((sum, row) => sum + row.commission, 0),
      totalPaid: openOrders.reduce((sum, row) => sum + row.paidAmount, 0),
      openOrdersDebt,
      creditUsd,
    },
    openOrders,
    paymentHistory: [],
    adjustments: [],
    sources: [],
    totals: {
      openOrdersDebtVisible: openOrdersDebt,
      openOrdersDebtHidden: 0,
      openOrdersDebtAll: openOrdersDebt,
      otherSourcesTotal: 0,
      currentDebt: openDebtUsd,
      unexplainedDifference: 0,
    },
    mismatch: false,
    explanationText: "",
  };
}

export function DebtBreakdownModal({
  open,
  customerId,
  country,
  weekCode,
  seedOrders,
  seedOpenDebtUsd = 0,
  seedCreditUsd = 0,
  onClose,
  onOrderClick,
}: DebtBreakdownModalProps) {
  const [data, setData] = useState<CustomerDebtBreakdownDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<TabId>("orders");
  const [selectedOrder, setSelectedOrder] = useState<DebtBreakdownOpenOrder | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    if (!customerId) return;
    const cacheKey = debtBreakdownCacheKey(customerId, country, weekCode);
    const cached = debtBreakdownCache.get(cacheKey);
    if (cached && Date.now() - cached.at < DEBT_BREAKDOWN_CACHE_MS) {
      setData(cached.data);
      setErr(null);
      setLoading(false);
      return;
    }
    if (seedOrders && seedOrders.length > 0) {
      setData(
        seedBreakdownFromIntakeOrders(
          customerId,
          weekCode,
          seedOrders,
          seedOpenDebtUsd,
          seedCreditUsd,
        ),
      );
      setLoading(false);
    } else {
      setLoading(true);
    }
    setErr(null);
    try {
      const qs = new URLSearchParams();
      if (country) qs.set("country", country);
      if (weekCode) qs.set("week", weekCode);
      const res = await fetch(`/api/customers/${encodeURIComponent(customerId)}/debt-breakdown?${qs}`, {
        signal,
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? "טעינת פירוט החוב נכשלה");
      }
      const json = (await res.json()) as CustomerDebtBreakdownDto;
      debtBreakdownCache.set(cacheKey, { at: Date.now(), data: json });
      setData(json);
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      setErr(e instanceof Error ? e.message : "שגיאה בטעינה");
      if (!seedOrders?.length) setData(null);
    } finally {
      setLoading(false);
    }
  }, [customerId, country, weekCode, seedOrders, seedOpenDebtUsd, seedCreditUsd]);

  useEffect(() => {
    if (!open || !customerId) return;
    setTab("orders");
    setSelectedOrder(null);
    const abort = new AbortController();
    void load(abort.signal);
    return () => abort.abort();
  }, [open, customerId, load]);

  if (!open) return null;

  function handleOrderClick(orderId: string) {
    const row = data?.openOrders.find((o) => o.orderId === orderId);
    if (row) {
      setSelectedOrder(row);
      return;
    }
    onOrderClick?.(orderId);
    onClose();
  }

  const windowNode = (
    <div className="adm-work-window-layer debt-breakdown-backdrop" role="presentation">
      <AdminFreeWindowFrame
        title={
          <h2 className="adm-win-title" id="debt-breakdown-title">
            <FileText size={18} aria-hidden /> פירוט החוב הפתוח
          </h2>
        }
        isTop
        onClose={onClose}
        storageKey="wego.debt-breakdown.window"
        panelClassName="debt-breakdown-window"
        bodyClassName="debt-breakdown-window__body"
        allowMinimize
        defaultGeometry={commissionDetailsDefaultGeometry}
      >
        <div className="adm-cash-modal debt-breakdown-modal" dir="rtl">
        <div className="adm-cash-modal__body debt-breakdown-modal__body">
          {loading ? (
            <p className="debt-breakdown-loading">
              <Loader2 size={18} className="debt-breakdown-spin" aria-hidden /> טוען פירוט חוב…
            </p>
          ) : err ? (
            <p className="debt-breakdown-error">{err}</p>
          ) : data ? (
            <>
              <CustomerDebtSummary data={data} />
              <DebtMismatchAlert data={data} onInspectSources={() => setTab("sources")} />
              <p className="debt-breakdown-explain">{data.explanationText}</p>

              <div className="debt-breakdown-tabs" role="tablist">
                <button type="button" role="tab" className={tab === "orders" ? "is-active" : ""} onClick={() => setTab("orders")}>
                  הזמנות פתוחות
                </button>
                <button type="button" role="tab" className={tab === "payments" ? "is-active" : ""} onClick={() => setTab("payments")}>
                  היסטוריית תשלומים
                </button>
                <button type="button" role="tab" className={tab === "adjustments" ? "is-active" : ""} onClick={() => setTab("adjustments")}>
                  יתרות והתאמות
                </button>
                <button type="button" role="tab" className={tab === "sources" ? "is-active" : ""} onClick={() => setTab("sources")}>
                  מקורות החוב
                </button>
              </div>

              {selectedOrder ? (
                <DebtOrderDetailPanel
                  order={selectedOrder}
                  payments={data.paymentHistory}
                  onClose={() => setSelectedOrder(null)}
                />
              ) : null}

              {tab === "orders" ? (
                <OpenDebtOrdersTable rows={data.openOrders} onOrderClick={handleOrderClick} />
              ) : null}
              {tab === "payments" ? <DebtPaymentHistoryTable rows={data.paymentHistory} /> : null}
              {tab === "adjustments" ? <DebtAdjustmentsTable rows={data.adjustments} /> : null}
              {tab === "sources" ? (
                <div className="debt-breakdown-sources">
                  <table className="debt-breakdown-table">
                    <thead>
                      <tr>
                        <th>מקור</th>
                        <th>סכום</th>
                        <th>הסבר</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.sources.length === 0 ? (
                        <tr>
                          <td colSpan={3}>אין מקורות נוספים</td>
                        </tr>
                      ) : (
                        data.sources.map((s) => (
                          <tr key={s.id}>
                            <td>{s.label}</td>
                            <td dir="ltr">{money(Math.abs(s.amountUsd))}</td>
                            <td>{s.description ?? "—"}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              ) : null}

              <footer className="debt-breakdown-footer">
                <div className="debt-breakdown-footer__row">
                  <span>סה״כ יתרות פתוחות מההזמנות (בטבלת קליטה):</span>
                  <strong dir="ltr">{money(data.totals.openOrdersDebtVisible)}</strong>
                </div>
                {data.totals.otherSourcesTotal > 0.01 ? (
                  <div className="debt-breakdown-footer__row">
                    <span>חוב נוסף / יתרה ממקור אחר:</span>
                    <strong dir="ltr">{money(data.totals.otherSourcesTotal)}</strong>
                  </div>
                ) : null}
                <div className="debt-breakdown-footer__row debt-breakdown-footer__row--total">
                  <span>סה״כ חוב נוכחי:</span>
                  <strong dir="ltr">{money(data.totals.currentDebt)}</strong>
                </div>
              </footer>
            </>
          ) : null}
        </div>
        </div>
      </AdminFreeWindowFrame>
    </div>
  );

  if (typeof document === "undefined") return windowNode;
  return createPortal(windowNode, document.body);
}

export default DebtBreakdownModal;
