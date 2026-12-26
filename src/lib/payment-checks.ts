import { normalizePaymentLine, roundMoney2, type PaymentLine, type PaymentLineCheck } from "./payment-updated";

export const CHECK_PAY_SUM_EPS = 0.02;

function validateCheckGroup(
  checks: PaymentLineCheck[],
  target: number,
  label: string,
): string | null {
  if (checks.length === 0) return `יש למלא פרטי צ׳יק ב${label}`;
  if (target <= 0) return `ב${label} יש להזין סכום`;
  let sum = 0;
  for (const c of checks) {
    if (!String(c.checkNumber ?? "").trim()) return "חסר מספר צ׳יק";
    const ymd = (c.dueDateYmd ?? "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return "חסר או לא תקין תאריך פרעון לצ׳יק";
    const amt = typeof c.amount === "number" && Number.isFinite(c.amount) ? c.amount : NaN;
    if (!Number.isFinite(amt) || amt <= 0) return "חסר או לא תקין סכום צ׳יק";
    sum += amt;
  }
  if (Math.abs(roundMoney2(sum) - roundMoney2(target)) > CHECK_PAY_SUM_EPS) {
    return `סכום הצ׳קים ב${label} אינו תואם לסכום התשלום`;
  }
  return null;
}

function checkIdentity(check: PaymentLineCheck): string {
  return [
    String(check.id ?? "").trim(),
    String(check.checkNumber ?? "").trim(),
    String(check.dueDateYmd ?? "").trim(),
    String(check.amount ?? ""),
  ].join("|");
}

/** אוסף צ׳קים לשמירה פעם אחת, גם אם אותה שורה מחזיקה checks ו-ilsChecks יחד. */
export function collectUniquePaymentLineChecks(line: PaymentLine): PaymentLineCheck[] {
  const p = normalizePaymentLine(line);
  const source =
    (p.ilsChecks?.length ?? 0) > 0 || (p.usdChecks?.length ?? 0) > 0
      ? [...(p.ilsChecks ?? []), ...(p.usdChecks ?? [])]
      : [...(p.checks ?? [])];
  const seen = new Set<string>();
  const out: PaymentLineCheck[] = [];
  for (const check of source) {
    const key = checkIdentity(check);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(check);
  }
  return out;
}

/** אימות צ׳יקים לפי מדד (דולר / שקל) בקליטת תשלום */
export function validatePaymentCheckLines(payments: PaymentLine[]): string | null {
  for (const raw of payments) {
    const p = normalizePaymentLine(raw);
    const usdAmt = typeof p.usdAmount === "number" && Number.isFinite(p.usdAmount) ? p.usdAmount : 0;
    const ilsAmt = typeof p.ilsAmount === "number" && Number.isFinite(p.ilsAmount) ? p.ilsAmount : 0;

    const method = p.paymentMethod ?? p.usdPaymentMethod ?? p.ilsPaymentMethod;
    if (method === "CHECK") {
      if (usdAmt > 0) {
        const err = validateCheckGroup(p.usdChecks ?? [], usdAmt, "סכום בדולר");
        if (err) return err;
      }
      if (ilsAmt > 0) {
        const err = validateCheckGroup(p.ilsChecks ?? [], ilsAmt, "סכום בשקל");
        if (err) return err;
      }
    }

    if (p.paymentMethod === "CHECK" && p.checks?.length) {
      const legacyAmt =
        p.currency === "ILS"
          ? ilsAmt
          : p.currency === "USD"
            ? usdAmt
            : usdAmt || ilsAmt;
      const err = validateCheckGroup(p.checks, legacyAmt, "תשלום");
      if (err) return err;
    }
  }
  return null;
}
