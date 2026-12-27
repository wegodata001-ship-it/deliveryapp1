"use client";

import { useEffect, useState } from "react";
import { Modal } from "@/components/ui/Modal";
import type { ClientLedgerExportKind, ClientLedgerExportScope } from "@/lib/client-ledger-export";
import { clientLedgerFilteredExportLabel } from "@/lib/client-ledger-list-where";

type Props = {
  open: boolean;
  kind: ClientLedgerExportKind;
  busy?: boolean;
  filteredCount: number;
  onClose: () => void;
  onExport: (scope: ClientLedgerExportScope) => void;
};

export function ClientLedgerExportModal({
  open,
  kind,
  busy = false,
  filteredCount,
  onClose,
  onExport,
}: Props) {
  const [scope, setScope] = useState<ClientLedgerExportScope>("filtered");
  const title = kind === "excel" ? "ייצוא Excel — דוח לקוחות" : "ייצוא PDF — דוח לקוחות";

  useEffect(() => {
    if (!open) return;
    setScope("filtered");
  }, [open, kind]);

  return (
    <Modal open={open} onClose={onClose} title={title} size="sm">
      <div className="adm-ledger-pdf-export-modal">
        <p className="adm-ledger-pdf-export-modal__lead">בחרו היקף לייצוא:</p>
        <fieldset className="adm-ledger-pdf-export-modal__options" aria-label="היקף ייצוא">
          <label
            className="adm-ledger-pdf-export-modal__option"
            onClick={() => {
              if (!busy) setScope("all");
            }}
          >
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
              <small>הורדת רשימת הלקוחות המלאה בטווח ההרשאות והמדינה הנוכחיים</small>
            </span>
          </label>
          <label
            className="adm-ledger-pdf-export-modal__option"
            onClick={() => {
              if (!busy) setScope("filtered");
            }}
          >
            <input
              type="radio"
              name="client-ledger-export-scope"
              value="filtered"
              checked={scope === "filtered"}
              disabled={busy}
              onChange={() => setScope("filtered")}
            />
            <span>
              <strong>{clientLedgerFilteredExportLabel(filteredCount)}</strong>
              <small>הורדת כל התוצאות לפי החיפוש והמסננים הפעילים</small>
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
            disabled={busy}
            onClick={() => onExport(scope)}
          >
            {busy ? "מייצא…" : "הפק"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
