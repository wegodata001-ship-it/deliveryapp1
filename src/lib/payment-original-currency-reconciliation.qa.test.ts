import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  firstPaymentMethodCurrencyError,
  firstUsdCreditOrCheckLineError,
  USD_CREDIT_OR_CHECK_ERROR,
} from "@/lib/payment-method-currency-rules";
import {
  applyIntentOrderChangesToIntakeOrders,
  planPaymentIntentAdjustments,
} from "@/lib/payment-method-payment-intent";
import {
  autoAdjustDraftsToIntents,
  seedAutoAdjustDraftsFromPaymentLines,
} from "@/lib/payment-method-auto-adjust-seed";
import { aggregateLivePaymentFormKpis } from "@/lib/payment-intake-live-kpi";
import { requireExplicitCountryScope } from "@/lib/country-data-scope";
import { projectCustomerNetBalanceUsd } from "@/lib/customer-account-balances-shared";
import type { PaymentIntakeOrderRow } from "@/lib/payment-intake";
import type { PaymentLine } from "@/lib/payment-updated";

const RATE = 3.6;

function line(partial: Partial<PaymentLine> & Pick<PaymentLine, "id" | "paymentMethod">): PaymentLine {
  return {
    vatMode: partial.paymentMethod === "BANK_TRANSFER" ? "INCLUDING_VAT" : "EXEMPT",
    usdAmount: "",
    ilsAmount: "",
    usdPaymentMethod: partial.usdPaymentMethod ?? partial.paymentMethod ?? "CASH",
    ilsPaymentMethod: partial.ilsPaymentMethod ?? partial.paymentMethod ?? "CASH",
    ...partial,
  };
}

const screenshotLines: PaymentLine[] = [
  line({ id: "1", paymentMethod: "CASH", usdAmount: 1000, ilsAmount: 1000 }),
  line({ id: "2", paymentMethod: "BANK_TRANSFER", usdAmount: 1000, ilsAmount: 1200, vatMode: "INCLUDING_VAT" }),
  line({ id: "3", paymentMethod: "CREDIT", ilsAmount: 1000 }),
  line({ id: "4", paymentMethod: "CHECK", ilsAmount: 1000 }),
];

function plannedOrder(params: {
  method: string;
  currency: "USD" | "ILS";
  planned: number;
  remainingUsd: number;
}): PaymentIntakeOrderRow {
  return {
    id: "o1",
    orderNumber: "TR-1",
    dateYmd: "2026-12-20",
    paymentCode: null,
    week: "AH-154",
    amountUsd: String(params.remainingUsd),
    commissionUsd: "0",
    totalIls: String(params.remainingUsd * RATE),
    totalAmountUsd: String(params.remainingUsd),
    dbPaidUsd: "0",
    dbRemainingUsd: String(params.remainingUsd),
    status: "unpaid",
    lastPaymentDateYmd: null,
    sourceCountry: "TURKEY",
    isComposite: false,
    actualMethods: [],
    hasMethodDeviation: false,
    rate: String(RATE),
    breakdown: [
      {
        method: params.method,
        label: params.method,
        currency: params.currency,
        planned: params.planned,
        plannedUsd: params.remainingUsd,
        paid: 0,
        paidUsd: 0,
        remaining: params.planned,
        remainingUsd: params.remainingUsd,
      },
    ],
  };
}

function cashOrder(remainingUsd: number): PaymentIntakeOrderRow {
  return plannedOrder({
    method: "CASH",
    currency: "USD",
    planned: remainingUsd,
    remainingUsd,
  });
}

function screenshotPlan() {
  const drafts = seedAutoAdjustDraftsFromPaymentLines(screenshotLines, RATE);
  return planPaymentIntentAdjustments({
    orders: [cashOrder(3115.83)],
    intents: autoAdjustDraftsToIntents(drafts),
    exchangeRate: RATE,
    customerOpenDebtUsd: 3115.83,
  });
}

describe("original currency validation in automatic reconciliation", () => {
  it("TEST 01 shekel credit is allowed", () => {
    assert.equal(firstUsdCreditOrCheckLineError([line({ id: "c", paymentMethod: "CREDIT", ilsAmount: 1000 })]), null);
    const plan = planPaymentIntentAdjustments({
      orders: [cashOrder(277.78)],
      intents: [{ method: "CREDIT", currency: "ILS", amountNative: 1000 }],
      exchangeRate: RATE,
      customerOpenDebtUsd: 277.78,
    });
    assert.equal(plan.ok, true);
    if (!plan.ok) return;
    const credit = plan.orderChanges[0]?.afterBreakdown.find((row) => row.paymentMethod === "CREDIT");
    assert.equal(credit?.currency, "ILS");
    assert.equal(credit?.amount, "1000.00");
    assert.equal(firstPaymentMethodCurrencyError(plan.orderChanges[0]!.afterBreakdown), null);
  });

  it("TEST 02 shekel check is allowed", () => {
    assert.equal(firstUsdCreditOrCheckLineError([line({ id: "k", paymentMethod: "CHECK", ilsAmount: 1000 })]), null);
    const plan = planPaymentIntentAdjustments({
      orders: [cashOrder(277.78)],
      intents: [{ method: "CHECK", currency: "ILS", amountNative: 1000 }],
      exchangeRate: RATE,
      customerOpenDebtUsd: 277.78,
    });
    assert.equal(plan.ok, true);
    if (!plan.ok) return;
    const check = plan.orderChanges[0]?.afterBreakdown.find((row) => row.paymentMethod === "CHECK");
    assert.equal(check?.currency, "ILS");
    assert.equal(check?.amount, "1000.00");
  });

  it("TEST 03 actual dollar credit is blocked", () => {
    assert.equal(
      firstUsdCreditOrCheckLineError([{ paymentMethod: "CREDIT", usdPaymentMethod: "CREDIT", usdAmount: 1000 }]),
      USD_CREDIT_OR_CHECK_ERROR,
    );
    const plan = planPaymentIntentAdjustments({
      orders: [cashOrder(1000)],
      intents: [{ method: "CREDIT", currency: "USD", amountNative: 1000 }],
      exchangeRate: RATE,
      customerOpenDebtUsd: 1000,
    });
    assert.equal(plan.ok, false);
    if (plan.ok) return;
    assert.equal(plan.error, USD_CREDIT_OR_CHECK_ERROR);
  });

  it("TEST 04 actual dollar check is blocked", () => {
    assert.equal(
      firstUsdCreditOrCheckLineError([{ paymentMethod: "CHECK", usdPaymentMethod: "CHECK", usdAmount: 1000 }]),
      USD_CREDIT_OR_CHECK_ERROR,
    );
    const plan = planPaymentIntentAdjustments({
      orders: [cashOrder(1000)],
      intents: [{ method: "CHECK", currency: "USD", amountNative: 1000 }],
      exchangeRate: RATE,
      customerOpenDebtUsd: 1000,
    });
    assert.equal(plan.ok, false);
    if (plan.ok) return;
    assert.equal(plan.error, USD_CREDIT_OR_CHECK_ERROR);
  });

  it("TEST 05 dollar cash combined with shekel credit is allowed", () => {
    const lines = [
      line({ id: "c", paymentMethod: "CASH", usdAmount: 1000 }),
      line({ id: "r", paymentMethod: "CREDIT", ilsAmount: 1000 }),
    ];
    assert.equal(firstUsdCreditOrCheckLineError(lines), null);
    const kpis = aggregateLivePaymentFormKpis(lines, RATE);
    assert.equal(kpis.credit.enteredUsd, 0);
    assert.equal(kpis.credit.enteredIls, 1000);
    assert.equal(kpis.credit.totalUsd, 277.78);
    const plan = planPaymentIntentAdjustments({
      orders: [cashOrder(1277.78)],
      intents: autoAdjustDraftsToIntents(seedAutoAdjustDraftsFromPaymentLines(lines, RATE)),
      exchangeRate: RATE,
      customerOpenDebtUsd: 1277.78,
    });
    assert.equal(plan.ok, true);
    if (!plan.ok) return;
    assert.equal(firstPaymentMethodCurrencyError(plan.orderChanges[0]!.afterBreakdown), null);
    assert.ok(plan.orderChanges[0]!.afterBreakdown.some((row) => row.paymentMethod === "CREDIT" && row.currency === "ILS"));
  });

  it("TEST 06 mixed allowed currencies across cash, bank, credit and checks pass", () => {
    assert.equal(firstUsdCreditOrCheckLineError(screenshotLines), null);
    const plan = screenshotPlan();
    assert.equal(plan.ok, true);
    if (!plan.ok) return;
    assert.equal(plan.totalPayUsd, 3115.83);
    for (const change of plan.orderChanges) {
      assert.equal(firstPaymentMethodCurrencyError(change.afterBreakdown), null);
    }
  });

  it("TEST 07 screenshot scenario keeps original methods and shekel credit/checks", () => {
    const kpis = aggregateLivePaymentFormKpis(screenshotLines, RATE);
    assert.equal(kpis.credit.enteredUsd, 0);
    assert.equal(kpis.checks.enteredUsd, 0);
    assert.equal(kpis.credit.enteredIls, 1000);
    assert.equal(kpis.checks.enteredIls, 1000);
    assert.equal(kpis.totalPaymentUsd, 3115.83);

    const drafts = seedAutoAdjustDraftsFromPaymentLines(screenshotLines, RATE);
    assert.equal(drafts.CREDIT.usd, "");
    assert.equal(drafts.CREDIT.ils, "1000");
    assert.equal(drafts.CHECK.usd, "");
    assert.equal(drafts.CHECK.ils, "1000");

    const plan = screenshotPlan();
    assert.equal(plan.ok, true);
    if (!plan.ok) return;
    assert.deepEqual(
      plan.intents.map((row) => [row.method, row.currency, row.amountNative]),
      [
        ["CASH", "USD", 1000],
        ["CASH", "ILS", 1000],
        ["BANK_TRANSFER", "USD", 1000],
        ["BANK_TRANSFER", "ILS", 1200],
        ["CREDIT", "ILS", 1000],
        ["CHECK", "ILS", 1000],
      ],
    );
    assert.ok(plan.moves.some((row) => row.toMethod === "BANK_TRANSFER"));
    assert.ok(plan.moves.some((row) => row.toMethod === "CREDIT" && row.amountUsd === 277.78));
    assert.ok(plan.moves.some((row) => row.toMethod === "CHECK" && row.amountUsd === 277.78));
    const after = plan.orderChanges[0]!.afterBreakdown;
    assert.equal(after.find((row) => row.paymentMethod === "CREDIT")?.currency, "ILS");
    assert.equal(after.find((row) => row.paymentMethod === "CREDIT")?.amount, "1000.00");
    assert.equal(after.find((row) => row.paymentMethod === "CHECK")?.currency, "ILS");
    assert.equal(after.find((row) => row.paymentMethod === "CHECK")?.amount, "1000.00");
    assert.equal(firstPaymentMethodCurrencyError(after), null);
    assert.equal(projectCustomerNetBalanceUsd({ openDebtUsd: 3115.83, availableCreditUsd: 0, applyUsd: 3115.83 }), 0);
  });

  it("TEST 08 confirming reconciliation once produces a writable plan", () => {
    const plan = screenshotPlan();
    assert.equal(plan.ok, true);
    if (!plan.ok) return;
    assert.equal(plan.orderChanges.length, 1);
    assert.equal(plan.hasOverpayment, false);
    assert.equal(firstPaymentMethodCurrencyError(plan.orderChanges[0]!.afterBreakdown), null);
  });

  it("TEST 09 confirming again does not create a second adjustment", () => {
    const first = screenshotPlan();
    assert.equal(first.ok, true);
    if (!first.ok) return;
    const updated = applyIntentOrderChangesToIntakeOrders([cashOrder(3115.83)], first.orderChanges, RATE);
    const second = planPaymentIntentAdjustments({
      orders: updated,
      intents: first.intents,
      exchangeRate: RATE,
      customerOpenDebtUsd: 3115.83,
    });
    assert.equal(second.ok, false);
    if (second.ok) return;
    assert.match(second.error, /אין צורך בהתאמה/);
  });

  it("TEST 10 payment after successful reconciliation keeps original captured methods", () => {
    const plan = screenshotPlan();
    assert.equal(plan.ok, true);
    if (!plan.ok) return;
    assert.equal(plan.methodAllocation.find((row) => row.method === "CREDIT")?.currency, "ILS");
    assert.equal(plan.methodAllocation.find((row) => row.method === "CREDIT")?.amountNative, 1000);
    assert.equal(plan.methodAllocation.find((row) => row.method === "CHECK")?.currency, "ILS");
    assert.equal(plan.methodAllocation.find((row) => row.method === "CHECK")?.amountNative, 1000);
    assert.equal(plan.methodAllocation.find((row) => row.method === "CASH" && row.currency === "USD")?.amountNative, 1000);
    assert.equal(
      plan.methodAllocation.find((row) => row.method === "BANK_TRANSFER" && row.currency === "ILS")?.amountNative,
      1200,
    );
  });

  it("shekel credit order paid with bank transfer and shekel credit keeps both methods", () => {
    const plan = planPaymentIntentAdjustments({
      orders: [
        plannedOrder({
          method: "CREDIT",
          currency: "ILS",
          planned: 3600,
          remainingUsd: 1000,
        }),
      ],
      intents: [
        { method: "BANK_TRANSFER", currency: "ILS", amountNative: 1800 },
        { method: "CREDIT", currency: "ILS", amountNative: 1800 },
      ],
      exchangeRate: RATE,
      customerOpenDebtUsd: 1000,
    });
    assert.equal(plan.ok, true);
    if (!plan.ok) return;
    assert.ok(plan.moves.some((row) => row.fromMethod === "CREDIT" && row.toMethod === "BANK_TRANSFER"));
    const after = plan.orderChanges[0]!.afterBreakdown;
    assert.equal(after.find((row) => row.paymentMethod === "CREDIT")?.currency, "ILS");
    assert.equal(after.find((row) => row.paymentMethod === "BANK_TRANSFER")?.currency, "ILS");
    assert.equal(firstPaymentMethodCurrencyError(after), null);
    assert.match(plan.orderChanges[0]!.toLabel, /העברה בנקאית/);
    assert.match(plan.orderChanges[0]!.toLabel, /אשראי/);
  });

  it("shekel cash order can move to shekel credit without treating credit as dollars", () => {
    const plan = planPaymentIntentAdjustments({
      orders: [
        plannedOrder({
          method: "CASH",
          currency: "ILS",
          planned: 3600,
          remainingUsd: 1000,
        }),
      ],
      intents: [{ method: "CREDIT", currency: "ILS", amountNative: 3600 }],
      exchangeRate: RATE,
      customerOpenDebtUsd: 1000,
    });
    assert.equal(plan.ok, true);
    if (!plan.ok) return;
    const credit = plan.orderChanges[0]!.afterBreakdown.find((row) => row.paymentMethod === "CREDIT");
    assert.equal(credit?.currency, "ILS");
    assert.equal(credit?.amount, "3600.00");
    assert.equal(firstPaymentMethodCurrencyError(plan.orderChanges[0]!.afterBreakdown), null);
  });

  it("TEST 11 country isolation stays explicit for reconciliation scope", () => {
    const tr = requireExplicitCountryScope("TR");
    const cn = requireExplicitCountryScope("CN");
    const ae = requireExplicitCountryScope("AE");
    assert.equal(tr.workCountry, "TR");
    assert.equal(cn.workCountry, "CN");
    assert.equal(ae.workCountry, "AE");
    assert.notEqual(tr.workCountry, cn.workCountry);
    assert.throws(() => requireExplicitCountryScope(null));
  });
});
