import type { SerializedFinancial } from "@/lib/financial-settings.shared";

export const DOLLAR_RATE_UNAVAILABLE_LABEL = "לא זמין";

function formatRateField(raw: string | null | undefined): string | null {
  const t = raw?.trim();
  if (!t) return null;
  const n = Number(t.replace(",", "."));
  if (Number.isFinite(n) && n > 0) return n.toFixed(4);
  return null;
}

/** שער סופי מספרי — SSOT להמרת תצוגה USD → ₪. 0 רק כשהשער אינו זמין. */
export function displayDollarRateNumber(financial: SerializedFinancial | null | undefined): number {
  const raw = formatRateField(financial?.finalDollarRate) ?? formatRateField(financial?.baseDollarRate);
  if (!raw) return 0;
  return Number(raw);
}

/** תצוגת שער דולר בסרגל — שער סופי פעיל, ובלי אפס שגוי כשהשער חסר */
export function displayDollarRate(financial: SerializedFinancial | null | undefined): string {
  return formatRateField(financial?.finalDollarRate) ?? formatRateField(financial?.baseDollarRate) ?? DOLLAR_RATE_UNAVAILABLE_LABEL;
}

export function displayDollarRateTitle(financial: SerializedFinancial | null | undefined): string | undefined {
  if (!financial) return "שער הדולר אינו זמין";
  const final = displayDollarRate(financial);
  if (final === DOLLAR_RATE_UNAVAILABLE_LABEL) return "שער הדולר אינו זמין";
  const base = formatRateField(financial.baseDollarRate) ?? final;
  const feeN = Number(String(financial.dollarFee ?? "0").replace(",", "."));
  const fee = Number.isFinite(feeN) && feeN >= 0 ? feeN.toFixed(4) : "0.0000";
  return `בסיס ${base} + עלות שער ${fee} = סופי ${final} ₪/USD`;
}
