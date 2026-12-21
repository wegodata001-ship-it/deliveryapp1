/**
 * מפתח קיבוץ קליטה אחת.
 * קוד התשלום ייחודי לרשומה הראשית, ולכן שורות FIFO אחיות חולקות paymentNumber.
 */
export function paymentIntakeCaptureKey(p: {
  id?: string;
  paymentCode?: string | null;
  paymentNumber?: number | null;
}): string {
  const paymentNumber = Number(p.paymentNumber);
  if (Number.isInteger(paymentNumber) && paymentNumber > 0) {
    return `num:${paymentNumber}`;
  }
  const code = (p.paymentCode ?? "").trim();
  if (code) return `code:${code}`;
  if (p.id) return `id:${p.id}`;
  return "row:unknown";
}

export function shouldContributePaymentToFlowIntake(
  p: {
    id?: string;
    paymentCode?: string | null;
    paymentNumber?: number | null;
    methodAllocations?: Array<unknown> | null;
  },
  captureKeysWithAllocations: Set<string>,
): boolean {
  const key = paymentIntakeCaptureKey(p);
  const hasAlloc = (p.methodAllocations?.length ?? 0) > 0;
  if (captureKeysWithAllocations.has(key) && !hasAlloc) return false;
  return true;
}

export function captureKeysWithMethodAllocations(
  payments: Array<{
    id?: string;
    paymentCode?: string | null;
    paymentNumber?: number | null;
    methodAllocations?: Array<unknown> | null;
  }>,
): Set<string> {
  const keys = new Set<string>();
  for (const p of payments) {
    if ((p.methodAllocations?.length ?? 0) > 0) {
      keys.add(paymentIntakeCaptureKey(p));
    }
  }
  return keys;
}
