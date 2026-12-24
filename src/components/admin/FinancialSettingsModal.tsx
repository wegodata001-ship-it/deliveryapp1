"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Modal } from "@/components/ui/Modal";
import { loadFinancialSettingsAction, saveManualFinancialSettings } from "@/app/admin/financial/actions";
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
  },
): void {
  setters.setBase(data.baseDollarRate);
  setters.setFee(data.dollarFee);
}

export function FinancialSettingsModal({ open, onClose, onToast, initial }: Props) {
  const router = useRouter();
  const [base, setBase] = useState<string>(initial?.baseDollarRate ?? "");
  const [fee, setFee] = useState<string>(initial?.dollarFee ?? "");
  const [loading, setLoading] = useState(!initial);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const loadFromServer = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const data = await loadFinancialSettingsAction();
      applySerialized(data, { setBase, setFee });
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
      applySerialized(initial, { setBase, setFee });
    }
    void loadFromServer();
  }, [open, initial, loadFromServer]);

  const finalPreview = useMemo(() => previewFinalDollarRate(base, fee) ?? "—", [base, fee]);

  async function onSaveManual() {
    setSaving(true);
    setErr(null);
    try {
      const res = await saveManualFinancialSettings({
        baseDollarRate: base,
        dollarFee: fee,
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

  return (
    <Modal open={open} onClose={onClose} title="הגדרות כספים" size="sm" modalClassName="adm-fin-settings-modal">
      <div className="adm-fin-settings" aria-busy={loading || saving}>
        {loading ? <p className="adm-fin-settings__loading">טוען הגדרות…</p> : null}
        {err ? <div className="adm-error adm-fin-settings__err">{err}</div> : null}

        <div className="adm-fin-settings__row adm-fin-settings__row--edit">
          <label className="adm-fin-settings__label" htmlFor="fs-base">
            שער דולר בסיסי
          </label>
          <input
            id="fs-base"
            type="text"
            inputMode="decimal"
            dir="ltr"
            value={base}
            disabled={loading || saving}
            onChange={(e) => setBase(e.target.value)}
          />
        </div>

        <div className="adm-fin-settings__row adm-fin-settings__row--edit">
          <label className="adm-fin-settings__label" htmlFor="fs-fee">
            עמלת שער
          </label>
          <input
            id="fs-fee"
            type="text"
            inputMode="decimal"
            dir="ltr"
            value={fee}
            disabled={loading || saving}
            onChange={(e) => setFee(e.target.value)}
          />
        </div>

        <div className="adm-fin-settings__row adm-fin-settings__row--final">
          <p className="adm-fin-settings__label">סה״כ שער דולר</p>
          <strong className="adm-fin-settings__value" dir="ltr">
            {finalPreview}
          </strong>
        </div>

        <div className="adm-fin-settings__actions">
          <button
            type="button"
            className="adm-btn adm-btn--primary adm-fin-settings__save-btn"
            disabled={loading || saving || finalPreview === "—"}
            onClick={() => void onSaveManual()}
          >
            {saving ? "שומר..." : "שמירת הגדרות"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
