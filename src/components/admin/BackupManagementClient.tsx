"use client";

import { useMemo, useState } from "react";
import {
  createLogicalBackupAction,
  loadBackupPageAction,
  prepareBackupDownloadAction,
  sendBackupEmailAction,
} from "@/app/admin/system/backups/actions";
import { formatBackupDateTime, formatBytes } from "@/lib/backup/filename";
import type { BackupCatalog, BackupCatalogItem, BackupHistoryRow } from "@/lib/backup/types";
import "./backup-management.css";

function statusHe(status: string): string {
  if (status === "COMPLETED") return "הושלם";
  if (status === "PENDING") return "בתהליך";
  if (status === "FAILED") return "נכשל";
  return status;
}

export function BackupManagementClient({
  initialCatalog,
  initialHistory,
}: {
  initialCatalog: BackupCatalog;
  initialHistory: BackupHistoryRow[];
}) {
  const [catalog, setCatalog] = useState(initialCatalog);
  const [history, setHistory] = useState(initialHistory);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState("");
  const [downloadItem, setDownloadItem] = useState<BackupCatalogItem | null>(null);
  const [emailItem, setEmailItem] = useState<BackupCatalogItem | null>(null);
  const [email, setEmail] = useState("");
  const [shownPassword, setShownPassword] = useState<string | null>(null);
  const [logicalPasswordOpen, setLogicalPasswordOpen] = useState(false);

  const lastLabel = useMemo(() => formatBackupDateTime(catalog.lastBackupAt), [catalog.lastBackupAt]);

  async function refresh() {
    setBusy(true);
    try {
      const next = await loadBackupPageAction();
      if (!next.ok) {
        setError(next.error);
        return;
      }
      setCatalog(next.catalog);
      setHistory(next.history);
      setError("");
    } catch (refreshError) {
      setError(refreshError instanceof Error ? refreshError.message : "רענון רשימת הגיבויים נכשל");
    } finally {
      setBusy(false);
    }
  }

  async function createLogical() {
    setBusy(true);
    setError("");
    const result = await createLogicalBackupAction(password);
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setLogicalPasswordOpen(false);
    setPassword("");
    await refresh();
    window.setTimeout(() => {
      void refresh();
    }, 4000);
  }

  async function downloadSelected() {
    if (!downloadItem) return;
    setBusy(true);
    setError("");
    const result = await prepareBackupDownloadAction(downloadItem.id, password);
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setShownPassword(result.encryptionPassword);
    const fileRes = await fetch(result.downloadUrl);
    if (!fileRes.ok) {
      setError("הורדת הקובץ נכשלה");
      return;
    }
    const blob = await fileRes.blob();
    const href = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = href;
    link.download = result.fileName;
    link.click();
    URL.revokeObjectURL(href);
    setDownloadItem(null);
    setPassword("");
    await refresh();
  }

  async function sendSelected(confirmLink: boolean) {
    if (!emailItem) return;
    setBusy(true);
    setError("");
    const result = await sendBackupEmailAction({
      backupId: emailItem.id,
      email,
      password,
      confirmLink,
    });
    setBusy(false);
    if (!result.ok) {
      if ("linkRequired" in result && result.linkRequired && window.confirm("הקובץ גדול ממגבלת המייל. לשלוח קישור הורדה מאובטח ומוגבל בזמן?")) {
        await sendSelected(true);
        return;
      }
      setError(result.error);
      return;
    }
    setShownPassword(result.password);
    setEmailItem(null);
    setPassword("");
    setEmail("");
    await refresh();
  }

  return (
    <div className="bkp" dir="rtl">
      <h1>גיבויים ושחזור נתונים</h1>
      <p className="bkp-note">{catalog.backupEngine}. שמירה: {catalog.retentionLabel}.</p>
      {(catalog.notices ?? []).map((notice) => (
        <p key={notice} className="bkp-note">
          {notice}
        </p>
      ))}
      <p className="bkp-note">{catalog.storageBackup.note}</p>

      <div className="bkp-kpis">
        <div className="bkp-kpi">
          <span>גיבוי אחרון</span>
          <strong>{lastLabel}</strong>
        </div>
        <div className="bkp-kpi">
          <span>גיבויים זמינים</span>
          <strong>{catalog.availableCount}</strong>
        </div>
        <div className="bkp-kpi">
          <span>סטטוס</span>
          <strong>{catalog.statusLabel}</strong>
        </div>
        <div className="bkp-kpi">
          <span>הורדת גיבוי מקורי</span>
          <strong>{catalog.originalDownloadAvailable ? "זמינה" : "לא זמינה"}</strong>
        </div>
      </div>

      <section className="bkp-panel">
        <div className="bkp-actions" style={{ marginBottom: 10 }}>
          <button
            type="button"
            className="adm-btn adm-btn--primary"
            disabled={busy}
            onClick={() => void refresh()}
          >
            רענון רשימת הגיבויים
          </button>
          <button
            type="button"
            className="adm-btn adm-btn--primary"
            disabled={!catalog.logicalBackupAvailable || busy}
            onClick={() => setLogicalPasswordOpen(true)}
          >
            יצירת גיבוי לוגי להיום
          </button>
        </div>
        {!catalog.logicalBackupAvailable ? (
          <p className="bkp-note">יצירת גיבוי לוגי אינה זמינה בשרת זה. נדרשים pg_dump, חיבור למסד ותיקייה ניתנת לכתיבה.</p>
        ) : null}
        <table className="bkp-table">
          <thead>
            <tr>
              <th>תאריך</th>
              <th>שעה</th>
              <th>סוג הגיבוי</th>
              <th>גודל</th>
              <th>סטטוס</th>
              <th>הורדת ZIP</th>
              <th>שליחה למייל</th>
            </tr>
          </thead>
          <tbody>
            {(catalog.items ?? []).length === 0 ? (
              <tr>
                <td colSpan={7}>אין גיבויים להצגה.</td>
              </tr>
            ) : (
              (catalog.items ?? []).map((item) => (
                <tr key={item.id}>
                  <td>{item.backupDate}</td>
                  <td>{item.backupTime}</td>
                  <td>{item.typeLabel}</td>
                  <td>{formatBytes(item.sizeBytes)}</td>
                  <td>{statusHe(item.status)}</td>
                  <td>
                    <button
                      type="button"
                      className="adm-btn adm-btn--ghost"
                      disabled={!item.downloadable || busy}
                      onClick={() => setDownloadItem(item)}
                    >
                      הורדת ZIP
                    </button>
                    {!item.downloadable && item.downloadBlockedReason ? (
                      <div className="bkp-note">{item.downloadBlockedReason}</div>
                    ) : null}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="adm-btn adm-btn--ghost"
                      disabled={!item.downloadable || busy}
                      onClick={() => setEmailItem(item)}
                    >
                      שליחה למייל
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>

      <section className="bkp-panel">
        <h2>היסטוריית פעולות</h2>
        <table className="bkp-table">
          <thead>
            <tr>
              <th>תאריך ושעה</th>
              <th>מנהל</th>
              <th>גיבוי</th>
              <th>פעולה</th>
              <th>מייל</th>
              <th>סטטוס</th>
            </tr>
          </thead>
          <tbody>
            {(history ?? []).length === 0 ? (
              <tr>
                <td colSpan={6}>אין פעולות עדיין.</td>
              </tr>
            ) : (
              (history ?? []).map((row) => (
                <tr key={row.id}>
                  <td>{formatBackupDateTime(row.at)}</td>
                  <td>{row.adminName}</td>
                  <td>{row.backupLabel}</td>
                  <td>{row.action === "EMAIL" ? "שליחה" : "הורדה"}</td>
                  <td>{row.email || "—"}</td>
                  <td>{row.status}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>

      {shownPassword ? (
        <p className="bkp-note">סיסמת ההצפנה נמסרת כאן בערוץ נפרד מהקובץ: {shownPassword}</p>
      ) : null}
      {error ? <p className="bkp-error">{error}</p> : null}

      {logicalPasswordOpen || downloadItem || emailItem ? (
        <div className="bkp-modal">
          <div className="bkp-dialog" role="dialog">
            <strong>
              {emailItem
                ? "שליחה למייל"
                : downloadItem
                  ? "הורדת גיבוי"
                  : "יצירת גיבוי לוגי"}
            </strong>
            {emailItem ? (
              <>
                <div>תאריך הגיבוי: {emailItem.backupDate}</div>
                <div>שם הקובץ: WEGO-DELIVER-Backup-{emailItem.backupDate}.zip</div>
                <div>גודל: {formatBytes(emailItem.sizeBytes)}</div>
                <label>
                  כתובת מייל
                  <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" />
                </label>
              </>
            ) : null}
            {downloadItem ? <div>תאריך הגיבוי: {downloadItem.backupDate}</div> : null}
            <label>
              סיסמת המנהל לאימות נוסף
              <input value={password} onChange={(e) => setPassword(e.target.value)} type="password" />
            </label>
            <div className="bkp-actions">
              {logicalPasswordOpen ? (
                <button type="button" className="adm-btn adm-btn--primary" disabled={busy} onClick={() => void createLogical()}>
                  יצירה
                </button>
              ) : null}
              {downloadItem ? (
                <button type="button" className="adm-btn adm-btn--primary" disabled={busy} onClick={() => void downloadSelected()}>
                  הורדה
                </button>
              ) : null}
              {emailItem ? (
                <button type="button" className="adm-btn adm-btn--primary" disabled={busy} onClick={() => void sendSelected(false)}>
                  שליחה
                </button>
              ) : null}
              <button
                type="button"
                className="adm-btn"
                onClick={() => {
                  setLogicalPasswordOpen(false);
                  setDownloadItem(null);
                  setEmailItem(null);
                  setPassword("");
                }}
              >
                ביטול
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
