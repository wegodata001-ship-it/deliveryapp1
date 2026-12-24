"use client";

import { useCallback, useEffect, useState } from "react";
import { X } from "lucide-react";
import { saveCashDailyDrawerAction } from "@/app/admin/cash-control/save-drawer-action";
import type { CashDailyDayDetailPayload } from "@/app/admin/cash-control/daily-types";
import { CASH_DAILY_RECEIPT_COLUMNS, type CashDailyMethodId } from "@/lib/cash-control-daily";
import { channelColLabels } from "@/lib/cash-control-channel";
import { MethodIcon } from "@/components/admin/cash-flow/shared";
import { dispatchCashControlRefresh } from "@/lib/cash-control-refresh-bus";

export type CashCountQuickModalProps = {
  open: boolean;
  onClose: () => void;
  week: string;
  dayDetail: CashDailyDayDetailPayload | null;
  dayLoading: boolean;
  editable: boolean;
  balancedWeekLabel?: string | null;
  onSaved: () => void | Promise<void>;
  workCountry?: string | null;
};

function emptyDraft(): Partial<Record<CashDailyMethodId, string>> {
  const out: Partial<Record<CashDailyMethodId, string>> = {};
  for (const id of CASH_DAILY_RECEIPT_COLUMNS) out[id] = "";
  return out;
}

function draftFromDetail(detail: CashDailyDayDetailPayload | null): Partial<Record<CashDailyMethodId, string>> {
  if (!detail) return emptyDraft();
  const out = emptyDraft();
  for (const id of CASH_DAILY_RECEIPT_COLUMNS) {
    out[id] = detail.drawer[id] ?? "";
  }
  return out;
}

export function CashCountQuickModal({
  open,
  onClose,
  week,
  dayDetail,
  dayLoading,
  editable,
  balancedWeekLabel = null,
  onSaved,
  workCountry,
}: CashCountQuickModalProps) {
  const [draft, setDraft] = useState<Partial<Record<CashDailyMethodId, string>>>(emptyDraft);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setDraft(draftFromDetail(dayDetail));
    setErr(null);
  }, [open, dayDetail]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const title = dayDetail
    ? `ספירת קופה – ${dayDetail.dayName} | ${dayDetail.weekCode}`
    : "ספירת קופה";

  const save = useCallback(async () => {
    if (!editable || !dayDetail) {
      setErr("רק מנהל יכול לשמור ספירת קופה");
      return;
    }
    if (
      balancedWeekLabel &&
      !window.confirm(`שבוע ${balancedWeekLabel} כבר אוזן. שינוי זה ישפיע על האיזון. להמשיך?`)
    ) {
      return;
    }
    setErr(null);
    setSaving(true);
    try {
      const drawer: Partial<Record<CashDailyMethodId, string | null>> = {};
      for (const id of CASH_DAILY_RECEIPT_COLUMNS) {
        const raw = (draft[id] ?? "").trim();
        drawer[id] = raw === "" ? null : raw;
      }
      const res = await saveCashDailyDrawerAction({
        week,
        dateYmd: dayDetail.dateYmd,
        drawer,
        workCountry,
      });
      if (!res.ok) {
        setErr(res.error ?? "שמירה נכשלה");
        return;
      }
      await onSaved();
      dispatchCashControlRefresh(week);
      onClose();
    } finally {
      setSaving(false);
    }
  }, [balancedWeekLabel, dayDetail, draft, editable, onClose, onSaved, week]);

  if (!open) return null;

  return (
    <div className="adm-cash-modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="adm-cash-modal adm-cash-modal--cash-count"
        dir="rtl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cash-count-quick-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="adm-cash-modal__head cash-count-quick__head">
          <h3 id="cash-count-quick-title">{title}</h3>
          <button type="button" className="adm-modal__close" onClick={onClose} aria-label="סגור">
            <X size={18} />
          </button>
        </header>

        <div className="adm-cash-modal__body cash-count-quick__body">
          {dayLoading && !dayDetail ? (
            <p className="cc-muted">טוען נתוני יום…</p>
          ) : !editable ? (
            <p className="cc-muted">רק מנהל יכול לבצע ספירת קופה.</p>
          ) : (
            <div className="cash-count-quick__grid">
              {CASH_DAILY_RECEIPT_COLUMNS.map((id) => (
                <label key={id} className="adm-cash-field cash-count-quick__field">
                  <span className="cash-count-quick__label">
                    <MethodIcon method={id} size={14} />
                    {channelColLabels()[id]}
                  </span>
                  <input
                    type="text"
                    inputMode="decimal"
                    className="cc-input"
                    value={draft[id] ?? ""}
                    placeholder="0"
                    dir="ltr"
                    disabled={saving}
                    onChange={(e) => setDraft((prev) => ({ ...prev, [id]: e.target.value }))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void save();
                    }}
                  />
                </label>
              ))}
            </div>
          )}
          {err ? <div className="cxp-err">{err}</div> : null}
        </div>

        <footer className="adm-cash-modal__foot cash-count-quick__foot">
          <button type="button" className="cc-btn cc-btn--ghost" onClick={onClose} disabled={saving}>
            ביטול
          </button>
          {editable ? (
            <button
              type="button"
              className="cc-btn cc-btn--primary cc-btn--green"
              disabled={saving || dayLoading || !dayDetail}
              onClick={() => void save()}
            >
              {saving ? "שומר…" : "שמור ספירה"}
            </button>
          ) : null}
        </footer>
      </div>
    </div>
  );
}

export default CashCountQuickModal;
