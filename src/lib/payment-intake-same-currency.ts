/**
 * השוואת תשלום מול חוב באותו מטבע לפני המרה.
 * ILS מול ILS, USD מול USD. המרה לדולר רק אחרי זיהוי העודף, לפי כללי הקליטה הקיימים.
 */
import { paymentMethodBucketKey } from "@/lib/payment-breakdown-shared";
import { roundMoney2 } from "@/lib/payment-intake";
import { paymentMethodUsesCommissionCloaking } from "@/lib/payment-updated";
import {
  convertDebtUsdToIlsIncludingVat,
  convertUsdToIlsNet,
} from "@/lib/usd-balance-ils-vat";
import { calculatePaymentIntentDeduction } from "@/lib/payment-intent-vat";
import type { PaymentBalanceCurrency } from "@/lib/payment-method-captured-balances";

const EPS = 0.02;

export type SameCurrencyIntent = {
  method: string;
  currency: PaymentBalanceCurrency;
  amountNative: number;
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

function ilsDebtForMethods(openDebtUsd: number, rate: number, methods: string[]): number | null {
  if (!(rate > 0) || methods.length === 0) return null;
  const cloaked = methods.map((method) =>
    paymentMethodUsesCommissionCloaking(paymentMethodBucketKey(method)),
  );
  if (cloaked.every(Boolean)) return convertDebtUsdToIlsIncludingVat(openDebtUsd, rate);
  if (cloaked.every((value) => !value)) return convertUsdToIlsNet(openDebtUsd, rate);
  return null;
}

function intentUsd(intent: SameCurrencyIntent, rate: number | null): number | null {
  const deduction = calculatePaymentIntentDeduction({
    amountNative: intent.amountNative,
    currency: intent.currency,
    exchangeRate: rate,
    method: intent.method,
  });
  return deduction.amountUsd;
}

function ilsToUsd(surplusIls: number, method: string, rate: number): number {
  const deduction = calculatePaymentIntentDeduction({
    amountNative: surplusIls,
    currency: "ILS",
    exchangeRate: rate,
    method,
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
  const debtIls =
    allIls && rateN
      ? ilsDebtForMethods(
          openDebtUsd,
          rateN,
          intents.map((intent) => intent.method),
        )
      : null;

  if (allIls && debtIls != null && rateN) {
    const surplusIls = roundMoney2(Math.max(0, paymentIls - debtIls));
    const hasOverpayment = paymentIls > debtIls + EPS;
    const surplusMethod = intents[intents.length - 1]?.method ?? "CASH";
    const overpaymentUsd = hasOverpayment ? ilsToUsd(surplusIls, surplusMethod, rateN) : 0;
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
