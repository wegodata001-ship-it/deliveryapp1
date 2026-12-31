const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const BACKUP_DISPLAY_TIMEZONE = "Asia/Jerusalem";

export function backupZipFileName(backupDate: string): string {
  if (!DATE_RE.test(backupDate)) {
    throw new Error("תאריך גיבוי לא תקין");
  }
  return `WEGO-DELIVER-Backup-${backupDate}.zip`;
}

function zonedParts(date: Date): Record<string, string> {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: BACKUP_DISPLAY_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  return Object.fromEntries(parts.filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
}

export function todayBackupDate(now = new Date()): string {
  const parts = zonedParts(now);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function splitBackupTimestamp(iso: string): { backupDate: string; backupTime: string } {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return { backupDate: "", backupTime: "" };
  }
  const parts = zonedParts(date);
  return {
    backupDate: `${parts.year}-${parts.month}-${parts.day}`,
    backupTime: `${parts.hour}:${parts.minute}:${parts.second}`,
  };
}

export function formatBackupDateTime(iso: string | null | undefined): string {
  if (!iso) return "אין גיבוי זמין";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "תאריך לא תקין";
  const parts = zonedParts(date);
  return `${parts.day}.${parts.month}.${parts.year}, ${parts.hour}:${parts.minute}:${parts.second}`;
}

export function formatBytes(size: number | null): string {
  if (size == null || !Number.isFinite(size) || size < 0) return "לא זמין";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(2)} MB`;
}
