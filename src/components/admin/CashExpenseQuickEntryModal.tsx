"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useHydratedSearchParams } from "@/lib/use-hydrated-search-params";
import { X } from "lucide-react";
import { createCashExpenseAction } from "@/app/admin/cash-expenses/actions";
import { readPersistedCountry } from "@/lib/current-country";
import { dispatchCashControlRefresh } from "@/lib/cash-control-refresh-bus";
import { resolveCashExpenseBusinessPeriod } from "@/lib/cash-expense-period";
import {
  resolveQuickCashExpenseAssignment,
  validateQuickCashExpenseAmount,
  validateQuickCashExpenseDescription,
} from "@/lib/cash-expense-quick-entry";

type Props = {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
};

export function CashExpenseQuickEntryModal({ open, onClose, onSaved }: Props) {
  const router = useRouter();
  const searchParams = useHydratedSearchParams();
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const savingRef = useRef(false);
  const descriptionRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setDescription("");
    setAmount("");
    setErr(null);
    setSaving(false);
    savingRef.current = false;
    const t = window.setTimeout(() => descriptionRef.current?.focus(), 0);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !savingRef.current) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  async function submit() {
    if (savingRef.current) return;
    setErr(null);

    const descriptionError = validateQuickCashExpenseDescription(description);
    if (descriptionError) {
      setErr(descriptionError);
      return;
    }
    const amountError = validateQuickCashExpenseAmount(amount);
    if (amountError) {
      setErr(amountError);
      return;
    }

    const assigned = resolveQuickCashExpenseAssignment({
      urlCountry: searchParams.get("country"),
      storedCountry: readPersistedCountry(),
      urlCurrency: searchParams.get("currency"),
      urlPaymentMethod: searchParams.get("paymentMethod"),
    });
    if (!assigned.ok) {
      setErr(assigned.error);
      return;
    }

    savingRef.current = true;
    setSaving(true);
    try {
      const res = await createCashExpenseAction({
        amount,
        currency: assigned.assignment.currency,
        reason: "OTHER",
        paymentMethod: assigned.assignment.paymentMethod,
        notes: description.trim(),
        workCountry: assigned.assignment.workCountry,
      });
      if (!res.ok) {
        setErr(res.error ?? "שמירה נכשלה");
        return;
      }
      const period = resolveCashExpenseBusinessPeriod({});
      dispatchCashControlRefresh(period.weekCode);
      router.refresh();
      onSaved();
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "שמירה נכשלה");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <div
      className="adm-cash-modal-backdrop adm-expense-quick-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cash-expense-quick-title"
      onClick={() => {
        if (!saving) onClose();
      }}
    >
      <div
        className="adm-cash-modal adm-expense-entry-modal adm-expense-quick-modal"
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="adm-expense-entry-modal__head">
          <h2 id="cash-expense-quick-title">הוצאה חדשה</h2>
          <button
            type="button"
            className="adm-modal__close"
            onClick={onClose}
            aria-label="סגור"
            disabled={saving}
          >
            <X size={18} />
          </button>
        </header>

        <div className="adm-expense-entry-modal__body">
          <label className="adm-expense-entry-modal__field">
            <span className="adm-expense-entry-modal__label">תיאור ההוצאה</span>
            <input
              ref={descriptionRef}
              type="text"
              className="adm-expense-entry-modal__input"
              value={description}
              placeholder="על מה ההוצאה"
              onChange={(e) => setDescription(e.target.value)}
              disabled={saving}
            />
          </label>

          <label className="adm-expense-entry-modal__amount-field">
            <span className="adm-expense-entry-modal__label">סכום ההוצאה</span>
            <div className="adm-expense-entry-modal__amount-wrap">
              <input
                type="text"
                inputMode="decimal"
                className="adm-expense-entry-modal__amount-input"
                value={amount}
                placeholder="0.00"
              onChange={(e) => setAmount(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void submit();
                }
              }}
              dir="ltr"
              disabled={saving}
            />
            </div>
          </label>

          {err ? <div className="adm-expense-entry-modal__err">{err}</div> : null}
        </div>

        <footer className="adm-expense-entry-modal__foot">
          <button type="button" className="cc-btn cc-btn--ghost" onClick={onClose} disabled={saving}>
            ביטול
          </button>
          <button
            type="button"
            className="cc-btn cc-btn--primary"
            onClick={() => void submit()}
            disabled={saving}
          >
            {saving ? "שומר…" : "שמור הוצאה"}
          </button>
        </footer>
      </div>
    </div>
  );
}

export default CashExpenseQuickEntryModal;
