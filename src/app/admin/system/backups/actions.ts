"use server";

import { requireAuth } from "@/lib/admin-auth";
import { canManageBackups, verifyBackupReauth } from "@/lib/backup/access";
import {
  buildBackupZip,
  createLogicalBackupNow,
  emailBackupZip,
  loadBackupCatalog,
  loadBackupHistory,
  recordBackupHistory,
} from "@/lib/backup/service";
import { issueBackupDownloadToken } from "@/lib/backup/download-token";

async function requireBackupAdmin() {
  const me = await requireAuth();
  if (!canManageBackups(me)) {
    return { ok: false as const, error: "גישה לגיבויים מותרת ל-Super Admin בלבד" };
  }
  return { ok: true as const, me };
}

export async function loadBackupPageAction() {
  const auth = await requireBackupAdmin();
  if (!auth.ok) return auth;
  const [catalog, history] = await Promise.all([loadBackupCatalog(), loadBackupHistory()]);
  return { ok: true as const, catalog, history };
}

export async function createLogicalBackupAction(password: string) {
  const auth = await requireBackupAdmin();
  if (!auth.ok) return auth;
  if (!(await verifyBackupReauth(auth.me.id, password))) {
    return { ok: false as const, error: "אימות נוסף נכשל" };
  }
  try {
    const row = await createLogicalBackupNow();
    return { ok: true as const, id: row.id, backupDate: row.backupDate, status: row.status };
  } catch (error) {
    return { ok: false as const, error: error instanceof Error ? error.message : "יצירת הגיבוי הלוגי נכשלה" };
  }
}

export async function prepareBackupDownloadAction(backupId: string, password: string) {
  const auth = await requireBackupAdmin();
  if (!auth.ok) return auth;
  if (!(await verifyBackupReauth(auth.me.id, password))) {
    await recordBackupHistory({
      userId: auth.me.id,
      backupId,
      backupLabel: backupId,
      action: "DOWNLOAD",
      status: "DENIED",
    });
    return { ok: false as const, error: "אימות נוסף נכשל" };
  }
  try {
    const built = await buildBackupZip(backupId);
    const token = issueBackupDownloadToken(backupId, auth.me.id);
    await recordBackupHistory({
      userId: auth.me.id,
      backupId,
      backupLabel: `${built.item.backupDate} ${built.item.typeLabel}`,
      action: "DOWNLOAD",
      status: "READY",
    });
    return {
      ok: true as const,
      downloadUrl: `/api/admin/backups/download?token=${encodeURIComponent(token)}`,
      fileName: built.fileName,
      sizeBytes: built.zip.length,
      encryptionPassword: built.password,
    };
  } catch (error) {
    await recordBackupHistory({
      userId: auth.me.id,
      backupId,
      backupLabel: backupId,
      action: "DOWNLOAD",
      status: "FAILED",
    });
    return { ok: false as const, error: error instanceof Error ? error.message : "הכנת ההורדה נכשלה" };
  }
}

export async function sendBackupEmailAction(input: {
  backupId: string;
  email: string;
  password: string;
  confirmLink: boolean;
}) {
  const auth = await requireBackupAdmin();
  if (!auth.ok) return auth;
  if (!(await verifyBackupReauth(auth.me.id, input.password))) {
    return { ok: false as const, error: "אימות נוסף נכשל" };
  }
  try {
    const sent = await emailBackupZip({
      backupId: input.backupId,
      email: input.email,
      userEmail: auth.me.email,
      confirmLink: input.confirmLink,
    });
    await recordBackupHistory({
      userId: auth.me.id,
      backupId: input.backupId,
      backupLabel: sent.fileName,
      action: "EMAIL",
      email: input.email.trim().toLowerCase(),
      status: sent.mode === "link" ? "LINK_SENT" : "SENT",
    });
    return { ok: true as const, ...sent };
  } catch (error) {
    const message = error instanceof Error ? error.message : "שליחת הגיבוי נכשלה";
    await recordBackupHistory({
      userId: auth.me.id,
      backupId: input.backupId,
      backupLabel: input.backupId,
      action: "EMAIL",
      email: input.email.trim().toLowerCase(),
      status: message === "LINK_REQUIRED" ? "LINK_REQUIRED" : "FAILED",
    });
    return { ok: false as const, error: message, linkRequired: message === "LINK_REQUIRED" };
  }
}
