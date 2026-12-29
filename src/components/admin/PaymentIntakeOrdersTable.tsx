"use client";

import { memo, useMemo, useState, type RefObject, type UIEvent } from "react";
import { formatMoneyRate, formatUsdDisplay } from "@/lib/money-format";
import {
  paymentLedgerStatus,
  paymentLedgerStatusLabel,
  roundMoney2,
  type PaymentIntakeMatchResult,
  type PaymentIntakeOrderRow,
  type PaymentLedgerStatus,
} from "@/lib/payment-intake";
import { planCommissionDebtClosureFromNumbers } from "@/lib/commission-debt-closure";

const VIRTUALIZE_AFTER = 80;
const ROW_HEIGHT = 42;
const OVERSCAN = 10;

type Props = {
  matched: PaymentIntakeMatchResult[];
  orders: PaymentIntakeOrderRow[];
  commissionResetIds: string[];
  customerSelected: boolean;
  customerWorkspaceLoading: boolean;
  customerHasCredit: boolean;
  canEditOrders: boolean;
  viewerIsAdmin: boolean;
  includedIds: string[] | null;
  tableScrollRef: RefObject<HTMLDivElement | null>;
  onOpenPaymentHistory: (orderId: string) => void;
  onOpenOrderForEdit: (orderId: string) => void;
  onOpenCommissionDetail: (detail: {
    orderId: string;
    orderNumber: string | null;
    baseCommissionUsd: number;
    adjustmentsUsd: number;
    currentCommissionUsd: number;
  }) => void;
  onCommissionReset: (target: {
    orderId: string;
    orderNumber: string | null;
    oldCommissionUsd: number;
    remainingUsd: number;
    newCommissionUsd: number;
  }) => void;
  onTogglePriority: (orderId: string) => void;
  onCloseDebt: (row: PaymentIntakeMatchResult) => void;
};

function displayedLedgerStatus(balanceUsd: number, customerHasCredit: boolean): PaymentLedgerStatus {
  if (customerHasCredit && balanceUsd > 0.01) return "paid";
  return paymentLedgerStatus(balanceUsd);
}

function displayedLedgerStatusLabel(balanceUsd: number, customerHasCredit: boolean): string {
  if (customerHasCredit && balanceUsd > 0.01) return "מכוסה ביתרת זכות";
  return paymentLedgerStatusLabel(paymentLedgerStatus(balanceUsd));
}

function ledgerRowClass(status: PaymentLedgerStatus): string {
  if (status === "open") return "payment-modal-tr--status-open";
  if (status === "credit") return "payment-modal-tr--status-credit";
  return "payment-modal-tr--status-paid";
}

function ledgerStatusClass(status: PaymentLedgerStatus): string {
  if (status === "open") return "pm-st--open";
  if (status === "credit") return "pm-st--credit";
  return "pm-st--paid";
}

const OrderRow = memo(function OrderRow({
  row,
  full,
  commissionReset,
  customerHasCredit,
  canEditOrders,
  viewerIsAdmin,
  priorityChecked,
  onOpenPaymentHistory,
  onOpenOrderForEdit,
  onOpenCommissionDetail,
  onCommissionReset,
  onTogglePriority,
  onCloseDebt,
}: {
  row: PaymentIntakeMatchResult;
  full: PaymentIntakeOrderRow | undefined;
  commissionReset: boolean;
  customerHasCredit: boolean;
  canEditOrders: boolean;
  viewerIsAdmin: boolean;
  priorityChecked: boolean;
  onOpenPaymentHistory: (orderId: string) => void;
  onOpenOrderForEdit: (orderId: string) => void;
  onOpenCommissionDetail: Props["onOpenCommissionDetail"];
  onCommissionReset: Props["onCommissionReset"];
  onTogglePriority: (orderId: string) => void;
  onCloseDebt: (row: PaymentIntakeMatchResult) => void;
}) {
  const commissionUsd = Number(row.commissionUsd);
  const ledgerBal = commissionReset ? 0 : row.remainingAmount;
  const commissionPreviewPlan = commissionReset
    ? planCommissionDebtClosureFromNumbers({
        commissionUsd: Number(full?.commissionUsd ?? commissionUsd),
        totalUsd: Number(full?.totalAmountUsd ?? row.totalAmountUsd),
        paidUsd: Number(row.dbPaidUsd) || 0,
      })
    : null;
  const displayCommissionUsd = commissionReset
    ? (commissionPreviewPlan?.afterCommissionUsd ?? commissionUsd)
    : commissionUsd;
  const displayCommissionBefore = commissionReset
    ? (commissionPreviewPlan?.beforeCommissionUsd ?? commissionUsd)
    : null;
  const ledgerSt = displayedLedgerStatus(ledgerBal, customerHasCredit);
  const canClose = !customerHasCredit && ledgerBal > 0.01;

  return (
    <tr
      className={[
        "payment-modal-tr--clickable",
        ledgerRowClass(ledgerSt),
        commissionReset ? "payment-modal-tr--commission-closure" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      onClick={() => onOpenPaymentHistory(row.id)}
      title="לחץ לצפייה בהיסטוריית תשלומים"
    >
      <td dir="ltr" className="pm-mono payment-modal-td-code payment-modal-td-order-num">
        {canEditOrders ? (
          <button
            type="button"
            className="payment-modal-order-num-btn"
            onClick={(e) => {
              e.stopPropagation();
              onOpenOrderForEdit(row.id);
            }}
          >
            {row.orderNumber ?? "—"}
          </button>
        ) : (
          (row.orderNumber ?? "—")
        )}
      </td>
      <td dir="ltr" className="payment-modal-td-date">
        {row.dateYmd}
      </td>
      <td dir="ltr" className="payment-modal-td-week">
        {row.week ?? "—"}
      </td>
      <td dir="ltr" className="pm-num">
        {formatMoneyRate(row.rate)}
      </td>
      <td dir="ltr" className="pm-num pm-num--usd">
        {formatUsdDisplay(row.amountUsd)}
      </td>
      <td dir="ltr" className="pm-num pm-num--commission" onClick={(e) => e.stopPropagation()}>
        <div className="pm-commission-cell">
          <button
            type="button"
            className={[
              "pm-commission-value-btn",
              row.commissionHasAdjustments ? "pm-commission-value-btn--updated" : "",
              commissionReset ? "pm-commission-preview pm-commission-preview--closure" : "",
            ]
              .filter(Boolean)
              .join(" ")}
            title="פירוט עמלה"
            onClick={() => {
              const src = full ?? row;
              const base = Number(full?.commissionBaseUsd ?? src.commissionUsd) || 0;
              const current = Number(src.commissionUsd) || 0;
              const adj =
                Number(full?.commissionAdjustmentsUsd) || Math.round((current - base) * 100) / 100;
              onOpenCommissionDetail({
                orderId: row.id,
                orderNumber: row.orderNumber,
                baseCommissionUsd: base,
                adjustmentsUsd: adj,
                currentCommissionUsd: commissionReset ? displayCommissionUsd : current,
              });
            }}
          >
            {commissionReset && displayCommissionBefore != null ? (
              <>
                <span className="pm-commission-delta-old" dir="ltr">
                  {formatUsdDisplay(displayCommissionBefore)}
                </span>
                <span className="pm-commission-delta-arrow" aria-hidden>
                  →
                </span>
                <span className="pm-commission-delta-new" dir="ltr">
                  {formatUsdDisplay(displayCommissionUsd)}
                </span>
              </>
            ) : (
              <span dir="ltr">{formatUsdDisplay(displayCommissionUsd)}</span>
            )}
            {row.commissionHasAdjustments && !commissionReset ? (
              <span className="pm-commission-updated-badge">שונתה</span>
            ) : null}
          </button>
          {viewerIsAdmin && ledgerBal > 0.01 && !commissionReset ? (
            <button
              type="button"
              className="pm-commission-reset-btn"
              onClick={() => {
                const rem = roundMoney2(Math.max(0, row.remainingAmount));
                const oldCom = Number(row.commissionUsd) || 0;
                const plan = planCommissionDebtClosureFromNumbers({
                  commissionUsd: oldCom,
                  totalUsd: Number(row.totalAmountUsd) || 0,
                  paidUsd: Number(row.dbPaidUsd) || 0,
                });
                onCommissionReset({
                  orderId: row.id,
                  orderNumber: row.orderNumber ?? null,
                  oldCommissionUsd: oldCom,
                  remainingUsd: rem,
                  newCommissionUsd: plan.afterCommissionUsd,
                });
              }}
              title="איפוס עמלה — סגירת יתרה (Y−X)"
            >
              איפוס
            </button>
          ) : null}
          {commissionReset ? (
            <span className="payment-modal-preview-tag pm-commission-preview-tag">סגירת חוב בעמלה</span>
          ) : null}
        </div>
      </td>
      <td dir="ltr" className="pm-num pm-num--paid-usd">
        {formatUsdDisplay(roundMoney2(Math.max(0, row.dbPaidUsd)))}
      </td>
      <td dir="ltr" className={["pm-num pm-num--total-usd", `pm-num--bal-${ledgerSt}`].join(" ")}>
        {formatUsdDisplay(ledgerBal)}
      </td>
      <td dir="ltr" className="payment-modal-td-date">
        {row.lastPaymentDateYmd ?? "—"}
      </td>
      <td className="payment-modal-td-status">
        <span className={`pm-status badge ${ledgerStatusClass(ledgerSt)}`}>
          {displayedLedgerStatusLabel(ledgerBal, customerHasCredit)}
        </span>
      </td>
      <td className="payment-modal-td-check" onClick={(e) => e.stopPropagation()}>
        <input
          type="checkbox"
          checked={priorityChecked}
          disabled={!canClose}
          onChange={() => onTogglePriority(row.id)}
          onClick={(e) => e.stopPropagation()}
          aria-label="עדיפות לסגירה"
        />
      </td>
      <td className="payment-modal-td-check" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="pm-close-debt-btn"
          disabled={!canClose}
          onClick={() => onCloseDebt(row)}
        >
          סגור בתשלום
        </button>
      </td>
    </tr>
  );
});

export const PaymentIntakeOrdersTable = memo(function PaymentIntakeOrdersTable({
  matched,
  orders,
  commissionResetIds,
  customerSelected,
  customerWorkspaceLoading,
  customerHasCredit,
  canEditOrders,
  viewerIsAdmin,
  includedIds,
  tableScrollRef,
  onOpenPaymentHistory,
  onOpenOrderForEdit,
  onOpenCommissionDetail,
  onCommissionReset,
  onTogglePriority,
  onCloseDebt,
}: Props) {
  const [scrollTop, setScrollTop] = useState(0);
  const ordersById = useMemo(() => new Map(orders.map((o) => [o.id, o])), [orders]);
  const resetSet = useMemo(() => new Set(commissionResetIds), [commissionResetIds]);
  const includedSet = useMemo(() => (includedIds ? new Set(includedIds) : null), [includedIds]);
  const virtualize = matched.length > VIRTUALIZE_AFTER;
  const viewport = tableScrollRef.current?.clientHeight || 480;
  const start = virtualize ? Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN) : 0;
  const visibleCount = virtualize ? Math.ceil(viewport / ROW_HEIGHT) + OVERSCAN * 2 : matched.length;
  const end = virtualize ? Math.min(matched.length, start + visibleCount) : matched.length;
  const visible = virtualize ? matched.slice(start, end) : matched;

  function onScroll(event: UIEvent<HTMLDivElement>) {
    if (!virtualize) return;
    setScrollTop(event.currentTarget.scrollTop);
  }

  return (
    <div className="payment-modal-table-scroll" ref={tableScrollRef} onScroll={onScroll}>
      <table className="payment-modal-table" dir="rtl">
        <thead>
          <tr>
            <th className="pm-mono payment-modal-th-code">הזמנה</th>
            <th>תאריך</th>
            <th>שבוע</th>
            <th className="pm-num">שער</th>
            <th className="pm-num pm-th-amt">סכום מקור ($)</th>
            <th className="pm-num pm-th-commission">עמלה ($)</th>
            <th className="pm-num">שולם ($)</th>
            <th className="pm-num pm-th-total">נשאר לתשלום</th>
            <th>תשלום אחרון</th>
            <th>סטטוס</th>
            <th className="payment-modal-th-check" aria-label="עדיפות לסגירה" />
            <th className="payment-modal-th-check" aria-label="סגור בתשלום" />
          </tr>
        </thead>
        <tbody>
          {matched.length === 0 ? (
            <tr>
              <td colSpan={12} className="payment-modal-empty">
                {customerSelected && customerWorkspaceLoading
                  ? "טוען נתוני לקוח…"
                  : customerSelected
                    ? "אין הזמנות ללקוח זה"
                    : "בחרו לקוח"}
              </td>
            </tr>
          ) : (
            <>
              {virtualize && start > 0 ? (
                <tr aria-hidden>
                  <td colSpan={12} style={{ height: start * ROW_HEIGHT, padding: 0, border: 0 }} />
                </tr>
              ) : null}
              {visible.map((row) => (
                <OrderRow
                  key={row.id}
                  row={row}
                  full={ordersById.get(row.id)}
                  commissionReset={resetSet.has(row.id)}
                  customerHasCredit={customerHasCredit}
                  canEditOrders={canEditOrders}
                  viewerIsAdmin={viewerIsAdmin}
                  priorityChecked={includedSet ? includedSet.has(row.id) : false}
                  onOpenPaymentHistory={onOpenPaymentHistory}
                  onOpenOrderForEdit={onOpenOrderForEdit}
                  onOpenCommissionDetail={onOpenCommissionDetail}
                  onCommissionReset={onCommissionReset}
                  onTogglePriority={onTogglePriority}
                  onCloseDebt={onCloseDebt}
                />
              ))}
              {virtualize && end < matched.length ? (
                <tr aria-hidden>
                  <td
                    colSpan={12}
                    style={{ height: (matched.length - end) * ROW_HEIGHT, padding: 0, border: 0 }}
                  />
                </tr>
              ) : null}
            </>
          )}
        </tbody>
      </table>
    </div>
  );
});
