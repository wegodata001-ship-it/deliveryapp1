import "server-only";

export type BackupEmailPayload = {
  to: string;
  subject: string;
  text: string;
  attachmentName?: string;
  attachment?: Buffer;
};

export function backupEmailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.trim() || process.env.BACKUP_SMTP_HOST?.trim());
}

export function backupEmailMaxBytes(): number {
  const raw = Number(process.env.BACKUP_EMAIL_MAX_BYTES ?? 8_000_000);
  return Number.isFinite(raw) && raw > 0 ? raw : 8_000_000;
}

export async function sendBackupEmail(payload: BackupEmailPayload): Promise<void> {
  const resend = process.env.RESEND_API_KEY?.trim();
  if (resend) {
    const body: Record<string, unknown> = {
      from: process.env.BACKUP_EMAIL_FROM || "WEGO DELIVER <noreply@wegodeliver.local>",
      to: [payload.to],
      subject: payload.subject,
      text: payload.text,
    };
    if (payload.attachment && payload.attachmentName) {
      body.attachments = [
        {
          filename: payload.attachmentName,
          content: payload.attachment.toString("base64"),
        },
      ];
    }
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resend}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error("שליחת המייל נכשלה");
    return;
  }
  throw new Error("אין ספק מייל מוגדר במערכת. יש להגדיר RESEND_API_KEY או BACKUP_SMTP_HOST בצד השרת.");
}
