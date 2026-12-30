"use client";

import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { CommissionMovementRow } from "@/lib/customer-commission-ledger";
import type { OrderCommissionBreakdown } from "@/lib/order-commission-ssot";
import { fetchCustomerCommissionLedgerClient } from "@/lib/payment-intake-client";
import { formatUsdDisplay } from "@/lib/money-format";
import {
  formatCommissionSignedCompact,
  toCommissionLineageRow,
} from "@/lib/commission-lineage-view";
import { CommissionLineageTable } from "@/components/admin/CommissionLineageTable";
import { AdminFreeWindowFrame } from "@/components/admin/AdminFreeWindowFrame";
import { commissionDetailsDefaultGeometry } from "@/lib/admin-free-window-geometry";

const COMMISSION_DETAILS_WINDOW_STORAGE_KEY = "wego.commission-details.window";

type Props = {
  open: boolean;
  customerId: string | null;
  customerLabel?: string | null;
  previewBalanceUsd?: number | null;
  toYmd?: string | null;
  country?: string | null;
  onClose: () => void;
  onOpenOrderDetail?: (orderId: string, orderNumber: string) => void;
  onOpenPayment?: (paymentId: string, paymentCode: string) => void;
};

export function CommissionBalancePopover({
  open,
  customerId,
  customerLabel,
  previewBalanceUsd,
  toYmd,
  country,
  onClose,
  onOpenOrderDetail,
  onOpenPayment,
}: Props) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [movements, setMovements] = useState<CommissionMovementRow[]>([]);
  const [orderRows, setOrderRows] = useState<
    Array<OrderCommissionBreakdown & { orderNumber: string }>
  >([]);
  const [orderSummary, setOrderSummary] = useState({
    baseUsd: 0,
    adjustmentsUsd: 0,
    currentUsd: 0,
  });
  const [savedBalanceUsd, setSavedBalanceUsd] = useState(0);

  const load = useCallback(async () => {
    const cid = customerId?.trim();
    if (!cid) return;
    setBusy(true);
    setErr(null);
    const res = await fetchCustomerCommissionLedgerClient(cid, toYmd, country);
    setBusy(false);
    if (!res.ok) {
      setErr(res.error);
      return;
    }
    setMovements(res.movements);
    setOrderRows(res.orderRows);
    setOrderSummary(res.orderSummary);
    setSavedBalanceUsd(res.currentBalanceUsd);
  }, [customerId, toYmd, country]);

  useEffect(() => {
    if (!open || !customerId?.trim()) return;
    void load();
  }, [open, customerId, load]);

  if (!open) return null;

  const footerBalance =
    previewBalanceUsd != null && Math.abs(previewBalanceUsd - savedBalanceUsd) > 0.01
      ? previewBalanceUsd
      : savedBalanceUsd;

  const lineageRows = movements.map((row) => ({
    ...toCommissionLineageRow({
      id: row.id,
      dateYmd: row.dateYmd,
      kind: row.kind ?? (row.type === "ORDER_COMMISSION" ? "ORIGINAL" : row.amountUsd >= 0 ? "ADD" : "REMOVE"),
      typeLabel: row.isCancelled ? `${row.actionLabel} (מבוטל)` : row.actionLabel,
      amountUsd: row.amountUsd,
      sourceDocument: row.sourceDocument,
      orderId: row.orderId,
      orderNumber: row.orderNumber,
      paymentId: row.paymentId,
      paymentCode: row.paymentCode,
      reason: row.isCancelled ? "מבוטל" : row.reason,
      createdByName: row.createdByName,
      countsTowardBalance: row.countsTowardBalance,
    }),
    isCancelled: row.isCancelled,
    countsTowardBalance: row.countsTowardBalance,
  }));

  const title = `פירוט עמלות${customerLabel ? ` — ${customerLabel}` : ""}`;
  const windowNode = (
    <div className="commission-details-backdrop" role="presentation" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()}>
        <AdminFreeWindowFrame
          title={<h2 className="adm-win-title">{title}</h2>}
          isTop
          onClose={onClose}
          storageKey={COMMISSION_DETAILS_WINDOW_STORAGE_KEY}
          panelClassName="commission-details-window"
          bodyClassName="commission-details-window__body"
          allowMinimize
          defaultGeometry={commissionDetailsDefaultGeometry}
        >
          <div className="commission-balance-popover commission-balance-popover--window" dir="rtl">
            {busy ? <p className="payment-modal-hint">טוען…</p> : null}
            {err ? <p className="payment-modal-err">{err}</p> : null}

            {!busy && !err ? (
              <>
                <div className="commission-order-summary">
                  <div>
                    <span>עמלות מקוריות</span>
                    <strong dir="ltr">{formatUsdDisplay(orderSummary.baseUsd)}</strong>
                  </div>
                  <div>
                    <span>שינויים</span>
                    <strong dir="ltr">{formatCommissionSignedCompact(orderSummary.adjustmentsUsd)}</strong>
                  </div>
                  <div>
                    <span>עמלות נוכחיות</span>
                    <strong dir="ltr">{formatUsdDisplay(orderSummary.currentUsd)}</strong>
                  </div>
                </div>

                <p className="commission-lineage-total">
                  סה״כ עמלות נוכחי:{" "}
                  <strong dir="ltr">{formatUsdDisplay(footerBalance)}</strong>
                </p>

                <h5 className="commission-balance-popover__subhead">פירוט הזמנות</h5>
                {orderRows.length > 0 ? (
                  <div className="commission-balance-popover__table-wrap commission-balance-popover__table-wrap--orders">
                    <table className="commission-balance-popover__table commission-orders-table" dir="rtl">
                      <thead>
                        <tr>
                          <th>הזמנה</th>
                          <th className="pm-num">מקורית</th>
                          <th className="pm-num">שינויים</th>
                          <th className="pm-num">נוכחית</th>
                        </tr>
                      </thead>
                      <tbody>
                        {orderRows.map((row) => (
                          <tr key={row.orderId}>
                            <td dir="ltr" className="pm-mono commission-nowrap">
                              {onOpenOrderDetail ? (
                                <button
                                  type="button"
                                  className="payment-modal-order-num-btn"
                                  onClick={() => onOpenOrderDetail(row.orderId, row.orderNumber)}
                                >
                                  {row.orderNumber}
                                </button>
                              ) : (
                                row.orderNumber
                              )}
                            </td>
                            <td dir="ltr" className="pm-num">
                              {formatUsdDisplay(row.baseCommissionUsd)}
                            </td>
                            <td
                              dir="ltr"
                              className={[
                                "pm-num",
                                row.adjustmentsUsd > 0.01
                                  ? "commission-movement--credit"
                                  : row.adjustmentsUsd < -0.01
                                    ? "commission-movement--debit"
                                    : "",
                              ].join(" ")}
                            >
                              {row.hasAdjustments ? formatCommissionSignedCompact(row.adjustmentsUsd) : "$0"}
                            </td>
                            <td dir="ltr" className="pm-num pm-num--strong">
                              {formatUsdDisplay(row.currentCommissionUsd)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="payment-modal-hint">אין הזמנות עם עמלות</p>
                )}

                <h5 className="commission-balance-popover__subhead">היסטוריית תנועות עמלות</h5>
                <CommissionLineageTable
                  rows={lineageRows}
                  onOpenOrder={onOpenOrderDetail}
                  onOpenPayment={onOpenPayment}
                />
              </>
            ) : null}
          </div>
        </AdminFreeWindowFrame>
      </div>
    </div>
  );

  if (typeof document === "undefined") return windowNode;
  return createPortal(windowNode, document.body);
}
