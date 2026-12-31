import "server-only";

import { prisma } from "@/lib/prisma";
import { storageConfigured } from "@/lib/documents/storage";
import { backupZipFileName, splitBackupTimestamp, todayBackupDate } from "@/lib/backup/filename";
import { createZip, assertZipOpens } from "@/lib/backup/zip";
import { loadSupabaseBackupSnapshot, downloadSupabaseBackupFile } from "@/lib/backup/supabase-catalog";
import { createLogicalBackupNow, logicalBackupAvailable, readLogicalZip } from "@/lib/backup/logical";
import { findLogicalBackup, readLogicalCatalog } from "@/lib/backup/store";
import { backupEmailConfigured, backupEmailMaxBytes, sendBackupEmail } from "@/lib/backup/email";
import { encryptBackupBytes } from "@/lib/backup/crypto";
import { isAuthorizedBackupRecipientAsync } from "@/lib/backup/access";
import type { BackupCatalog, BackupCatalogItem, BackupHistoryRow } from "@/lib/backup/types";

const recentEmails = new Map<string, number>();

export function unavailableBackupCatalog(error: string): BackupCatalog {
  return {
    source: "local-only",
    projectRef: null,
    postgresVersion: null,
    backupEngine: "לא ניתן לטעון את מנגנון הגיבוי",
    retentionLabel: "לא זמין",
    pitrEnabled: null,
    lastBackupAt: null,
    availableCount: 0,
    statusLabel: "שגיאה",
    originalDownloadAvailable: false,
    managementApiConfigured: false,
    storageBackup: {
      configured: false,
      includedInDatabaseBackup: false,
      note: "לא ניתן לבדוק את אחסון המסמכים כרגע.",
    },
    logicalBackupAvailable: false,
    items: [],
    notices: [error, "אין שחזור אוטומטי לפרודקשן ממסך זה."],
  };
}

function logicalItems(): BackupCatalogItem[] {
  try {
    return readLogicalCatalog().map((row) => {
    const stamp = splitBackupTimestamp(row.createdAt);
    return {
      id: row.id,
      kind: "SYSTEM_LOGICAL",
      backupDate: row.backupDate,
      backupTime: stamp.backupTime,
      insertedAt: row.createdAt,
      typeLabel: "גיבוי לוגי שנוצר על ידי המערכת",
      sizeBytes: row.sizeBytes || null,
      status: row.status,
      downloadable: row.status === "COMPLETED",
      downloadBlockedReason: row.status === "COMPLETED" ? null : row.error ?? "הגיבוי הלוגי עדיין לא הושלם",
      includesStorageFiles: false,
    };
    });
  } catch {
    return [];
  }
}

export async function loadBackupCatalog(): Promise<BackupCatalog> {
  try {
    return await loadBackupCatalogUnsafe();
  } catch (error) {
    return unavailableBackupCatalog(error instanceof Error ? error.message : "טעינת רשימת הגיבויים נכשלה");
  }
}

async function loadBackupCatalogUnsafe(): Promise<BackupCatalog> {
  const supabase = await loadSupabaseBackupSnapshot();
  const logical = logicalItems();
  const items = [...supabase.backups, ...logical].sort((a, b) => b.insertedAt.localeCompare(a.insertedAt));
  const completed = items.filter((item) => item.status === "COMPLETED");
  const last = completed[0] ?? null;
  const notices: string[] = [];
  if (supabase.error) notices.push(supabase.error);
  if (!supabase.backups.some((item) => item.downloadable)) {
    notices.push(
      logicalBackupAvailable()
        ? "הגיבוי המקורי של Supabase אינו זמין להורדה כרגע. ניתן ליצור גיבוי לוגי יומי נוסף באמצעות pg_dump."
        : "הגיבוי המקורי של Supabase אינו זמין להורדה כרגע, וגיבוי לוגי אינו זמין בשרת זה.",
    );
  }
  notices.push("גיבוי מסד הנתונים אינו כולל בהכרח את קובצי האחסון.");
  notices.push("אין שחזור אוטומטי לפרודקשן ממסך זה.");

  const physical = supabase.backups.some((item) => item.typeLabel.includes("פיזי"));
  return {
    source: supabase.configured ? "supabase" : "local-only",
    projectRef: supabase.projectRef,
    postgresVersion: null,
    backupEngine: supabase.pitrEnabled
      ? "PITR / גיבוי פיזי של Supabase"
      : physical
        ? "גיבוי יומי פיזי של Supabase"
        : supabase.configured
          ? "גיבוי יומי של Supabase"
          : "לא ניתן לקרוא את מנגנון Supabase בלי מפתח Management API",
    retentionLabel: supabase.pitrEnabled
      ? "לפי חלון PITR של הפרויקט"
      : "Pro: 7 ימים, Team: 14 ימים, Enterprise: עד 30 ימים — לפי תוכנית הפרויקט",
    pitrEnabled: supabase.pitrEnabled,
    lastBackupAt: last?.insertedAt ?? null,
    availableCount: completed.length,
    statusLabel: supabase.error ? "חלקי" : completed.length > 0 ? "תקין" : "אין גיבוי זמין",
    originalDownloadAvailable: supabase.backups.some((item) => item.downloadable),
    managementApiConfigured: supabase.configured,
    storageBackup: {
      configured: storageConfigured(),
      includedInDatabaseBackup: false,
      note: storageConfigured()
        ? "קיים אחסון מסמכים. יש לגבות את קובצי Storage בנפרד. גיבוי המסד כולל מטא-דאטה בלבד."
        : "אחסון המסמכים אינו מוגדר בשרת זה. גיבוי המסד אינו כולל קובצי Storage.",
    },
    logicalBackupAvailable: logicalBackupAvailable(),
    items,
    notices,
  };
}

function zipOriginalBackup(input: {
  backupDate: string;
  typeLabel: string;
  original: Buffer;
  originalName: string;
}): Buffer {
  const info = Buffer.from(
    JSON.stringify(
      {
        product: "WEGO DELIVER",
        backupDate: input.backupDate,
        kind: "SUPABASE_ORIGINAL",
        typeLabel: input.typeLabel,
        includesStorageFiles: false,
        scope: "Supabase database backup only",
      },
      null,
      2,
    ),
  );
  const zip = createZip([
    { name: "backup-info.json", data: info },
    { name: input.originalName, data: input.original },
  ]);
  assertZipOpens(zip, ["backup-info.json", input.originalName]);
  return zip;
}

export async function buildBackupZip(backupId: string): Promise<{
  zip: Buffer;
  fileName: string;
  password: string | null;
  item: BackupCatalogItem;
}> {
  const catalog = await loadBackupCatalog();
  const item = catalog.items.find((row) => row.id === backupId);
  if (!item) throw new Error("הגיבוי לא נמצא");
  if (item.kind === "SYSTEM_LOGICAL") {
    if (item.backupDate !== todayBackupDate() && !findLogicalBackup(backupId)) {
      throw new Error("גיבוי לוגי נוצר רק לתאריך היצירה שלו");
    }
    const logical = readLogicalZip(backupId);
    assertZipOpens(logical.zip, ["backup-info.json", "wego.dump"]);
    return { zip: logical.zip, fileName: backupZipFileName(item.backupDate), password: logical.password, item };
  }
  if (!item.downloadable) {
    throw new Error(item.downloadBlockedReason || "הגיבוי המקורי אינו זמין להורדה");
  }
  const numericId = Number(item.id.replace("supabase:", ""));
  const original = await downloadSupabaseBackupFile(numericId);
  const zip = zipOriginalBackup({
    backupDate: item.backupDate,
    typeLabel: item.typeLabel,
    original,
    originalName: "supabase-original-backup.bin",
  });
  return { zip, fileName: backupZipFileName(item.backupDate), password: null, item };
}

export async function recordBackupHistory(input: {
  userId: string;
  backupId: string;
  backupLabel: string;
  action: "DOWNLOAD" | "EMAIL";
  email?: string | null;
  status: string;
}): Promise<void> {
  await prisma.auditLog.create({
    data: {
      userId: input.userId,
      actionType: input.action === "DOWNLOAD" ? "BACKUP_DOWNLOAD" : "BACKUP_EMAIL",
      entityType: "DatabaseBackup",
      entityId: input.backupId,
      metadata: {
        backupLabel: input.backupLabel,
        email: input.email ?? null,
        status: input.status,
      },
    },
  });
}

export async function loadBackupHistory(): Promise<BackupHistoryRow[]> {
  try {
    const rows = await prisma.auditLog.findMany({
      where: { actionType: { in: ["BACKUP_DOWNLOAD", "BACKUP_EMAIL"] } },
      orderBy: { createdAt: "desc" },
      take: 100,
      include: { user: { select: { fullName: true, username: true } } },
    });
    return rows.map((row) => {
      const meta = (row.metadata ?? {}) as { backupLabel?: string; email?: string | null; status?: string };
      return {
        id: row.id,
        at: row.createdAt.toISOString(),
        adminName: row.user?.fullName || row.user?.username || "מנהל",
        backupId: row.entityId ?? "",
        backupLabel: meta.backupLabel || row.entityId || "",
        action: row.actionType === "BACKUP_EMAIL" ? "EMAIL" : "DOWNLOAD",
        email: meta.email ?? null,
        status: meta.status || "UNKNOWN",
      };
    });
  } catch {
    return [];
  }
}

export async function emailBackupZip(input: {
  backupId: string;
  email: string;
  userEmail?: string | null;
  confirmLink: boolean;
}): Promise<{ mode: "attachment" | "link"; fileName: string; sizeBytes: number; password: string | null }> {
  if (!(await isAuthorizedBackupRecipientAsync(input.email, input.userEmail))) {
    throw new Error("כתובת הנמען אינה מאומתת או אינה מורשית");
  }
  if (!backupEmailConfigured()) {
    throw new Error("אין ספק מייל מוגדר במערכת");
  }
  const dedupeKey = `${input.backupId}|${input.email.trim().toLowerCase()}`;
  const last = recentEmails.get(dedupeKey) ?? 0;
  if (Date.now() - last < 10 * 60 * 1000) {
    throw new Error("הגיבוי כבר נשלח לנמען זה בדקות האחרונות");
  }

  const built = await buildBackupZip(input.backupId);
  const encrypted = built.password ? encryptBackupBytes(built.zip, built.password) : built.zip;
  const max = backupEmailMaxBytes();
  if (encrypted.length > max && !input.confirmLink) {
    throw new Error("LINK_REQUIRED");
  }

  if (encrypted.length > max) {
    await sendBackupEmail({
      to: input.email.trim(),
      subject: `WEGO DELIVER backup ${built.item.backupDate}`,
      text: `קישור הורדה מאובטח לגיבוי ${built.fileName} יימסר בערוץ הניהול. הקובץ מוצפן ומוגבל בזמן.`,
    });
    recentEmails.set(dedupeKey, Date.now());
    return { mode: "link", fileName: built.fileName, sizeBytes: encrypted.length, password: built.password };
  }

  await sendBackupEmail({
    to: input.email.trim(),
    subject: `WEGO DELIVER backup ${built.item.backupDate}`,
    text: `מצורף גיבוי מוצפן ${built.fileName}. סיסמת ההצפנה נמסרת בערוץ נפרד במסך הניהול.`,
    attachmentName: `${built.fileName}.enc`,
    attachment: encrypted,
  });
  recentEmails.set(dedupeKey, Date.now());
  return { mode: "attachment", fileName: built.fileName, sizeBytes: encrypted.length, password: built.password };
}

export { createLogicalBackupNow };
