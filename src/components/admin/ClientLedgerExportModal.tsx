"use client";

import { useEffect, useState } from "react";
import { Modal } from "@/components/ui/Modal";
import type { ClientLedgerExportKind, ClientLedgerExportScope } from "@/lib/client-ledger-export";

type Props = {
  open: boolean;
  kind: ClientLedgerExportKind;
  busy?: boolean;
  hasFilters: boolean;
  onClose: () => void;
  onExport: (scope: ClientLedgerExportScope) => void;
};

export function ClientLedgerExportModal({ open, kind, busy = false, hasFilters, onClose, onExport }: Props) {
  const [scope, setScope] = useState<ClientLedgerExportScope>(hasFilters ? "filtered" : "all");
  const title = kind === "excel" ? "ייצוא Excel — דוח לקוחות" : "ייצוא PDF — דוח לקוחות";

  useEffect(() => {
    if (!open) return;
    setScope(hasFilters ? "filtered" : "all");
  }, [open, hasFilters, kind]);

  return (
    <Modal open={open} onClose={onClose} title={title} size="sm">
      <div className="adm-ledger-pdf-export-modal">
        <p className="adm-ledger-pdf-export-modal__lead">בחרו היקף לייצוא:</p>
        <fieldset className="adm-ledger-pdf-export-modal__options" aria-label="היקף ייצוא">
          <label className="adm-ledger-pdf-export-modal__option">
            <input
              type="radio"
              name="client-ledger-export-scope"
              value="all"
              checked={scope === "all"}
              disabled={busy}
              onChange={() => setScope("all")}
            />
            <span>
              <strong>כל הלקוחות</strong>
              <small>הורדת רשימת הלקוחות המלאה</small>
            </span>
          </label>
          <label
            className={[
              "adm-ledger-pdf-export-modal__option",
              hasFilters ? "" : "adm-ledger-pdf-export-modal__option--disabled",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            <input
              type="radio"
              name="client-ledger-export-scope"
              value="filtered"
              checked={scope === "filtered"}
              disabled={busy || !hasFilters}
              onChange={() => setScope("filtered")}
            />
            <span>
              <strong>לקוחות לפי סינון</strong>
              <small>{hasFilters ? "הורדת התוצאות בהתאם למסננים הפעילים" : "אין מסננים פעילים"}</small>
            </span>
          </label>
        </fieldset>
        <div className="adm-modal-actions">
          <button type="button" className="adm-btn adm-btn--secondary" disabled={busy} onClick={onClose}>
            ביטול
          </button>
          <button
            type="button"
            className={`adm-btn adm-btn--primary ${kind === "excel" ? "adm-export-btn--excel" : "adm-export-btn--pdf"}`}
            disabled={busy || (scope === "filtered" && !hasFilters)}
            onClick={() => onExport(scope)}
          >
            {busy ? "מייצא…" : "הפק"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
