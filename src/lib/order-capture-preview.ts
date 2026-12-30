/**
 * תצוגת סיכום מחושב בצד לקוח (מספרים) — ללא Prisma.Decimal.
 * לשימוש בהזמנה חדשה; השרת שומר חישוב מדויק ב-Decimal.
 */
export type OrderSummaryPreview = {
  amountUsd: number;
  feeUsd: number;
  totalUsd: number;
  /** שער סופי (בסיס + עמלה) — usd_rate_used בזמן שמירה */
  finalRate: number;
  /** סכום לפני עמלה בשקלים: סכום ההזמנה × שער */
  amountNisFromRate: number;
  totalIlsWithVat: number;
  totalIlsWithoutVat: number;
  vatAmount: number;
  vatPercent: number;
};

export function previewOrderIlsSummary(
  amountUsd: number,
  feeUsd: number,
  finalRate: number,
  vatPercent: number = 18,
): OrderSummaryPreview | null {
  if (!Number.isFinite(amountUsd) || amountUsd < 0 || !Number.isFinite(finalRate) || finalRate <= 0) return null;
  const fee = Number.isFinite(feeUsd) && feeUsd >= 0 ? feeUsd : 0;
  const totalUsd = amountUsd + fee;
  const dealIls = Math.round(amountUsd * finalRate * 100) / 100;
  const commissionIls = Math.round(fee * finalRate * 100) / 100;
  const totalIlsWithoutVat = Math.round((dealIls + commissionIls) * 100) / 100;
  const vatAmount = Math.round(totalIlsWithoutVat * (vatPercent / 100) * 100) / 100;
  const totalIlsWithVat = Math.round((totalIlsWithoutVat + vatAmount) * 100) / 100;
  const amountNisFromRate = dealIls;
  return {
    amountUsd,
    feeUsd: fee,
    totalUsd,
    finalRate,
    amountNisFromRate,
    totalIlsWithVat,
    totalIlsWithoutVat,
    vatAmount,
    vatPercent,
  };
}
