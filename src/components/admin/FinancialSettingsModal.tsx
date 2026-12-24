"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Modal } from "@/components/ui/Modal";
import {
  loadFinancialSettingsAction,
  resetFinancialSettingsToDefaultsAction,
  saveManualFinancialSettings,
} from "@/app/admin/financial/actions";
import { sanitizeCommissionPercentInput } from "@/lib/commission-percent";
import { dispatchFinancialSettingsSaved } from "@/lib/financial-settings-bus";
import { previewFinalDollarRate, type SerializedFinancial } from "@/lib/financial-settings.shared";

type Props = {
  open: boolean;
  onClose: () => void;
  initial: SerializedFinancial | null;
  onToast: (msg: string, opts?: { variant?: "success" | "error" }) => void;
};

function applySerialized(
  data: SerializedFinancial,
  setters: {
    setBase: (v: string) => void;
    setFee: (v: string) => void;
    setDefaultCommissionPercent: (v: string) => void;
    setMeta: (v: SerializedFinancial) => void;
  },
): void {
  setters.setBase(data.baseDollarRate);
  setters.setFee(data.dollarFee);
  setters.setDefaultCommissionPercent(data.defaultCommissionPercent);
  setters.setMeta(data);
}

export function FinancialSettingsModal({ open, onClose, onToast, initial }: Props) {
  const router = useRouter();
  const [base, setBase] = useState<string>(initial?.baseDollarRate ?? "");
  const [fee, setFee] = useState<string>(initial?.dollarFee ?? "");
  const [defaultCommissionPercent, setDefaultCommissionPercent] = useState<string>(
    initial?.defaultCommissionPercent ?? "",
  );
  const [meta, setMeta] = useState<SerializedFinancial | null>(initial);
  const [loading, setLoading] = useState(!initial);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const loadFromServer = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const data = await loadFinancialSettingsAction();
      applySerialized(data, { setBase, setFee, setDefaultCommissionPercent, setMeta });
    } catch {
      setErr("שגיאה בטעינת הגדרות");
      onToast("שגיאה בטעינת הגדרות", { variant: "error" });
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    if (!open) return;
    if (initial) {
      applySerialized(initial, { setBase, setFee, setDefaultCommissionPercent, setMeta });
    }
    void loadFromServer();
  }, [open, initial, loadFromServer]);

  const finalPreview = useMemo(() => previewFinalDollarRate(base, fee) ?? "—", [base, fee]);
  const baseLabel = base || "—";

  async function onSaveManual() {
    setSaving(true);
    setErr(null);
    try {
      const res = await saveManualFinancialSettings({
        dollarFee: fee,
        defaultCommissionPercent,
      });
      if (!res.ok) {
        setErr(res.error);
        onToast("שמירת ההגדרות נכשלה", { variant: "error" });
        return;
      }
      dispatchFinancialSettingsSaved(res.settings);
      onToast("הגדרות כספיות נשמרו בהצלחה", { variant: "success" });
      router.refresh();
      onClose();
    } catch {
      setErr("שגיאה בשמירה");
      onToast("שמירת ההגדרות נכשלה", { variant: "error" });
    } finally {
      setSaving(false);
    }
  }

  async function onResetDefaults() {
    if (!window.confirm("לאפס את הגדרות ברירת המחדל להזמנות?")) return;
    setResetting(true);
    setErr(null);
    try {
      const res = await resetFinancialSettingsToDefaultsAction();
      if (!res.ok) {
        setErr(res.error);
        onToast("שמירת ההגדרות נכשלה", { variant: "error" });
        return;
      }
      applySerialized(res.settings, { setBase, setFee, setDefaultCommissionPercent, setMeta });
      dispatchFinancialSettingsSaved(res.settings);
      onToast("הגדרות כספיות נשמרו בהצלחה", { variant: "success" });
      router.refresh();
      onClose();
    } catch {
      setErr("שגיאה בשמירה");
      onToast("שמירת ההגדרות נכשלה", { variant: "error" });
    } finally {
      setResetting(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="הגדרות כספים" size="sm" modalClassName="adm-fin-settings-modal">
      <div className="adm-fin-settings" aria-busy={loading || saving || resetting}>
        {loading ? <p className="adm-fin-settings__loading">טוען הגדרות…</p> : null}
        {err ? <div className="adm-error adm-fin-settings__err">{err}</div> : null}

        <div className="adm-fin-settings__row">
          <div>
            <p className="adm-fin-settings__label">שער דולר בסיסי</p>
            <p className="adm-fin-settings__hint">נתון מהמנגנון הקיים. אינו נערך בחלון זה.</p>
          </div>
          <strong className="adm-fin-settings__value" dir="ltr">
            {baseLabel}
          </strong>
        </div>

        <div className="adm-fin-settings__row adm-fin-settings__row--edit">
          <div>
            <label className="adm-fin-settings__label" htmlFor="fs-fee">
              עלות שער
            </label>
            <p className="adm-fin-settings__hint">נוספת לשער הבסיס ויוצרת את השער הסופי להזמנה.</p>
          </div>
          <input
            id="fs-fee"
            type="text"
            inputMode="decimal"
            dir="ltr"
            value={fee}
            disabled={loading || saving || resetting}
            onChange={(e) => setFee(e.target.value)}
          />
        </div>

        <div className="adm-fin-settings__row adm-fin-settings__row--edit">
          <div>
            <label className="adm-fin-settings__label" htmlFor="fs-commission-pct">
              אחוז עמלה
            </label>
            <p className="adm-fin-settings__hint">ברירת המחדל להזמנה חדשה. מחושב מסכום העסקה בדולר.</p>
          </div>
          <input
            id="fs-commission-pct"
            type="text"
            inputMode="decimal"
            dir="ltr"
            value={defaultCommissionPercent}
            disabled={loading || saving || resetting}
            placeholder="0"
            onChange={(e) => setDefaultCommissionPercent(sanitizeCommissionPercentInput(e.target.value))}
          />
        </div>

        <div className="adm-fin-settings__row adm-fin-settings__row--final">
          <div>
            <p className="adm-fin-settings__label">שער סופי להזמנה</p>
            <p className="adm-fin-settings__hint" dir="ltr">
              {baseLabel} + {fee || "0"} = {finalPreview}
            </p>
          </div>
          <strong className="adm-fin-settings__value" dir="ltr">
            {finalPreview}
          </strong>
        </div>

        <p className="adm-fin-settings__note">
          העמלה הכוללת נשארת משני רכיבים נפרדים: הכנסה מעלות השער בתוך השער הסופי, והכנסה מאחוז העמלה. שינוי כאן חל על
          פעולות חדשות בלבד. שינוי ידני במסך מסוים נשמר לאותה פעולה.
        </p>

        {meta?.updatedAt ? (
          <p className="adm-fin-settings__meta">
            עודכן לאחרונה:{" "}
            {new Intl.DateTimeFormat("he-IL", { dateStyle: "short", timeStyle: "short" }).format(new Date(meta.updatedAt))}
            {meta.updatedByName ? ` · ${meta.updatedByName}` : ""}
          </p>
        ) : null}

        <div className="adm-fin-settings__actions">
          <button
            type="button"
            className="adm-btn adm-btn--primary adm-fin-settings__save-btn"
            disabled={loading || saving || resetting || finalPreview === "—"}
            onClick={() => void onSaveManual()}
          >
            {saving ? "שומר..." : "שמירת הגדרות"}
          </button>
          <button
            type="button"
            className="adm-btn adm-btn--ghost"
            disabled={loading || saving || resetting}
            onClick={() => void onResetDefaults()}
          >
            איפוס לברירת מחדל
          </button>
        </div>
      </div>
    </Modal>
  );
}
