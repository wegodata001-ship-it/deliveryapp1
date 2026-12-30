"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { applyPaymentIntentPlanAction } from "@/app/admin/payments-updated/payment-method-adjustment-actions";
import type { PaymentIntakeOrderRow } from "@/lib/payment-intake";
import type { PaymentIntakeCustomerPaymentRow } from "@/lib/payment-intake-customer-kpi";
import { buildPaymentMethodAdjustmentBootstrap } from "@/lib/payment-method-auto-adjustment";
import {
  planPaymentIntentAdjustments,
  resultingCustomerCreditUsd,
  resultingCustomerFeeUsd,
} from "@/lib/payment-method-payment-intent";
import { AdminFreeWindowFrame } from "@/components/admin/AdminFreeWindowFrame";
import type { PaymentBalanceCurrency } from "@/lib/payment-method-captured-balances";
import {
  AUTO_ADJUST_METHOD_KEYS,
  autoAdjustDraftsMatchPaymentLines,
  autoAdjustDraftsToIntents,
  buildAutoAdjustMethodTable,
  emptyAutoAdjustDrafts,
  seedAutoAdjustDraftsFromPaymentLines,
  summarizeAutoAdjustCapture,
  type AutoAdjustDraftSeed,
  type AutoAdjustMethodDraft,
  type AutoAdjustMethodKey,
} from "@/lib/payment-method-auto-adjust-seed";
import { paymentMethodRequiresIlsOnly } from "@/lib/payment-updated";
import { USD_CREDIT_OR_CHECK_ERROR } from "@/lib/payment-method-currency-rules";
import {
  formatCustomerNetBalanceUsd,
  projectCustomerNetBalanceUsd,
} from "@/lib/customer-account-balances-shared";
import { parsePaymentIntakeDollarRate } from "@/lib/payment-intake-dollar-rate";
import { autoAdjustDefaultGeometry } from "@/lib/admin-free-window-geometry";
import { resolvePaymentAutoAdjustWeek } from "@/lib/payment-intake-week-context";
import { normalizeAhWeekCode } from "@/lib/work-week";
import { fetchPaymentIntakeSnapshotClient } from "@/lib/payment-intake-client";
import { collectibleDebtFromIntakeSnapshot } from "@/lib/payment-intake-preview";

const METHOD_TITLES: Record<AutoAdjustMethodKey, string> = {
  CASH: "מזומן",
  BANK_TRANSFER: "העברה בנקאית",
  CREDIT: "אשראי",
  CHECK: "צ'קים",
  OTHER: "אחר",
};

const DEFAULT_REASON =
  "הלקוח רוצה לשלם באמצעי תשלום שונה מהמתוכנן בהזמנות הפתוחות";

function fmtMoney(currency: PaymentBalanceCurrency, n: number): string {
  const safe = Number.isFinite(n) ? n : 0;
  const formatted = safe.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return currency === "ILS" ? `₪${formatted}` : `$${formatted}`;
}

function fmtUsd(n: number): string {
  return fmtMoney("USD", n);
}

function parseAmount(raw: string): number {
  const n = Number(String(raw).replace(/,/g, "").trim());
  return Number.isFinite(n) && n > 0 ? n : 0;
}

type ExcessDestination = "credit" | "commission";

type PreviewState = {
  openDebtUsd: number;
  totalPayUsd: number;
  closesDebtUsd: number;
  overpaymentUsd: number;
  hasOverpayment: boolean;
  existingCreditUsd: number;
  resultingCreditUsd: number;
  existingCommissionUsd: number;
  resultingCommissionUsd: number;
  methodAllocation: Array<{
    method: string;
    label: string;
    currency: PaymentBalanceCurrency;
    amountNative: number;
    amountUsd: number;
    appliedUsd: number;
    excessUsd: number;
    grossIls: number | null;
    vatIls: number;
    netIls: number | null;
  }>;
  intents: Array<{
    method: string;
    currency: PaymentBalanceCurrency;
    amountNative: number;
    vatMode?: "EXEMPT" | "BEFORE_VAT" | "INCLUDING_VAT" | null;
    amountUsd: number;
    grossIls: number | null;
    vatIls: number;
    netIls: number | null;
  }>;
  moves: Array<{
    fromMethod: string;
    toMethod: string;
    fromLabel: string;
    toLabel: string;
    currency: PaymentBalanceCurrency;
    amountNative: number;
    amountUsd: number;
    exchangeRate: number | null;
  }>;
  orderChanges: Array<{
    orderId: string;
    orderNumber: string;
    dateYmd: string;
    fromMethod: string;
    fromLabel: string;
    toMethod: string;
    toLabel: string;
    moveUsd: number;
    availableUsd: number;
    partial: boolean;
  }>;
};

type Props = {
  open: boolean;
  customerId: string;
  customerName: string;
  customerCode: string | null;
  openDebtUsd: number;
  creditUsd: number;
  commissionUsd: number;
  orders: PaymentIntakeOrderRow[];
  customerPayments: PaymentIntakeCustomerPaymentRow[];
  weekCode: string;
  globalWeek: string;
  defaultWeekCode: string;
  paymentDateYmd: string;
  workCountry: string;
  exchangeRate?: string | null;
  draftPaymentLines?: AutoAdjustDraftSeed[];
  onClose: () => void;
  onApplied: (result: {
    adjustmentId: string;
    affectedOrders: number;
    intents: PreviewState["intents"];
    hasOverpayment: boolean;
    overpaymentUsd: number;
    closesDebtUsd: number;
    openDebtUsd: number;
    existingCreditUsd: number;
    resultingCreditUsd: number;
    existingCommissionUsd: number;
    resultingCommissionUsd: number;
    surplusDisposition: ExcessDestination | null;
    draftsUnchanged: boolean;
  }) => void | Promise<void | boolean>;
};

export function PaymentMethodAutoAdjustModal({
  open,
  customerId,
  customerName,
  customerCode,
  openDebtUsd,
  creditUsd,
  commissionUsd,
  orders,
  customerPayments,
  weekCode,
  globalWeek,
  defaultWeekCode,
  paymentDateYmd,
  workCountry,
  exchangeRate,
  draftPaymentLines,
  onClose,
  onApplied,
}: Props) {
  const [drafts, setDrafts] = useState<Record<AutoAdjustMethodKey, AutoAdjustMethodDraft>>(() => emptyAutoAdjustDrafts());
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [bootstrapDebt, setBootstrapDebt] = useState(openDebtUsd);
  const [bootstrapCredit, setBootstrapCredit] = useState(creditUsd);
  const [scopeOrders, setScopeOrders] = useState(orders);
  const [scopeDebt, setScopeDebt] = useState(openDebtUsd);
  const [scopeCredit, setScopeCredit] = useState(creditUsd);
  const [scopeCommission, setScopeCommission] = useState(commissionUsd);
  const [busy, setBusy] = useState<"bootstrap" | "preview" | "apply" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [excessDestination, setExcessDestination] = useState<ExcessDestination | null>(null);
  const [excessConfirmed, setExcessConfirmed] = useState(false);
  const [expanded, setExpanded] = useState<Partial<Record<AutoAdjustMethodKey, boolean>>>({});
  const applyingRef = useRef(false);
  const autoPreviewRef = useRef(false);
  const openedWeekRef = useRef(weekCode);
  const activeWeek = resolvePaymentAutoAdjustWeek(weekCode) ?? weekCode;
  const weekChangedManually =
    Boolean(normalizeAhWeekCode(activeWeek)) &&
    normalizeAhWeekCode(activeWeek) !== normalizeAhWeekCode(defaultWeekCode);

  const rateN = useMemo(() => parsePaymentIntakeDollarRate(exchangeRate), [exchangeRate]);
  const methodTable = useMemo(
    () => buildAutoAdjustMethodTable(drafts, draftPaymentLines, rateN),
    [drafts, draftPaymentLines, rateN],
  );
  const captureSummary = useMemo(
    () => summarizeAutoAdjustCapture(draftPaymentLines, rateN),
    [draftPaymentLines, rateN],
  );

  const liveTotalUsd = useMemo(() => {
    let total = 0;
    for (const row of methodTable) {
      if (row.netUsd == null) return null;
      total += row.netUsd;
    }
    return Math.round(total * 100) / 100;
  }, [methodTable]);

  const receivedUsd = useMemo(
    () => methodTable.reduce((sum, row) => sum + row.usd, 0),
    [methodTable],
  );
  const receivedIls = useMemo(
    () => methodTable.reduce((sum, row) => sum + row.ils, 0),
    [methodTable],
  );
  const hasIls = receivedIls > 0;
  const canCompute = liveTotalUsd != null && liveTotalUsd > 0 && (!hasIls || rateN != null);
  const estimatedIls =
    liveTotalUsd != null && rateN ? Math.round(liveTotalUsd * rateN * 100) / 100 : null;

  const draftLinesRef = useRef(draftPaymentLines);
  draftLinesRef.current = draftPaymentLines;
  const parentScopeRef = useRef({ orders, customerPayments, openDebtUsd, creditUsd, commissionUsd });
  parentScopeRef.current = { orders, customerPayments, openDebtUsd, creditUsd, commissionUsd };

  useEffect(() => {
    if (!open) {
      setPreview(null);
      setErr(null);
      setDrafts(emptyAutoAdjustDrafts());
      setExcessDestination(null);
      setExcessConfirmed(false);
      setExpanded({});
      applyingRef.current = false;
      autoPreviewRef.current = false;
      return;
    }

    openedWeekRef.current = activeWeek;
    setDrafts(seedAutoAdjustDraftsFromPaymentLines(draftLinesRef.current, rateN));
    setPreview(null);
    setErr(null);
    setExcessDestination(null);
    setExcessConfirmed(false);
    autoPreviewRef.current = true;
    const parent = parentScopeRef.current;
    setScopeOrders(parent.orders);
    setScopeDebt(parent.openDebtUsd);
    setScopeCredit(parent.creditUsd);
    setScopeCommission(parent.commissionUsd);
    setBootstrapDebt(parent.openDebtUsd);
    setBootstrapCredit(parent.creditUsd);
    setBusy("bootstrap");

    let cancelled = false;
    void fetchPaymentIntakeSnapshotClient(customerId, activeWeek, workCountry, { forceNetwork: true }).then((res) => {
      if (cancelled) return;
      if (!res.ok) {
        setBusy(null);
        if (res.error !== "aborted") setErr(res.error);
        return;
      }
      const collectible = collectibleDebtFromIntakeSnapshot(res.orders, res.openDebtSignedUsd);
      setScopeOrders(res.orders);
      setScopeDebt(collectible);
      setScopeCredit(res.creditBalanceUsd);
      setScopeCommission(res.commissionBalanceUsd);
      setBootstrapDebt(collectible);
      setBootstrapCredit(res.creditBalanceUsd);
      setBusy(null);
      void buildPaymentMethodAdjustmentBootstrap({
        orders: res.orders,
        customerPayments: res.customerPayments,
        exchangeRate: rateN,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [open, customerId, activeWeek, workCountry, rateN]);

  function updateDraft(key: AutoAdjustMethodKey, patch: Partial<AutoAdjustMethodDraft>) {
    setDrafts((prev) => ({ ...prev, [key]: { ...prev[key], ...patch } }));
    setPreview(null);
    setErr(null);
  }

  function originalCurrencyError(): string | null {
    if (parseAmount(drafts.CREDIT.usd) > 0 || parseAmount(drafts.CHECK.usd) > 0) {
      return USD_CREDIT_OR_CHECK_ERROR;
    }
    return null;
  }

  async function runCompute() {
    const currencyError = originalCurrencyError();
    if (currencyError) {
      setPreview(null);
      setErr(currencyError);
      return;
    }
    setBusy("preview");
    setErr(null);
    const intents = autoAdjustDraftsToIntents(drafts, draftPaymentLines);
    const plan = planPaymentIntentAdjustments({
      orders: scopeOrders,
      intents,
      exchangeRate: rateN,
      customerOpenDebtUsd: scopeDebt,
    });
    setBusy(null);
    if (!plan.ok) {
      setPreview(null);
      setErr(plan.error);
      return;
    }
    setPreview({
      openDebtUsd: plan.openDebtUsd,
      totalPayUsd: plan.totalPayUsd,
      closesDebtUsd: plan.closesDebtUsd,
      overpaymentUsd: plan.overpaymentUsd,
      hasOverpayment: plan.hasOverpayment,
      existingCreditUsd: scopeCredit,
      resultingCreditUsd: resultingCustomerCreditUsd(scopeCredit, plan.overpaymentUsd),
      existingCommissionUsd: scopeCommission,
      resultingCommissionUsd: resultingCustomerFeeUsd(scopeCommission, plan.overpaymentUsd),
      methodAllocation: plan.methodAllocation,
      intents: plan.intents,
      moves: plan.moves,
      orderChanges: plan.orderChanges.map((row) => ({
        orderId: row.orderId,
        orderNumber: row.orderNumber,
        dateYmd: row.dateYmd,
        fromMethod: row.fromMethod,
        fromLabel: row.fromLabel,
        toMethod: row.toMethod,
        toLabel: row.toLabel,
        moveUsd: row.moveUsd,
        availableUsd: row.availableUsd,
        partial: row.partial,
      })),
    });
    setExcessDestination(null);
    setExcessConfirmed(false);
  }

  useEffect(() => {
    if (!open || !autoPreviewRef.current || busy === "bootstrap" || preview || !canCompute) return;
    autoPreviewRef.current = false;
    void runCompute();
    // Auto-preview once after the captured amounts are seeded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, busy, preview, canCompute, drafts]);

  function backToEdit() {
    setPreview(null);
    setErr(null);
    setExcessDestination(null);
    setExcessConfirmed(false);
  }

  function appliedPayload(adjustmentId: string, affectedOrders: number) {
    if (!preview) return null;
    return {
      adjustmentId,
      affectedOrders,
      intents: preview.intents,
      hasOverpayment: preview.hasOverpayment,
      overpaymentUsd: preview.overpaymentUsd,
      closesDebtUsd: preview.closesDebtUsd,
      openDebtUsd: preview.openDebtUsd,
      existingCreditUsd: preview.existingCreditUsd,
      resultingCreditUsd: preview.resultingCreditUsd,
      existingCommissionUsd: preview.existingCommissionUsd,
      resultingCommissionUsd: preview.resultingCommissionUsd,
      surplusDisposition: preview.hasOverpayment ? excessDestination : null,
      draftsUnchanged: autoAdjustDraftsMatchPaymentLines(drafts, draftLinesRef.current, rateN),
    };
  }

  async function applyAll() {
    if (!preview || applyingRef.current || busy === "apply") return;
    if (openedWeekRef.current !== activeWeek) {
      setPreview(null);
      setErr("שבוע הקליטה השתנה. יש לחשב את ההתאמה מחדש.");
      return;
    }
    if (preview.hasOverpayment && !excessDestination) {
      setErr("יש לבחור לאן להעביר את העודף");
      return;
    }
    if (preview.hasOverpayment && !excessConfirmed) {
      setErr("יש לאשר במפורש את העברת העודף");
      return;
    }
    const currencyError = originalCurrencyError();
    if (currencyError) {
      setErr(currencyError);
      return;
    }
    applyingRef.current = true;
    setBusy("apply");
    setErr(null);

    if (preview.hasOverpayment) {
      const payload = appliedPayload("", preview.orderChanges.length);
      if (!payload) {
        applyingRef.current = false;
        setBusy(null);
        return;
      }
      const ok = await onApplied(payload);
      if (ok === false) {
        applyingRef.current = false;
        setBusy(null);
        setErr("השמירה נכשלה — העודף לא נשמר. אפשר לנסות שוב.");
        return;
      }
      setBusy(null);
      return;
    }

    const res = await applyPaymentIntentPlanAction({
      customerId,
      weekCode: activeWeek,
      workCountry,
      exchangeRate: rateN,
      intents: preview.intents.map((intent) => ({
        method: intent.method,
        currency: intent.currency,
        amountNative: intent.amountNative,
        vatMode: intent.vatMode,
      })),
      reasonText: DEFAULT_REASON,
    });
    if (!res.ok) {
      applyingRef.current = false;
      setBusy(null);
      setErr(res.error);
      return;
    }
    const payload = appliedPayload(res.adjustmentId, res.affectedOrders);
    if (payload) await onApplied(payload);
    setBusy(null);
  }

  if (!open) return null;

  const debt = preview?.openDebtUsd ?? bootstrapDebt ?? scopeDebt;
  const credit = preview?.existingCreditUsd ?? bootstrapCredit ?? scopeCredit;
  const applyUsd = preview?.totalPayUsd ?? liveTotalUsd ?? 0;
  const netAfter = projectCustomerNetBalanceUsd({
    openDebtUsd: debt,
    availableCreditUsd: credit,
    applyUsd,
  });
  const netTone = netAfter < -0.01 ? "debt" : netAfter > 0.01 ? "credit" : "balanced";
  const customerLabel = customerCode
    ? `${customerName || "—"} #${customerCode}`
    : customerName || "—";
  const remainingDebtUsd = Math.max(0, Math.round((debt - Math.min(applyUsd, debt)) * 100) / 100);
  const creditAfterUsd = netAfter > 0.01 ? netAfter : 0;
  const overpaymentUsd = preview?.overpaymentUsd ?? Math.max(0, applyUsd - debt);

  return (
    <div className="adm-cash-modal-backdrop pm-adjust-backdrop pm-adjust-backdrop--free" role="presentation">
      <div>
        <AdminFreeWindowFrame
          title={
            <div className="pm-adjust-window-title">
              <strong>התאמה אוטומטית של אמצעי תשלום</strong>
              <div className="pm-adjust-window-meta">
                <span>{customerLabel}</span>
                <span className="pm-adjust-week-badge" dir="ltr">
                  שבוע התאמה פעיל: {activeWeek}
                </span>
                {weekChangedManually ? <span className="pm-adjust-week-manual">שבוע שנבחר ידנית</span> : null}
                <span dir="ltr">שבוע גלובלי במערכת: {normalizeAhWeekCode(globalWeek) ?? globalWeek}</span>
                {rateN ? <span dir="ltr">שער דולר: {rateN.toFixed(4)}</span> : null}
                <span dir="ltr">תאריך קליטה: {paymentDateYmd || "—"}</span>
              </div>
            </div>
          }
          isTop
          onClose={onClose}
          storageKey="wego.payment-auto-adjust.window"
          panelClassName="payment-method-adjust-window"
          bodyClassName="payment-method-adjust-window__body"
          allowMinimize
          defaultGeometry={autoAdjustDefaultGeometry}
        >
          <div
            className="payment-method-adjust-modal payment-method-adjust-modal--paynow"
            dir="rtl"
            data-auto-adjust-week={activeWeek}
            data-auto-adjust-debt={debt.toFixed(2)}
          >
            <div className="payment-method-adjust-modal__body">
              {busy === "bootstrap" ? (
                <p className="pm-adjust-loading">טוען נתוני התאמה לשבוע {activeWeek}...</p>
              ) : null}
              <div className="pm-adjust-kpi-grid">
                <div className={`pm-adjust-kpi-card ${debt > 0.02 ? "pm-adjust-kpi-card--debt" : "pm-adjust-kpi-card--muted"}`}>
                  <span>חוב לפני התשלום</span>
                  <strong dir="ltr">{fmtUsd(debt)}</strong>
                </div>
                <div className="pm-adjust-kpi-card pm-adjust-kpi-card--pay">
                  <span>תשלום נוכחי</span>
                  <strong dir="ltr">{fmtUsd(applyUsd)}</strong>
                </div>
                <div className={`pm-adjust-kpi-card ${remainingDebtUsd > 0.02 ? "pm-adjust-kpi-card--debt" : "pm-adjust-kpi-card--muted"}`}>
                  <span>יתרת חוב לאחר התשלום</span>
                  <strong dir="ltr">{fmtUsd(remainingDebtUsd)}</strong>
                </div>
                <div className={`pm-adjust-kpi-card ${creditAfterUsd > 0.01 || credit > 0.01 ? "pm-adjust-kpi-card--credit" : "pm-adjust-kpi-card--muted"}`}>
                  <span>יתרת זכות</span>
                  <strong dir="ltr">{creditAfterUsd > 0.01 ? `+${fmtUsd(creditAfterUsd)}` : fmtUsd(credit)}</strong>
                </div>
                {overpaymentUsd > 0.02 ? (
                  <div className="pm-adjust-kpi-card pm-adjust-kpi-card--warn">
                    <span>תשלום יתר</span>
                    <strong dir="ltr">{fmtUsd(overpaymentUsd)}</strong>
                  </div>
                ) : null}
              </div>

              <section className="pm-paynow-panel">
                <h4>אמצעי התשלום שהוזנו בקליטה</h4>
                <div className="pm-adjust-table-wrap">
                  <table className="pm-adjust-capture-table">
                    <thead>
                      <tr>
                        <th>אמצעי תשלום</th>
                        <th>סכום דולר</th>
                        <th>סכום שקל</th>
                        <th>הגדרת מע״מ</th>
                        <th>רכיב מע״מ</th>
                        <th>נטו בדולר</th>
                      </tr>
                    </thead>
                    <tbody>
                      {AUTO_ADJUST_METHOD_KEYS.filter((method) => {
                        const draft = drafts[method];
                        return parseAmount(draft.usd) > 0 || parseAmount(draft.ils) > 0;
                      }).map((method) => {
                        const draft = drafts[method];
                        const row = methodTable.find((item) => item.method === method);
                        const details = row?.details ?? [];
                        const canExpand = details.length > 1 || details.some((item) => item.checks.length > 0 || item.usdNote || item.ilsNote);
                        return (
                          <Fragment key={method}>
                            <tr className={`pm-adjust-method-row pm-adjust-method-row--${method.toLowerCase()}`}>
                              <td data-label="אמצעי תשלום">
                                <div className="pm-adjust-method-cell">
                                  <strong>{METHOD_TITLES[method]}</strong>
                                  {canExpand ? (
                                    <button
                                      type="button"
                                      className="pm-adjust-expand"
                                      onClick={() => setExpanded((prev) => ({ ...prev, [method]: !prev[method] }))}
                                    >
                                      {expanded[method] ? "הסתר פירוט" : `פירוט ${details.length}`}
                                    </button>
                                  ) : null}
                                </div>
                              </td>
                              <td data-label="סכום דולר">
                                {paymentMethodRequiresIlsOnly(method) ? (
                                  <span className="pm-adjust-muted">—</span>
                                ) : (
                                  <label className="pm-paynow-amount">
                                    <span className="sr-only">סכום דולר {METHOD_TITLES[method]}</span>
                                    <span className="pm-paynow-amount__prefix" aria-hidden>
                                      $
                                    </span>
                                    <input
                                      dir="ltr"
                                      inputMode="decimal"
                                      value={draft.usd}
                                      placeholder="0.00"
                                      disabled={busy != null}
                                      onChange={(e) => updateDraft(method, { usd: e.target.value })}
                                    />
                                  </label>
                                )}
                              </td>
                              <td data-label="סכום שקל">
                                <label className="pm-paynow-amount">
                                  <span className="sr-only">סכום שקל {METHOD_TITLES[method]}</span>
                                  <span className="pm-paynow-amount__prefix" aria-hidden>
                                    ₪
                                  </span>
                                  <input
                                    dir="ltr"
                                    inputMode="decimal"
                                    value={draft.ils}
                                    placeholder="0.00"
                                    disabled={busy != null}
                                    onChange={(e) => updateDraft(method, { ils: e.target.value })}
                                  />
                                </label>
                              </td>
                              <td data-label="הגדרת מע״מ">{row ? row.vatLabel : <span className="pm-adjust-muted">—</span>}</td>
                              <td data-label="רכיב מע״מ"><span dir="ltr">{row && row.vatIls > 0.005 ? fmtMoney("ILS", row.vatIls) : "—"}</span></td>
                              <td data-label="נטו בדולר" className="pm-adjust-net-usd"><span dir="ltr">{row?.netUsd != null ? fmtUsd(row.netUsd) : "—"}</span></td>
                            </tr>
                            {expanded[method]
                              ? details.map((detail) => (
                                  <tr key={detail.id} className="pm-adjust-detail-row">
                                    <td colSpan={6}>
                                      <div className="pm-adjust-detail">
                                        <span>
                                          {detail.usd > 0 ? fmtUsd(detail.usd) : null}
                                          {detail.usd > 0 && detail.ils > 0 ? " + " : null}
                                          {detail.ils > 0 ? fmtMoney("ILS", detail.ils) : null}
                                        </span>
                                        {detail.checks.length > 0 ? (
                                          <span>
                                            צ׳קים:{" "}
                                            {detail.checks
                                              .map((check) => `${check.checkNumber || "—"} · ${check.dueDateYmd || "—"} · ${check.amount || "—"}`)
                                              .join(" | ")}
                                          </span>
                                        ) : null}
                                        {detail.usdNote || detail.ilsNote ? (
                                          <span>הערה: {detail.usdNote || detail.ilsNote}</span>
                                        ) : null}
                                      </div>
                                    </td>
                                  </tr>
                                ))
                              : null}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>

              {preview ? (
                <section className="pm-paynow-panel pm-paynow-panel--preview">
                  {preview.hasOverpayment ? (
                    <div className="pm-adjust-result pm-adjust-result--credit">
                      <strong>יתרת זכות לאחר התשלום</strong>
                      <span dir="ltr">{fmtUsd(preview.overpaymentUsd)}</span>
                    </div>
                  ) : remainingDebtUsd > 0.02 ? (
                    <div className="pm-adjust-result pm-adjust-result--debt">
                      <strong>יתרת חוב לאחר התשלום</strong>
                      <span dir="ltr">{fmtUsd(remainingDebtUsd)}</span>
                    </div>
                  ) : (
                    <div className="pm-adjust-status pm-adjust-status--info">
                      <strong>התאמה מוצעת</strong>
                      <p>המערכת חישבה לפי FIFO אילו הזמנות לעדכן. עדיין לא נשמר שינוי — רק לאחר אישור.</p>
                    </div>
                  )}
                  {preview.moves.length > 0 ? (
                    <div className="pm-adjust-status pm-adjust-status--overpay">
                      <strong>חריגה באמצעי תשלום</strong>
                      <p>יש לאשר את ההתאמה כדי לעדכן את האמצעים המתוכננים לפי התשלום שהוזן.</p>
                    </div>
                  ) : null}

                  {preview.moves.length > 0 ? (
                    <div className="pm-paynow-table-wrap">
                      <table className="pm-paynow-table">
                        <thead>
                          <tr>
                            <th>אמצעי נוכחי</th>
                            <th>אמצעי חדש</th>
                            <th>סכום להתאמה</th>
                          </tr>
                        </thead>
                        <tbody>
                          {preview.moves.map((row) => (
                            <tr key={`${row.fromMethod}-${row.toMethod}-${row.currency}`}>
                              <td data-label="אמצעי נוכחי">{row.fromLabel}</td>
                              <td data-label="אמצעי חדש">{row.toLabel}</td>
                              <td data-label="סכום להתאמה" className="pm-paynow-table__move">
                                <span dir="ltr">{fmtUsd(row.amountUsd)}</span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}

                  {preview.orderChanges.length > 0 ? (
                    <div className="pm-paynow-table-wrap">
                      <table className="pm-paynow-table">
                        <thead>
                          <tr>
                            <th>הזמנה</th>
                            <th>סכום פתוח</th>
                            <th>אמצעי נוכחי</th>
                            <th>אמצעי חדש</th>
                            <th>סכום להתאמה</th>
                          </tr>
                        </thead>
                        <tbody>
                          {preview.orderChanges.map((row) => (
                            <tr key={row.orderId}>
                              <td data-label="הזמנה" className="pm-paynow-table__order">
                                <span dir="ltr">{row.orderNumber}</span>
                              </td>
                              <td data-label="סכום פתוח"><span dir="ltr">{fmtUsd(row.availableUsd)}</span></td>
                              <td data-label="אמצעי נוכחי">{row.fromLabel}</td>
                              <td data-label="אמצעי חדש">{row.toLabel}</td>
                              <td data-label="סכום להתאמה" className="pm-paynow-table__move">
                                <span dir="ltr">{fmtUsd(row.moveUsd)}</span>
                                {row.partial ? <small>מתוך {fmtUsd(row.availableUsd)}</small> : null}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}

                  {preview.hasOverpayment ? (
                    <div className="pm-adjust-excess">
                      <h4>לאן להעביר את העודף?</h4>
                      <div className="pm-adjust-excess__destinations" role="radiogroup" aria-label="יעד העודף">
                        <label className={excessDestination === "credit" ? "is-selected" : undefined}>
                          <input
                            type="radio"
                            name="pm-excess-destination"
                            checked={excessDestination === "credit"}
                            disabled={busy != null}
                            onChange={() => {
                              setExcessDestination("credit");
                              setExcessConfirmed(false);
                              setErr(null);
                            }}
                          />
                          <span>יתרת זכות ללקוח</span>
                        </label>
                        <label className={excessDestination === "commission" ? "is-selected" : undefined}>
                          <input
                            type="radio"
                            name="pm-excess-destination"
                            checked={excessDestination === "commission"}
                            disabled={busy != null}
                            onChange={() => {
                              setExcessDestination("commission");
                              setExcessConfirmed(false);
                              setErr(null);
                            }}
                          />
                          <span>הוסף לעמלות</span>
                        </label>
                      </div>
                      {excessDestination ? (
                        <label className="pm-adjust-excess__confirm">
                          <input
                            type="checkbox"
                            checked={excessConfirmed}
                            disabled={busy != null}
                            onChange={(e) => {
                              setExcessConfirmed(e.target.checked);
                              setErr(null);
                            }}
                          />
                          <span>
                            {excessDestination === "credit"
                              ? `אני מאשר/ת להעביר ${fmtUsd(preview.overpaymentUsd)} ליתרת זכות`
                              : `אני מאשר/ת להוסיף ${fmtUsd(preview.overpaymentUsd)} לעמלות`}
                          </span>
                        </label>
                      ) : null}
                    </div>
                  ) : (
                    <p className="pm-adjust-not-payment">
                      ההתאמה משנה רק אמצעי תשלום מתוכנן בהזמנות. היא אינה תשלום ואינה סוגרת חוב.
                    </p>
                  )}
                </section>
              ) : null}

              {err ? <p className="payment-method-adjust-modal__err">{err}</p> : null}
            </div>

            <div className="pm-adjust-sticky-summary">
              <div>
                <span>התקבל בפועל בדולר</span>
                <strong dir="ltr">{fmtUsd(receivedUsd || captureSummary.receivedUsd)}</strong>
              </div>
              <div>
                <span>התקבל בפועל בשקל</span>
                <strong dir="ltr">{fmtMoney("ILS", receivedIls || captureSummary.receivedIls)}</strong>
              </div>
              <div>
                <span>סה״כ לסגירת חוב בדולר</span>
                <strong dir="ltr">
                  {preview
                    ? fmtUsd(preview.closesDebtUsd)
                    : liveTotalUsd != null
                      ? fmtUsd(Math.min(liveTotalUsd, debt))
                      : "—"}
                </strong>
              </div>
              {(preview?.hasOverpayment || (liveTotalUsd != null && liveTotalUsd > debt + 0.02)) ? (
                <div>
                  <span>תשלום יתר</span>
                  <strong dir="ltr">
                    {fmtUsd(preview?.overpaymentUsd ?? Math.max(0, (liveTotalUsd ?? 0) - debt))}
                  </strong>
                </div>
              ) : null}
              <div>
                <span>שווי משוערך בשקלים</span>
                <strong dir="ltr">
                  {preview && rateN
                    ? fmtMoney("ILS", Math.round(preview.closesDebtUsd * rateN * 100) / 100)
                    : estimatedIls != null
                      ? fmtMoney("ILS", estimatedIls)
                      : "—"}
                </strong>
              </div>
              <div className={`pm-adjust-net pm-adjust-net--${netTone}`}>
                <span>יתרת לקוח</span>
                <strong dir="ltr">{formatCustomerNetBalanceUsd(netAfter)}</strong>
              </div>
            </div>

            <div className="payment-method-adjust-modal__footer">
              {!preview ? (
                <>
                  <button type="button" className="adm-btn" disabled={busy != null} onClick={onClose}>
                    ביטול
                  </button>
                  <button
                    type="button"
                    className="adm-btn adm-btn--primary"
                    disabled={busy != null || !canCompute}
                    onClick={() => void runCompute()}
                  >
                    {busy === "preview" ? "מחשב התאמה..." : "חשב התאמה"}
                  </button>
                </>
              ) : (
                <>
                  <button type="button" className="adm-btn" disabled={busy != null} onClick={backToEdit}>
                    חזרה לעריכה
                  </button>
                  <button
                    type="button"
                    className="adm-btn adm-btn--primary"
                    disabled={
                      busy === "apply" ||
                      (Boolean(preview?.hasOverpayment) && (!excessDestination || !excessConfirmed))
                    }
                    onClick={() => void applyAll()}
                  >
                    {busy === "apply" ? "מבצע התאמה..." : "אשר התאמה"}
                  </button>
                </>
              )}
            </div>
          </div>
        </AdminFreeWindowFrame>
      </div>
    </div>
  );
}
