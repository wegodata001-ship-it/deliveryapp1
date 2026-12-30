/** פירוט תקבולים לרשימת תשלומים — סכימה לפי אמצעי ומטבע, בלי לשנות סכומים שמורים */

import { normalizePaymentMethodSlug } from "@/lib/payment-breakdown-shared";
import { getBusinessWeekClosingDate } from "@/lib/work-week";

export type PaymentsListAllocation = {
  method: string;
  currency: string;
  sourceAmount: number;
  amountUsd: number;
};

export type PaymentsListMethodBreakdown = {
  cashUsd: number;
  cashIls: number;
  creditUsd: number;
  creditIls: number;
  bankIls: number;
  bankUsd: number;
  checkUsd: number;
  checkIls: number;
  otherUsd: number;
  otherIls: number;
  totalUsd: number;
};

export type PaymentsListBreakdownSource = {
  allocations?: PaymentsListAllocation[] | null;
  paymentMethod?: string | null;
  usdPaymentMethod?: string | null;
  ilsPaymentMethod?: string | null;
  sourceCurrency?: string | null;
  sourceAmount?: number | null;
  amountUsd?: number | null;
  amountIls?: number | null;
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function num(n: unknown): number {
  const v = typeof n === "number" ? n : Number(n);
  return Number.isFinite(v) ? v : 0;
}

function emptyBreakdown(): PaymentsListMethodBreakdown {
  return {
    cashUsd: 0,
    cashIls: 0,
    creditUsd: 0,
    creditIls: 0,
    bankIls: 0,
    bankUsd: 0,
    checkUsd: 0,
    checkIls: 0,
    otherUsd: 0,
    otherIls: 0,
    totalUsd: 0,
  };
}

function addToBreakdown(
  out: PaymentsListMethodBreakdown,
  method: string,
  currency: string,
  sourceAmount: number,
  amountUsd: number,
): void {
  const bucket = normalizePaymentMethodSlug(method);
  const cur = currency.trim().toUpperCase() === "USD" ? "USD" : "ILS";
  const source = round2(Math.max(0, sourceAmount));
  const usd = round2(Math.max(0, amountUsd));
  if (source <= 0 && usd <= 0) return;

  if (bucket === "CASH" && cur === "USD") out.cashUsd = round2(out.cashUsd + (source || usd));
  else if (bucket === "CASH") out.cashIls = round2(out.cashIls + source);
  else if (bucket === "CREDIT" && cur === "USD") out.creditUsd = round2(out.creditUsd + (source || usd));
  else if (bucket === "CREDIT") out.creditIls = round2(out.creditIls + source);
  else if (bucket === "BANK_TRANSFER" && cur === "USD") out.bankUsd = round2(out.bankUsd + (source || usd));
  else if (bucket === "BANK_TRANSFER") out.bankIls = round2(out.bankIls + source);
  else if (bucket === "CHECK" && cur === "USD") out.checkUsd = round2(out.checkUsd + (source || usd));
  else if (bucket === "CHECK") out.checkIls = round2(out.checkIls + source);
  else if (cur === "USD") out.otherUsd = round2(out.otherUsd + (source || usd));
  else out.otherIls = round2(out.otherIls + source);

  out.totalUsd = round2(out.totalUsd + usd);
}

function fallbackAllocations(source: PaymentsListBreakdownSource): PaymentsListAllocation[] {
  const rows: PaymentsListAllocation[] = [];
  const usdMethod = source.usdPaymentMethod?.trim() || "";
  const ilsMethod = source.ilsPaymentMethod?.trim() || "";
  const amountUsd = num(source.amountUsd);
  const amountIls = num(source.amountIls);
  const sourceAmount = num(source.sourceAmount);
  const sourceCurrency = (source.sourceCurrency ?? "").trim().toUpperCase();
  const paymentMethod = source.paymentMethod?.trim() || "";

  if (usdMethod && amountUsd > 0) {
    rows.push({ method: usdMethod, currency: "USD", sourceAmount: amountUsd, amountUsd });
  }
  if (ilsMethod && amountIls > 0) {
    rows.push({
      method: ilsMethod,
      currency: "ILS",
      sourceAmount: amountIls,
      amountUsd: amountUsd > 0 && !usdMethod ? amountUsd : 0,
    });
  }
  if (rows.length > 0) return rows;

  if (paymentMethod && paymentMethod !== "OTHER") {
    if (sourceCurrency === "USD" || (amountUsd > 0 && amountIls <= 0)) {
      const usd = sourceAmount > 0 && sourceCurrency === "USD" ? sourceAmount : amountUsd;
      rows.push({ method: paymentMethod, currency: "USD", sourceAmount: usd, amountUsd: amountUsd || usd });
    } else if (amountIls > 0 || sourceCurrency === "ILS") {
      const ils = sourceAmount > 0 ? sourceAmount : amountIls;
      rows.push({
        method: paymentMethod,
        currency: "ILS",
        sourceAmount: ils,
        amountUsd,
      });
    }
  }
  return rows;
}

export function buildPaymentsListMethodBreakdown(
  source: PaymentsListBreakdownSource,
): PaymentsListMethodBreakdown {
  const out = emptyBreakdown();
  const allocations =
    source.allocations && source.allocations.length > 0
      ? source.allocations
      : fallbackAllocations(source);
  for (const row of allocations) {
    addToBreakdown(out, row.method, row.currency, num(row.sourceAmount), num(row.amountUsd));
  }
  if (out.totalUsd <= 0) out.totalUsd = round2(Math.max(0, num(source.amountUsd)));
  return out;
}

export function sumPaymentsListMethodBreakdowns(
  rows: PaymentsListMethodBreakdown[],
): PaymentsListMethodBreakdown {
  const out = emptyBreakdown();
  for (const row of rows) {
    out.cashUsd = round2(out.cashUsd + row.cashUsd);
    out.cashIls = round2(out.cashIls + row.cashIls);
    out.creditUsd = round2(out.creditUsd + row.creditUsd);
    out.creditIls = round2(out.creditIls + row.creditIls);
    out.bankIls = round2(out.bankIls + row.bankIls);
    out.bankUsd = round2(out.bankUsd + row.bankUsd);
    out.checkUsd = round2(out.checkUsd + row.checkUsd);
    out.checkIls = round2(out.checkIls + row.checkIls);
    out.otherUsd = round2(out.otherUsd + row.otherUsd);
    out.otherIls = round2(out.otherIls + row.otherIls);
    out.totalUsd = round2(out.totalUsd + row.totalUsd);
  }
  return out;
}

export function paymentsListDisplayDateYmd(
  weekCode: string | null | undefined,
  fallbackYmd: string | null | undefined,
): string {
  return getBusinessWeekClosingDate(weekCode) || fallbackYmd?.trim() || "—";
}

export function formatPaymentsListMoney(amount: number, currency: "USD" | "ILS"): string {
  if (!Number.isFinite(amount) || amount === 0) return "—";
  const n = amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return currency === "USD" ? `$${n}` : `₪${n}`;
}

export function formatPaymentsListMixedMoney(usd: number, ils: number): string {
  const parts = [
    usd > 0 ? formatPaymentsListMoney(usd, "USD") : null,
    ils > 0 ? formatPaymentsListMoney(ils, "ILS") : null,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : "—";
}
