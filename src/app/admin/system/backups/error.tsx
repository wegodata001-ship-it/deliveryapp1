"use client";

import "@/components/admin/backup-management.css";

export default function BackupManagementError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="bkp" dir="rtl">
      <h1>גיבויים ושחזור נתונים</h1>
      <p className="bkp-error">מסך הגיבויים נפתח, אך טעינת הנתונים נכשלה.</p>
      <p className="bkp-note">{error.message || "שגיאת שרת לא צפויה"}</p>
      {error.digest ? <p className="bkp-note">קוד שגיאה: {error.digest}</p> : null}
      <button type="button" className="adm-btn adm-btn--primary" onClick={() => reset()}>
        נסה שוב
      </button>
    </div>
  );
}
