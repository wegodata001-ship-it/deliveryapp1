import type { PaymentLine } from "@/lib/payment-updated";

function amountPositive(value: number | "" | undefined): boolean {
  if (typeof value === "number") return Number.isFinite(value) && value > 0;
  const n = Number(String(value ?? "").replace(/,/g, "").trim());
  return Number.isFinite(n) && n > 0;
}

/** טיוטת קליטה שטרם נשמרה — סכום שהוזן בטופס. */
export function paymentLinesHaveDraftAmount(lines: PaymentLine[] | null | undefined): boolean {
  if (!lines?.length) return false;
  return lines.some(
    (line) =>
      amountPositive(line.usdAmount) ||
      amountPositive(line.ilsAmount) ||
      amountPositive(line.amount),
  );
}

export function paymentIntakeDraftStashKey(customerId: string, weekCode: string): string {
  return `${customerId.trim()}|${weekCode.trim().toUpperCase()}`;
}
