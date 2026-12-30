/** סיכום תקבולים בפועל לפי מטבע מקורי ואמצעי תשלום — בלי המרה כתקבול נוסף */

import type { PaymentsListMethodBreakdown } from "@/lib/payments-source-breakdown";

export type PaymentsCollectionCardId =
  | "captures"
  | "totalIls"
  | "totalUsd"
  | "cashIls"
  | "cashUsd"
  | "bankIls"
  | "bankUsd"
  | "creditIls"
  | "checkIls";

export type PaymentsCollectionSummary = {
  captureCount: number;
  cashIls: number;
  cashUsd: number;
  bankIls: number;
  bankUsd: number;
  creditIls: number;
  checkIls: number;
  totalIls: number;
  totalUsd: number;
};

export type PaymentsCollectionMethodRow = {
  id: Exclude<PaymentsCollectionCardId, "captures" | "totalIls" | "totalUsd">;
  label: string;
  currency: "ILS" | "USD";
  amount: number;
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function money(n: number): number {
  return Number.isFinite(n) ? round2(Math.max(0, n)) : 0;
}

export function emptyPaymentsCollectionSummary(): PaymentsCollectionSummary {
  return {
    captureCount: 0,
    cashIls: 0,
    cashUsd: 0,
    bankIls: 0,
    bankUsd: 0,
    creditIls: 0,
    checkIls: 0,
    totalIls: 0,
    totalUsd: 0,
  };
}

/** סה״כ שקלים = מזומן + העברות + אשראי + צ׳קים. סה״כ דולרים = מזומן + העברות. */
export function paymentsCollectionSummaryFromBreakdown(
  breakdown: PaymentsListMethodBreakdown,
  captureCount = 0,
): PaymentsCollectionSummary {
  const cashIls = money(breakdown.cashIls);
  const cashUsd = money(breakdown.cashUsd);
  const bankIls = money(breakdown.bankIls);
  const bankUsd = money(breakdown.bankUsd);
  const creditIls = money(breakdown.creditIls);
  const checkIls = money(breakdown.checkIls);
  return {
    captureCount: Math.max(0, Math.floor(captureCount)),
    cashIls,
    cashUsd,
    bankIls,
    bankUsd,
    creditIls,
    checkIls,
    totalIls: round2(cashIls + bankIls + creditIls + checkIls),
    totalUsd: round2(cashUsd + bankUsd),
  };
}

export function paymentsCollectionMethodRows(
  summary: PaymentsCollectionSummary,
): PaymentsCollectionMethodRow[] {
  return [
    { id: "cashIls", label: "מזומן שקל", currency: "ILS", amount: summary.cashIls },
    { id: "cashUsd", label: "מזומן דולר", currency: "USD", amount: summary.cashUsd },
    { id: "bankIls", label: "העברות שקל", currency: "ILS", amount: summary.bankIls },
    { id: "bankUsd", label: "העברות דולר", currency: "USD", amount: summary.bankUsd },
    { id: "creditIls", label: "אשראי שקל", currency: "ILS", amount: summary.creditIls },
    { id: "checkIls", label: "צ׳קים שקל", currency: "ILS", amount: summary.checkIls },
  ];
}

export function paymentsCollectionCardFilter(card: PaymentsCollectionCardId): {
  paymentMethod?: string;
  currency?: "ILS" | "USD";
  collectionScope?: "ils" | "usd";
} {
  switch (card) {
    case "captures":
      return {};
    case "totalIls":
      return { collectionScope: "ils", currency: "ILS" };
    case "totalUsd":
      return { collectionScope: "usd", currency: "USD" };
    case "cashIls":
      return { paymentMethod: "CASH", currency: "ILS" };
    case "cashUsd":
      return { paymentMethod: "CASH", currency: "USD" };
    case "bankIls":
      return { paymentMethod: "BANK_TRANSFER", currency: "ILS" };
    case "bankUsd":
      return { paymentMethod: "BANK_TRANSFER", currency: "USD" };
    case "creditIls":
      return { paymentMethod: "CREDIT", currency: "ILS" };
    case "checkIls":
      return { paymentMethod: "CHECK", currency: "ILS" };
  }
}

export function formatPaymentsCollectionAmount(amount: number, currency: "ILS" | "USD"): string {
  const n = money(amount).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return currency === "USD" ? `$${n}` : `₪${n}`;
}

export function paymentsCollectionExportLines(
  summary: PaymentsCollectionSummary,
  meta: { countryLabel: string; weekCode?: string; fromYmd?: string; toYmd?: string },
): string[][] {
  const week = meta.weekCode?.trim() ? `שבוע ${meta.weekCode.trim()}` : "כל השבועות";
  const range =
    meta.fromYmd?.trim() || meta.toYmd?.trim()
      ? `${meta.fromYmd?.trim() || "…"} — ${meta.toYmd?.trim() || "…"}`
      : "";
  const lines: string[][] = [
    [`סיכום תקבולים בפועל · ${meta.countryLabel} · ${week}${range ? ` · ${range}` : ""}`],
    ["מספר קליטות תשלום", String(summary.captureCount)],
    ["סה״כ שקלים שהתקבלו", formatPaymentsCollectionAmount(summary.totalIls, "ILS")],
    ["סה״כ דולרים שהתקבלו", formatPaymentsCollectionAmount(summary.totalUsd, "USD")],
  ];
  for (const row of paymentsCollectionMethodRows(summary)) {
    lines.push([row.label, formatPaymentsCollectionAmount(row.amount, row.currency)]);
  }
  lines.push([]);
  return lines;
}
