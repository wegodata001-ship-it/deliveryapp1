/**
 * השוואת תשלום מול חוב באותו מטבע לפני המרה.
 * ILS מול ILS, USD מול USD. המרה לדולר רק אחרי זיהוי העודף, לפי כללי הקליטה הקיימים.
 */
import { roundMoney2 } from "@/lib/payment-intake";
import { type PaymentLineVatMode } from "@/lib/payment-updated";
import {
  convertDebtUsdToIlsIncludingVat,
  convertUsdToIlsNet,
} from "@/lib/usd-balance-ils-vat";
import {
  calculatePaymentIntentDeduction,
  effectivePaymentIntentVatMode,
} from "@/lib/payment-intent-vat";
import type { PaymentBalanceCurrency } from "@/lib/payment-method-captured-balances";

const EPS = 0.02;

export type SameCurrencyIntent = {
  method: string;
  currency: PaymentBalanceCurrency;
  amountNative: number;
  vatMode?: PaymentLineVatMode | null;
};

export type SameCurrencyOverpayment = {
  totalPayUsd: number;
  openDebtUsd: number;
  closesDebtUsd: number;
  overpaymentUsd: number;
  hasOverpayment: boolean;
  comparedIn: "USD" | "ILS";
  paymentIls: number;
  debtIls: number;
  surplusIls: number;
};

function intentVatMode(intent: SameCurrencyIntent): PaymentLineVatMode {
  return effectivePaymentIntentVatMode(intent.method, intent.vatMode);
}

function ilsDebtForIntents(openDebtUsd: number, rate: number, intents: SameCurrencyIntent[]): number | null {
  if (!(rate > 0) || intents.length === 0) return null;
  const includingVat = intents.map((intent) => intentVatMode(intent) === "INCLUDING_VAT");
  if (includingVat.every(Boolean)) return convertDebtUsdToIlsIncludingVat(openDebtUsd, rate);
  if (includingVat.every((value) => !value)) return convertUsdToIlsNet(openDebtUsd, rate);
  return null;
}

function intentUsd(intent: SameCurrencyIntent, rate: number | null): number | null {
  const deduction = calculatePaymentIntentDeduction({
    amountNative: intent.amountNative,
    currency: intent.currency,
    exchangeRate: rate,
    method: intent.method,
    vatMode: intentVatMode(intent),
  });
  return deduction.amountUsd;
}

function ilsToUsd(surplusIls: number, intent: SameCurrencyIntent, rate: number): number {
  const deduction = calculatePaymentIntentDeduction({
    amountNative: surplusIls,
    currency: "ILS",
    exchangeRate: rate,
    method: intent.method,
    vatMode: intentVatMode(intent),
  });
  return deduction.amountUsd ?? 0;
}

/** מזהה תשלום יתר אחרי השוואה באותו מטבע. */
export function detectSameCurrencyOverpayment(params: {
  openDebtUsd: number;
  intents: SameCurrencyIntent[];
  exchangeRate?: number | null;
}): SameCurrencyOverpayment {
  const openDebtUsd = roundMoney2(Math.max(0, Number(params.openDebtUsd) || 0));
  const rate = Number(params.exchangeRate);
  const rateN = Number.isFinite(rate) && rate > 0 ? rate : null;
  const intents = params.intents.filter((intent) => Number(intent.amountNative) > EPS);

  let totalPayUsd = 0;
  for (const intent of intents) {
    const usd = intentUsd(intent, rateN);
    if (usd == null) {
      return {
        totalPayUsd: 0,
        openDebtUsd,
        closesDebtUsd: 0,
        overpaymentUsd: 0,
        hasOverpayment: false,
        comparedIn: "USD",
        paymentIls: 0,
        debtIls: 0,
        surplusIls: 0,
      };
    }
    totalPayUsd = roundMoney2(totalPayUsd + usd);
  }

  const allIls = intents.length > 0 && intents.every((intent) => intent.currency === "ILS");
  const paymentIls = allIls
    ? roundMoney2(intents.reduce((sum, intent) => sum + roundMoney2(intent.amountNative), 0))
    : 0;
  const debtIls = allIls && rateN ? ilsDebtForIntents(openDebtUsd, rateN, intents) : null;

  if (allIls && debtIls != null && rateN) {
    const surplusIls = roundMoney2(Math.max(0, paymentIls - debtIls));
    const hasOverpayment = paymentIls > debtIls + EPS;
    const surplusIntent = intents[intents.length - 1] ?? {
      method: "CASH",
      currency: "ILS" as const,
      amountNative: 0,
    };
    const overpaymentUsd = hasOverpayment ? ilsToUsd(surplusIls, surplusIntent, rateN) : 0;
    const closesDebtUsd = hasOverpayment
      ? openDebtUsd
      : roundMoney2(Math.min(openDebtUsd, totalPayUsd));
    return {
      totalPayUsd,
      openDebtUsd,
      closesDebtUsd,
      overpaymentUsd,
      hasOverpayment,
      comparedIn: "ILS",
      paymentIls,
      debtIls,
      surplusIls: hasOverpayment ? surplusIls : 0,
    };
  }

  const overpaymentUsd = roundMoney2(Math.max(0, totalPayUsd - openDebtUsd));
  const hasOverpayment = totalPayUsd > openDebtUsd + EPS;
  return {
    totalPayUsd,
    openDebtUsd,
    closesDebtUsd: roundMoney2(Math.min(openDebtUsd, totalPayUsd)),
    overpaymentUsd: hasOverpayment ? overpaymentUsd : 0,
    hasOverpayment,
    comparedIn: "USD",
    paymentIls,
    debtIls: debtIls ?? 0,
    surplusIls: 0,
  };
}
