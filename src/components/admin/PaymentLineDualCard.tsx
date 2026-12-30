"use client";

import { memo, type Ref } from "react";
import {
  calculatePaymentLine,
  coercePaymentLineToIlsOnly,
  derivePaymentAmountSlots,
  effectiveVatModeForLine,
  linePaymentMethod,
  normalizePaymentLine,
  paymentMethodAllowsVatMode,
  paymentMethodRequiresIlsOnly,
  paymentSlotsToAmounts,
  roundMoney2,
  vatModeForPaymentMethodChange,
  type PaymentAmountSlot,
  type PaymentLine,
  type PaymentLineCheck,
  type PaymentLineCurrency,
  type PaymentLineMethod,
  type PaymentLineVatMode,
  DEFAULT_VAT_RATE,
} from "@/lib/payment-updated";
import { convertUsdToIlsWithAddedVat } from "@/lib/usd-balance-ils-vat";
import { formatVatPercentLabel } from "@/lib/vat";
import { formatMoneyAmount, formatIlsDisplay, formatUsdDisplay, sanitizeMoneyInput } from "@/lib/money-format";
import { AnimatedMoneyValue } from "@/components/ui/AnimatedMoneyValue";
import { MoneyInput } from "@/components/ui/MoneyInput";
import { ChevronDown, ChevronUp, CreditCard, X } from "lucide-react";
import { usePaymentMethodCatalog } from "@/components/admin/PaymentMethodCatalogProvider";

const fmtFooterAmount = formatMoneyAmount;

function vatModeLabel(v: PaymentLineVatMode): string {
  if (v === "EXEMPT") return "פטור ממע״מ";
  if (v === "BEFORE_VAT") return "לפני מע״מ (לא כולל)";
  return "כולל מע״מ";
}

function lineNote(line: PaymentLine): string {
  const n = normalizePaymentLine(line);
  return (n.note ?? n.usdNote ?? n.ilsNote ?? "").trim();
}

function sanitizeCheckNumberInput(raw: string): string {
  return raw.replace(/\D/g, "").slice(0, 24);
}

function checkFieldMissingNumber(ch: PaymentLineCheck): boolean {
  return !String(ch.checkNumber ?? "").trim();
}

function checkFieldMissingDue(ch: PaymentLineCheck): boolean {
  const y = (ch.dueDateYmd ?? "").trim();
  return !y || !/^\d{4}-\d{2}-\d{2}$/.test(y);
}

function checkFieldMissingAmount(ch: PaymentLineCheck): boolean {
  const a = typeof ch.amount === "number" && Number.isFinite(ch.amount) ? ch.amount : NaN;
  return !Number.isFinite(a) || a <= 0;
}

type CheckBlockProps = {
  currencySym: string;
  checks: PaymentLineCheck[];
  highlightInvalid: boolean;
  onAdd: () => void;
  onRemove: (checkId: string) => void;
  onUpdate: (checkId: string, patch: Partial<PaymentLineCheck>) => void;
  readOnly?: boolean;
};

function PaymentCheckBlock({
  currencySym,
  checks,
  highlightInvalid,
  onAdd,
  onRemove,
  onUpdate,
  readOnly = false,
}: CheckBlockProps) {
  return (
    <div className="payment-upd-checks" dir="rtl">
      <div className="payment-upd-checks-header">
        <span className="payment-upd-checks-header-icon" aria-hidden>
          <CreditCard size={16} strokeWidth={1.75} />
        </span>
        <span className="payment-upd-checks-header-title">פרטי צ׳יקים</span>
      </div>
      {checks.length === 0 ? (
        readOnly ? null : (
        <button type="button" className="payment-upd-check-add-row" onClick={onAdd}>
          + הוסף צ׳יק
        </button>
        )
      ) : (
        <>
          <div className="payment-upd-check-cards">
            {checks.map((ch, chi) => (
              <div className="payment-upd-check-card" key={ch.id}>
                <div className="payment-upd-check-card-head">
                  <span className="payment-upd-check-card-title">צ׳יק #{chi + 1}</span>
                  {checks.length > 1 && !readOnly ? (
                    <button
                      type="button"
                      className="payment-upd-check-card-remove"
                      aria-label="הסר צ׳יק"
                      onClick={() => onRemove(ch.id)}
                    >
                      <X size={15} strokeWidth={1.75} aria-hidden />
                    </button>
                  ) : null}
                </div>
                <div className="payment-upd-check-card-body">
                  <label className="payment-upd-check-field">
                    <span className="payment-upd-check-field-lbl">מס׳ צ׳יק</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      dir="ltr"
                      className={[
                        "payment-upd-check-inp",
                        highlightInvalid && checkFieldMissingNumber(ch) ? "payment-upd-check-inp--err" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      value={ch.checkNumber}
                      onChange={(e) =>
                        onUpdate(ch.id, { checkNumber: sanitizeCheckNumberInput(e.target.value) })
                      }
                      autoComplete="off"
                      readOnly={readOnly}
                    />
                  </label>
                  <label className="payment-upd-check-field">
                    <span className="payment-upd-check-field-lbl">תאריך פרעון</span>
                    <input
                      type="date"
                      dir="ltr"
                      className={[
                        "payment-upd-check-inp payment-upd-check-inp--date",
                        highlightInvalid && checkFieldMissingDue(ch) ? "payment-upd-check-inp--err" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      value={ch.dueDateYmd}
                      onChange={(e) => onUpdate(ch.id, { dueDateYmd: e.target.value })}
                      readOnly={readOnly}
                    />
                  </label>
                  <label className="payment-upd-check-field">
                    <span className="payment-upd-check-field-lbl">סכום צ׳יק</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      dir="ltr"
                      className={[
                        "payment-upd-check-inp",
                        highlightInvalid && checkFieldMissingAmount(ch) ? "payment-upd-check-inp--err" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      value={ch.amount === "" ? "" : String(ch.amount)}
                      onChange={(e) => {
                        const raw = sanitizeMoneyInput(e.target.value);
                        if (!raw) onUpdate(ch.id, { amount: "" });
                        else onUpdate(ch.id, { amount: Number(raw) });
                      }}
                      readOnly={readOnly}
                    />
                  </label>
                </div>
              </div>
            ))}
          </div>
          {readOnly ? null : (
          <button type="button" className="payment-upd-check-add-row" onClick={onAdd}>
            + הוסף צ׳יק נוסף
          </button>
          )}
          <div className="payment-upd-checks-summary" dir="rtl">
            <span className="payment-upd-checks-summary-lbl">סה״כ צ׳יקים</span>
            <span className="payment-upd-checks-summary-val" dir="ltr">
              {currencySym}{" "}
              {fmtFooterAmount(
                roundMoney2(
                  checks.reduce((acc, c) => {
                    const n = typeof c.amount === "number" && Number.isFinite(c.amount) ? c.amount : 0;
                    return acc + n;
                  }, 0),
                ),
              )}
            </span>
          </div>
        </>
      )}
    </div>
  );
}

export type PaymentLineDualCardProps = {
  line: PaymentLine;
  ordinal: number;
  isLatest: boolean;
  /** false לתשלום קיים — לא להציג תג «חדש» */
  showNewTag?: boolean;
  rateN: number;
  highlightInvalidChecks: boolean;
  firstAmountInputRef?: Ref<HTMLInputElement>;
  onUpdate: (patch: Partial<PaymentLine>) => void;
  onRemove: () => void;
  onEnterInFirstAmount?: () => void;
  /** הגבלת אמצעי תשלום לפי חלוקת "תשלום מורכב" של ההזמנות. null = ללא הגבלה */
  allowedMethods?: string[] | null;
  collapsed?: boolean;
  collapsible?: boolean;
  onToggleCollapsed?: () => void;
  readOnly?: boolean;
};

function slotAmountLabel(slot: PaymentAmountSlot): string | null {
  if (slot.amount === "" || slot.amount == null) return null;
  const n = typeof slot.amount === "number" ? slot.amount : Number(slot.amount);
  if (!Number.isFinite(n) || n === 0) return null;
  return slot.currency === "ILS" ? `₪${fmtFooterAmount(n)}` : `$${fmtFooterAmount(n)}`;
}

export const PaymentLineDualCard = memo(function PaymentLineDualCard({
  line,
  ordinal,
  isLatest,
  showNewTag = true,
  rateN,
  highlightInvalidChecks,
  firstAmountInputRef,
  onUpdate,
  onRemove,
  onEnterInFirstAmount,
  allowedMethods,
  collapsed = false,
  collapsible = false,
  onToggleCollapsed,
  readOnly = false,
}: PaymentLineDualCardProps) {
  const { optionsForValue: paymentMethodOptionsForValue } = usePaymentMethodCatalog();
  const p = normalizePaymentLine(line);
  const payMethod = linePaymentMethod(p);
  const ilsOnly = paymentMethodRequiresIlsOnly(payMethod);
  const allowsVatMode = paymentMethodAllowsVatMode(payMethod);
  const effectiveVatMode = effectiveVatModeForLine(p);
  const calc = calculatePaymentLine(p, rateN, DEFAULT_VAT_RATE);
  const sharedNote = lineNote(p);
  const [slot1, slot2] = derivePaymentAmountSlots(p);

  const applySlots = (s1: PaymentAmountSlot, s2: PaymentAmountSlot) => {
    onUpdate(paymentSlotsToAmounts(s1, s2));
  };

  const updateSlot = (index: 1 | 2, patch: Partial<PaymentAmountSlot>) => {
    if (index === 1) applySlots({ ...slot1, ...patch }, slot2);
    else applySlots(slot1, { ...slot2, ...patch });
  };

  const patchChecks = (
    side: "usd" | "ils",
    updater: (checks: PaymentLineCheck[]) => PaymentLineCheck[],
  ) => {
    const key = side === "usd" ? "usdChecks" : "ilsChecks";
    const cur = (side === "usd" ? p.usdChecks : p.ilsChecks) ?? [];
    onUpdate({ [key]: updater(cur) } as Partial<PaymentLine>);
  };

  const ensureCheckRow = (side: "usd" | "ils") => {
    const key = side === "usd" ? "usdChecks" : "ilsChecks";
    const cur = (side === "usd" ? p.usdChecks : p.ilsChecks) ?? [];
    const id = `chk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    onUpdate({
      [key]: [...cur, { id, checkNumber: "", dueDateYmd: "", amount: "" }],
    } as Partial<PaymentLine>);
  };

  const setPaymentMethod = (m: PaymentLineMethod) => {
    const patch: Partial<PaymentLine> = {
      paymentMethod: m,
      usdPaymentMethod: m,
      ilsPaymentMethod: m,
    };
    const usdAmt = typeof p.usdAmount === "number" && p.usdAmount > 0;
    const ilsAmt = typeof p.ilsAmount === "number" && p.ilsAmount > 0;
    if (m === "CHECK") {
      if (usdAmt && !(p.usdChecks?.length ?? 0)) {
        patch.usdChecks = [{ id: `chk_${Date.now()}`, checkNumber: "", dueDateYmd: "", amount: "" }];
      }
      if (ilsAmt && !(p.ilsChecks?.length ?? 0)) {
        patch.ilsChecks = [{ id: `chk_${Date.now()}`, checkNumber: "", dueDateYmd: "", amount: "" }];
      }
    } else {
      patch.usdChecks = undefined;
      patch.ilsChecks = undefined;
    }
    patch.vatMode = vatModeForPaymentMethodChange(m);
    const next = { ...p, ...patch };
    if (!paymentMethodRequiresIlsOnly(m)) {
      onUpdate(patch);
      return;
    }
    const coerced = coercePaymentLineToIlsOnly(next, rateN);
    const coercedIls = typeof coerced.ilsAmount === "number" && coerced.ilsAmount > 0;
    if (paymentMethodRequiresIlsOnly(m) && String(m).toUpperCase().includes("CHECK") && coercedIls && !(coerced.ilsChecks?.length ?? 0)) {
      coerced.ilsChecks = [{ id: `chk_${Date.now()}`, checkNumber: "", dueDateYmd: "", amount: "" }];
    }
    onUpdate(coerced);
  };

  const hasUsd = calc.usd.hasAmount;
  const hasIls = calc.ils.hasAmount;
  const hasCalc = hasUsd || hasIls;
  const ilsEntered = typeof p.ilsAmount === "number" && p.ilsAmount > 0;
  const currencyOptions = ilsOnly ? (
    <option value="ILS">₪ שקלים</option>
  ) : (
    <>
      <option value="USD">$ דולרים</option>
      <option value="ILS">₪ שקלים</option>
    </>
  );
  const methodLabel =
    paymentMethodOptionsForValue(payMethod).find((o) => o.value === payMethod)?.label ?? payMethod;
  const collapsedAmounts = [slotAmountLabel(slot1), ilsOnly ? null : slotAmountLabel(slot2)]
    .filter(Boolean)
    .join(" · ");

  if (collapsed) {
    return (
      <div
        className={`payment-upd-linecard payment-upd-linecard--collapsed${isLatest ? " payment-upd-linecard--latest" : ""}`}
      >
        <button
          type="button"
          className="payment-upd-linecard-collapsed"
          onClick={onToggleCollapsed}
          aria-expanded="false"
        >
          <span className="payment-upd-linecard-collapsed-ord">תשלום {ordinal}</span>
          <span className="payment-upd-linecard-collapsed-method">{methodLabel}</span>
          <span className="payment-upd-linecard-collapsed-amt" dir="ltr">
            {collapsedAmounts || "—"}
          </span>
          <span className="payment-upd-linecard-collapsed-usd" dir="ltr">
            {formatUsdDisplay(calc.finalUsd)}
          </span>
          <ChevronDown size={14} strokeWidth={2} aria-hidden />
        </button>
        {readOnly ? null : (
        <button type="button" className="payment-upd-del" aria-label="מחיקת תשלום" onClick={onRemove}>
          <X size={16} strokeWidth={1.75} aria-hidden />
        </button>
        )}
      </div>
    );
  }

  return (
    <div className={`payment-upd-linecard${isLatest ? " payment-upd-linecard--latest" : ""}`}>
      <div className="payment-upd-linecard-head">
        <div className="payment-upd-linecard-title">
          תשלום {ordinal}
          {isLatest && showNewTag ? <span className="payment-upd-linecard-tag">חדש</span> : null}
          {isLatest && !showNewTag ? (
            <span className="payment-upd-linecard-tag payment-upd-linecard-tag--saved">שמור</span>
          ) : null}
        </div>
        <div className="payment-upd-linecard-head-actions">
          {collapsible ? (
            <button
              type="button"
              className="payment-upd-collapse"
              aria-label="סגירת כרטיס תשלום"
              aria-expanded="true"
              onClick={onToggleCollapsed}
            >
              <ChevronUp size={14} strokeWidth={2} aria-hidden />
            </button>
          ) : null}
          {readOnly ? null : (
          <button type="button" className="payment-upd-del" aria-label="מחיקת תשלום" onClick={onRemove}>
            <X size={16} strokeWidth={1.75} aria-hidden />
          </button>
          )}
        </div>
      </div>

      <div className="payment-upd-amt-row">
        <label className="payment-modal-lbl payment-upd-lbl">
          {ilsOnly ? "סכום" : "סכום 1"}
            <MoneyInput
            ref={firstAmountInputRef}
            className="payment-modal-inp payment-modal-inp--num payment-modal-inp--amount"
            value={slot1.amount === "" ? null : slot1.amount}
            readOnly={readOnly}
            onChange={(n) => updateSlot(1, { amount: n == null ? "" : n })}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
              e.preventDefault();
              onEnterInFirstAmount?.();
            }}
          />
        </label>
        <label className="payment-modal-lbl payment-upd-lbl payment-upd-lbl--ccy">
          מטבע
          <select
            className="payment-modal-inp"
            value={ilsOnly ? "ILS" : slot1.currency}
            disabled={ilsOnly || readOnly}
            onChange={(e) => updateSlot(1, { currency: e.target.value as PaymentLineCurrency })}
          >
            {currencyOptions}
          </select>
        </label>
      </div>

      {ilsOnly ? null : (
        <div className="payment-upd-amt-row">
          <label className="payment-modal-lbl payment-upd-lbl">
            סכום 2
            <MoneyInput
              className="payment-modal-inp payment-modal-inp--num payment-modal-inp--amount"
              value={slot2.amount === "" ? null : slot2.amount}
              readOnly={readOnly}
              onChange={(n) => updateSlot(2, { amount: n == null ? "" : n })}
            />
          </label>
          <label className="payment-modal-lbl payment-upd-lbl payment-upd-lbl--ccy">
            מטבע
              <select
              className="payment-modal-inp"
              value={slot2.currency}
              disabled={readOnly}
              onChange={(e) => updateSlot(2, { currency: e.target.value as PaymentLineCurrency })}
            >
              <option value="USD">$ דולרים</option>
              <option value="ILS">₪ שקלים</option>
            </select>
          </label>
        </div>
      )}

      <div className="payment-upd-method-row">
        <label className="payment-modal-lbl payment-upd-lbl">
          צורת תשלום
          <select
            className="payment-modal-inp"
            value={payMethod}
            disabled={readOnly}
            onChange={(e) => setPaymentMethod(e.target.value)}
          >
            {paymentMethodOptionsForValue(payMethod)
              .filter(
                (o) =>
                  !allowedMethods ||
                  allowedMethods.length === 0 ||
                  allowedMethods.includes(o.value) ||
                  o.value === payMethod,
              )
              .map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
          </select>
        </label>
        <label className="payment-modal-lbl payment-upd-lbl">
          מע״מ
          <select
            className="payment-modal-inp"
            value={effectiveVatMode}
            disabled={!allowsVatMode || readOnly}
            title={
              allowsVatMode
                ? "כולל מע״מ: הסכום שהוקלד כולל מע״מ. לפני מע״מ: מע״מ מתווסף מעל הסכום. פטור: מע״מ 0."
                : "מזומן — הסכום שהוקלד הוא הסכום הסופי"
            }
            onChange={(e) => onUpdate({ vatMode: e.target.value as PaymentLineVatMode })}
          >
            <option value="INCLUDING_VAT">{vatModeLabel("INCLUDING_VAT")}</option>
            {allowsVatMode ? (
              <>
                <option value="BEFORE_VAT">{vatModeLabel("BEFORE_VAT")}</option>
                <option value="EXEMPT">{vatModeLabel("EXEMPT")}</option>
              </>
            ) : (
              <option value="EXEMPT">{vatModeLabel("EXEMPT")}</option>
            )}
          </select>
        </label>
      </div>

      {payMethod === "CHECK" && ilsEntered ? (
        <PaymentCheckBlock
          currencySym="₪"
          checks={p.ilsChecks ?? []}
          highlightInvalid={highlightInvalidChecks}
          onAdd={() => ensureCheckRow("ils")}
          onRemove={(id) =>
            patchChecks("ils", (cur) => (cur.length > 1 ? cur.filter((c) => c.id !== id) : cur))
          }
          onUpdate={(id, patch) =>
            patchChecks("ils", (cur) => cur.map((c) => (c.id === id ? { ...c, ...patch } : c)))
          }
          readOnly={readOnly}
        />
      ) : null}

      <label className="payment-modal-lbl payment-upd-lbl payment-upd-lbl--full">
        הערה
        <textarea
          className="payment-modal-ta payment-modal-ta--compact"
          rows={1}
          value={sharedNote}
          onChange={(e) => onUpdate({ note: e.target.value, usdNote: "", ilsNote: "" })}
          placeholder="הערה קצרה…"
          readOnly={readOnly}
        />
      </label>

      {hasCalc ? (
        <div className="payment-upd-calc-compact" dir="rtl" aria-live="polite">
          <span>סה״כ</span>
          <AnimatedMoneyValue
            className="payment-upd-calc-val payment-upd-calc-val--net money-amount"
            dir="ltr"
            value={formatUsdDisplay(calc.finalUsd)}
          />
        </div>
      ) : null}

      {hasCalc ? (
        <details className="payment-upd-calc-more">
          <summary>פירוט חישוב</summary>
          <div className="payment-upd-calc" dir="rtl">
            {hasUsd ? (
              <>
                <div className="payment-upd-calc-row payment-upd-calc-row--tier">
                  <span>הוזן</span>
                  <AnimatedMoneyValue
                    className="payment-upd-calc-val payment-upd-calc-val--tier"
                    dir="ltr"
                    value={`$${fmtFooterAmount(typeof p.usdAmount === "number" ? p.usdAmount : 0)}`}
                  />
                </div>
                {allowsVatMode && effectiveVatMode !== "EXEMPT" && rateN > 0 ? (
                  <>
                    <div className="payment-upd-calc-row payment-upd-calc-row--tier">
                      <span>שווי לפני מע״מ</span>
                      <AnimatedMoneyValue
                        className="payment-upd-calc-val payment-upd-calc-val--tier"
                        dir="ltr"
                        value={`₪${fmtFooterAmount(convertUsdToIlsWithAddedVat(typeof p.usdAmount === "number" ? p.usdAmount : 0, rateN, true).ilsNet)}`}
                      />
                    </div>
                    <div className="payment-upd-calc-row payment-upd-calc-row--tier">
                      <span>{formatVatPercentLabel()}</span>
                      <AnimatedMoneyValue
                        className="payment-upd-calc-val payment-upd-calc-val--tier"
                        dir="ltr"
                        value={`₪${fmtFooterAmount(convertUsdToIlsWithAddedVat(typeof p.usdAmount === "number" ? p.usdAmount : 0, rateN, true).vatIls)}`}
                      />
                    </div>
                  </>
                ) : null}
              </>
            ) : null}
            {hasIls ? (
              <>
                <div className="payment-upd-calc-row payment-upd-calc-row--tier">
                  <span>הוזן (שקל)</span>
                  <AnimatedMoneyValue
                    className="payment-upd-calc-val payment-upd-calc-val--tier"
                    dir="ltr"
                    value={`₪${fmtFooterAmount(typeof p.ilsAmount === "number" ? p.ilsAmount : 0)}`}
                  />
                </div>
                {allowsVatMode && effectiveVatMode !== "EXEMPT" ? (
                  <>
                    <div className="payment-upd-calc-row payment-upd-calc-row--tier">
                      <span>בסיס לפני מע״מ (שקל)</span>
                      <AnimatedMoneyValue
                        className="payment-upd-calc-val payment-upd-calc-val--tier"
                        dir="ltr"
                        value={`₪${fmtFooterAmount(calc.ils.baseAmount)}`}
                      />
                    </div>
                    <div className="payment-upd-calc-row payment-upd-calc-row--tier">
                      <span>{formatVatPercentLabel()} (שקל)</span>
                      <AnimatedMoneyValue
                        className="payment-upd-calc-val payment-upd-calc-val--tier"
                        dir="ltr"
                        value={`₪${fmtFooterAmount(calc.ils.vatAmount)}`}
                      />
                    </div>
                  </>
                ) : null}
              </>
            ) : null}
            {calc.finalUsd > 0 ? (
              <div className="payment-upd-calc-row payment-upd-calc-row--net payment-upd-calc-row--hero">
                <span>סה״כ לתשלום</span>
                <AnimatedMoneyValue
                  className="payment-upd-calc-val payment-upd-calc-val--net money-amount"
                  dir="ltr"
                  value={formatUsdDisplay(calc.finalUsd)}
                />
              </div>
            ) : null}
            {calc.convertedIlsUsd > 0 ? (
              <div className="payment-upd-calc-row payment-upd-calc-row--usd">
                <span>שקל מומר לדולר</span>
                <AnimatedMoneyValue
                  className="payment-upd-calc-val payment-upd-calc-val--usd money-amount"
                  dir="ltr"
                  value={formatUsdDisplay(calc.convertedIlsUsd)}
                />
              </div>
            ) : null}
            {calc.finalUsd > 0 && hasUsd ? (
              <div className="payment-upd-calc-row payment-upd-calc-row--usd">
                <span>רכיב דולר</span>
                <AnimatedMoneyValue
                  className="payment-upd-calc-val payment-upd-calc-val--usd money-amount"
                  dir="ltr"
                  value={formatUsdDisplay(typeof p.usdAmount === "number" ? p.usdAmount : 0)}
                />
              </div>
            ) : null}
            {calc.finalIls > 0 ? (
              <div className="payment-upd-calc-row payment-upd-calc-row--ils payment-upd-calc-row--hero">
                <span>סכום סופי בשקל</span>
                <AnimatedMoneyValue
                  className="payment-upd-calc-val payment-upd-calc-val--ils money-amount"
                  dir="ltr"
                  value={formatIlsDisplay(calc.finalIls)}
                />
              </div>
            ) : null}
          </div>
        </details>
      ) : null}
    </div>
  );
});
