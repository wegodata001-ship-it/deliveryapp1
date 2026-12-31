/** סיבות ביטול חשבונית — רשימה סגורה לקליטה ולבקשת ביטול. */
export const INVOICE_CANCEL_REASONS = [
  "טעות בסכום התשלום.",
  "טעות באמצעי התשלום.",
  "טעות בשער הדולר.",
  "טעות בבחירת הלקוח.",
  "טעות בשבוע הקליטה.",
  "טעות בתאריך התשלום.",
  "תשלום כפול.",
  "טעות בחישוב מע\"מ.",
  "ביטול לבקשת הלקוח.",
  "קליטת תשלום מחדש.",
  "אחר.",
] as const;

export type InvoiceCancelReason = (typeof INVOICE_CANCEL_REASONS)[number];

const REASON_SET = new Set<string>(INVOICE_CANCEL_REASONS);

export function isInvoiceCancelReason(value: string | null | undefined): value is InvoiceCancelReason {
  return REASON_SET.has((value ?? "").trim());
}

function auditText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text.length ? text : null;
}

/** Reason and notes stored on an invoice-cancel audit row. */
export function invoiceCancelActivityDetail(metadata: unknown): string | null {
  if (metadata == null || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const record = metadata as Record<string, unknown>;
  const reason = auditText(record.cancelReason) ?? auditText(record.reason);
  const notes = auditText(record.notes);
  const parts: string[] = [];
  if (reason) parts.push(`סיבה: ${reason}`);
  if (notes && !(reason ?? "").includes(notes)) parts.push(`הערות: ${notes}`);
  return parts.length ? parts.join(" · ") : null;
}
