/**
 * USD bank transfer overpayment uses the same net-USD vs collectible-debt
 * gate as the already-working ILS methods.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classifyMethodIntakeGate } from "@/lib/cash-control-intake-breakdown";
import { PAYMENT_BUCKET_LABELS } from "@/lib/payment-breakdown-shared";
import {
  overpaymentDebtCloseAutoAdjustIntents,
  resolveIntakeOrdersAfterAutoAdjustIntents,
} from "@/lib/payment-intake-auto-adjust-save";
import { aggregateLivePaymentFormKpis } from "@/lib/payment-intake-live-kpi";
import { detectSameCurrencyOverpayment } from "@/lib/payment-intake-same-currency";
import { applyDualCurrencyMatching, methodBalanceFromBreakdownRow } from "@/lib/payment-method-matching-engine";
import { intentsFromDraftPaymentLines, planPaymentIntentAdjustments } from "@/lib/payment-method-payment-intent";
import {
  computePaymentOverpayment,
  paymentIntakeRequiresOverpaymentApproval,
} from "@/lib/payment-overpayment";
import { calculateTotals, DEFAULT_VAT_RATE, type PaymentLine } from "@/lib/payment-updated";
import { convertDebtUsdToIlsIncludingVat } from "@/lib/usd-balance-ils-vat";
import type { PaymentIntakeOrderRow } from "@/lib/payment-intake";

const RATE = 3.5;
const DEBT = 1515;

function line(partial: Partial<PaymentLine> & Pick<PaymentLine, "id">): PaymentLine {
  return {
    vatMode: "INCLUDING_VAT",
    usdAmount: "",
    ilsAmount: "",
    paymentMethod: "BANK_TRANSFER",
    usdPaymentMethod: "BANK_TRANSFER",
    ilsPaymentMethod: "BANK_TRANSFER",
    ...partial,
  };
}

function cashPlannedOrder(remainingUsd: number, paidUsd = 0): PaymentIntakeOrderRow {
  const planned = remainingUsd + paidUsd;
  return {
    id: "o-155",
    orderNumber: "TR-155-0022",
    paymentCode: null,
    dateYmd: "2026-12-30",
    week: "AH-155",
    rate: "3.5000",
    amountUsd: "1500.00",
    commissionUsd: "15.00",
    totalIls: "0",
    totalAmountUsd: String(planned),
    dbPaidUsd: String(paidUsd),
    dbRemainingUsd: String(remainingUsd),
    status: paidUsd > 0 ? "partial" : "unpaid",
    lastPaymentDateYmd: null,
    sourceCountry: "TURKEY",
    isComposite: false,
    orderStatus: "OPEN",
    breakdown: [
      {
        method: "CASH",
        label: "מזומן",
        currency: "USD",
        planned,
        plannedUsd: planned,
        paid: paidUsd,
        paidUsd,
        remaining: remainingUsd,
        remainingUsd,
      },
    ],
    actualMethods: [],
    hasMethodDeviation: false,
  };
}

function enteredFromLines(lines: PaymentLine[]) {
  const kpis = aggregateLivePaymentFormKpis(lines, RATE);
  return [
    { bucket: "CASH" as const, label: PAYMENT_BUCKET_LABELS.CASH, enteredUsd: kpis.cash.totalUsd },
    { bucket: "BANK_TRANSFER" as const, label: PAYMENT_BUCKET_LABELS.BANK_TRANSFER, enteredUsd: kpis.bankTransfer.totalUsd },
    { bucket: "CREDIT" as const, label: PAYMENT_BUCKET_LABELS.CREDIT, enteredUsd: kpis.credit.totalUsd },
    { bucket: "CHECK" as const, label: PAYMENT_BUCKET_LABELS.CHECK, enteredUsd: kpis.checks.totalUsd },
    { bucket: "OTHER" as const, label: PAYMENT_BUCKET_LABELS.OTHER, enteredUsd: kpis.other.totalUsd },
  ];
}

describe("USD bank transfer overpayment", () => {
  it("TEST 01: $1,400 against $1,515 leaves $115 and does not require overpayment approval", () => {
    const lines = [line({ id: "t1", usdAmount: 1400 })];
    const totals = calculateTotals(lines, RATE, DEFAULT_VAT_RATE);
    assert.equal(totals.totalUsd, 1400);
    const over = computePaymentOverpayment(DEBT, totals.totalUsd);
    assert.equal(over.hasOverpayment, false);
    assert.equal(over.closesDebtUsd, 1400);
    assert.equal(round2(DEBT - totals.totalUsd), 115);
    assert.equal(
      paymentIntakeRequiresOverpaymentApproval({ openDebtUsd: DEBT, incomingPaymentUsd: totals.totalUsd }),
      false,
    );
  });

  it("TEST 02: $1,515 against $1,515 is balanced", () => {
    const lines = [line({ id: "t2", usdAmount: 1515 })];
    const totals = calculateTotals(lines, RATE, DEFAULT_VAT_RATE);
    const over = computePaymentOverpayment(DEBT, totals.totalUsd);
    assert.equal(totals.totalUsd, 1515);
    assert.equal(over.hasOverpayment, false);
    assert.equal(over.overpaymentUsd, 0);
    assert.equal(
      paymentIntakeRequiresOverpaymentApproval({ openDebtUsd: DEBT, incomingPaymentUsd: totals.totalUsd }),
      false,
    );
  });

  it("TEST 03: $1,600 USD bank transfer detects $85 overpayment in USD", () => {
    const lines = [line({ id: "t3", usdAmount: 1600 })];
    const totals = calculateTotals(lines, RATE, DEFAULT_VAT_RATE);
    const same = detectSameCurrencyOverpayment({
      openDebtUsd: DEBT,
      intents: intentsFromDraftPaymentLines(lines),
      exchangeRate: RATE,
    });
    assert.equal(totals.totalUsd, 1600);
    assert.equal(same.comparedIn, "USD");
    assert.equal(same.hasOverpayment, true);
    assert.equal(same.overpaymentUsd, 85);
    assert.equal(same.closesDebtUsd, 1515);
    assert.equal(
      paymentIntakeRequiresOverpaymentApproval({ openDebtUsd: DEBT, incomingPaymentUsd: totals.totalUsd }),
      true,
    );
  });

  it("TEST 04: save and save-and-new share the same USD overpayment approval gate", () => {
    assert.equal(
      paymentIntakeRequiresOverpaymentApproval({ openDebtUsd: DEBT, incomingPaymentUsd: 1600 }),
      true,
    );
    assert.equal(
      paymentIntakeRequiresOverpaymentApproval({
        openDebtUsd: DEBT,
        incomingPaymentUsd: 1600,
        surplusDisposition: "credit",
      }),
      false,
    );
  });

  it("TEST 05: USD bank transfer plus ILS bank transfer detects the combined surplus", () => {
    const lines = [line({ id: "t5", usdAmount: 1000, ilsAmount: 2500, vatMode: "INCLUDING_VAT" })];
    const totals = calculateTotals(lines, RATE, DEFAULT_VAT_RATE);
    const same = detectSameCurrencyOverpayment({
      openDebtUsd: DEBT,
      intents: intentsFromDraftPaymentLines(lines),
      exchangeRate: RATE,
    });
    assert.equal(same.comparedIn, "USD");
    assert.equal(same.hasOverpayment, true);
    assert.equal(totals.totalUsd, same.totalPayUsd);
    assert.ok(totals.totalUsd > DEBT);
    assert.equal(same.overpaymentUsd, round2(totals.totalUsd - DEBT));
  });

  it("TEST 06: remaining debt after a prior payment still detects USD bank-transfer overpayment", () => {
    const remaining = 244.45;
    const pay = 274.85;
    const lines = [line({ id: "t6", usdAmount: pay })];
    const totals = calculateTotals(lines, RATE, DEFAULT_VAT_RATE);
    const over = computePaymentOverpayment(remaining, totals.totalUsd);
    assert.equal(over.hasOverpayment, true);
    assert.equal(over.overpaymentUsd, 30.4);
    const order = cashPlannedOrder(remaining, 1270.55);
    const plan = planPaymentIntentAdjustments({
      orders: [order],
      intents: intentsFromDraftPaymentLines(lines),
      exchangeRate: RATE,
      customerOpenDebtUsd: remaining,
    });
    assert.equal(plan.ok, true);
    if (!plan.ok) return;
    assert.equal(plan.hasOverpayment, true);
    assert.equal(plan.overpaymentUsd, 30.4);
  });

  it("TEST 08 dry-run: CASH-planned order auto-adjusts to USD bank transfer and leaves one $85 surplus", () => {
    const order = cashPlannedOrder(DEBT);
    const lines = [line({ id: "t8", usdAmount: 1600 })];
    const totals = calculateTotals(lines, RATE, DEFAULT_VAT_RATE);
    const entered = enteredFromLines(lines);
    const gate = classifyMethodIntakeGate({
      orders: [order],
      includedOrderIds: null,
      enteredByBucket: entered,
      totalPaymentUsd: totals.totalUsd,
    });
    assert.equal(gate.kind, "METHOD_DEVIATION");
    const intents = overpaymentDebtCloseAutoAdjustIntents({
      orders: [order],
      includedOrderIds: null,
      enteredByBucket: entered,
      totalPaymentUsd: totals.totalUsd,
      paymentLines: lines,
      exchangeRate: RATE,
      customerOpenDebtUsd: DEBT,
    });
    assert.ok(intents && intents[0]?.currency === "USD" && intents[0]?.method === "BANK_TRANSFER");
    const after = resolveIntakeOrdersAfterAutoAdjustIntents({
      orders: [order],
      intents,
      exchangeRate: RATE,
      customerOpenDebtUsd: DEBT,
    });
    const nextGate = classifyMethodIntakeGate({
      orders: after,
      includedOrderIds: null,
      enteredByBucket: entered,
      totalPaymentUsd: totals.totalUsd,
    });
    assert.equal(nextGate.kind, "SURPLUS_AFTER_CLOSURE");
    const balances = after.flatMap((row) =>
      row.breakdown.map((item, idx) =>
        methodBalanceFromBreakdownRow({
          breakdownId: `${row.id}-${idx}`,
          orderId: row.id,
          paymentMethod: item.method,
          amount: Number(item.planned) || 0,
          currency: item.currency ?? "USD",
          paidAmount: Number(item.paid) || 0,
          remainingAmount: Number(item.remaining) || 0,
        }),
      ),
    );
    const matching = applyDualCurrencyMatching({
      balances,
      enteredByBucket: [
        { bucket: "BANK_TRANSFER", label: PAYMENT_BUCKET_LABELS.BANK_TRANSFER, currency: "USD", entered: 1600 },
      ],
      orderIdsOldestFirst: [order.id],
      rateByOrderId: new Map([[order.id, RATE]]),
    });
    assert.equal(matching.amountUsdByOrderId.get(order.id), 1515);
    assert.equal(matching.surplusUsd, 85);
    assert.equal(after[0]?.breakdown[0]?.method, "BANK_TRANSFER");
    assert.equal(after[0]?.breakdown[0]?.currency, "USD");
    assert.equal(after[0]?.breakdown[0]?.plannedUsd, 1515);
  });

  it("TEST 09: ILS bank transfer, credit, and check still compare in ILS", () => {
    const bankIls = convertDebtUsdToIlsIncludingVat(DEBT + 85, RATE);
    for (const method of ["BANK_TRANSFER", "CREDIT", "CHECK"] as const) {
      const over = detectSameCurrencyOverpayment({
        openDebtUsd: DEBT,
        exchangeRate: RATE,
        intents: [{ method, currency: "ILS", amountNative: bankIls, vatMode: "INCLUDING_VAT" }],
      });
      assert.equal(over.comparedIn, "ILS");
      assert.equal(over.hasOverpayment, true);
    }
  });
});

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
