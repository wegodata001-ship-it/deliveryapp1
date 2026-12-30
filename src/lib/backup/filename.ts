const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function backupZipFileName(backupDate: string): string {
  if (!DATE_RE.test(backupDate)) {
    throw new Error("תאריך גיבוי לא תקין");
  }
  return `WEGO-DELIVER-Backup-${backupDate}.zip`;
}

export function todayBackupDate(now = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function splitBackupTimestamp(iso: string): { backupDate: string; backupTime: string } {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return { backupDate: "", backupTime: "" };
  }
  const backupDate = todayBackupDate(date);
  const backupTime = date.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  return { backupDate, backupTime };
}

export function formatBytes(size: number | null): string {
  if (size == null || !Number.isFinite(size) || size < 0) return "לא זמין";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(2)} MB`;
}
