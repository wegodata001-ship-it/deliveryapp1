import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  autoAdjustDraftsMatchPaymentLines,
  autoAdjustDraftsToIntents,
  buildAutoAdjustMethodTable,
  seedAutoAdjustDraftsFromPaymentLines,
  summarizeAutoAdjustCapture,
} from "@/lib/payment-method-auto-adjust-seed";
import { calculatePaymentIntentDeduction } from "@/lib/payment-intent-vat";
import { planPaymentIntentAdjustments } from "@/lib/payment-method-payment-intent";
import { calculateLineTotalPaymentUsd, calculateTotals, type PaymentLine } from "@/lib/payment-updated";
import { projectCustomerNetBalanceUsd } from "@/lib/customer-account-balances-shared";
import { requireExplicitCountryScope } from "@/lib/country-data-scope";
import type { PaymentIntakeOrderRow } from "@/lib/payment-intake";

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
  line({ id: "2", paymentMethod: "BANK_TRANSFER", usdAmount: 1000, ilsAmount: 1000, vatMode: "INCLUDING_VAT" }),
  line({ id: "3", paymentMethod: "CHECK", ilsAmount: 1000 }),
  line({ id: "4", paymentMethod: "CREDIT", ilsAmount: 1000 }),
];

function order(id: string, remainingUsd: number, method = "CASH"): PaymentIntakeOrderRow {
  return {
    id,
    orderNumber: id,
    dateYmd: "2026-12-20",
    paymentCode: null,
    week: "AH-154",
    amountUsd: String(remainingUsd),
    commissionUsd: "0",
    totalIls: String(remainingUsd * 3.6),
    totalAmountUsd: String(remainingUsd),
    dbPaidUsd: "0",
    dbRemainingUsd: String(remainingUsd),
    status: "unpaid",
    lastPaymentDateYmd: null,
    sourceCountry: "TURKEY",
    isComposite: false,
    actualMethods: [],
    hasMethodDeviation: false,
    rate: "3.6",
    breakdown: [
      {
        method,
        label: method,
        currency: "USD",
        planned: remainingUsd,
        plannedUsd: remainingUsd,
        paid: 0,
        paidUsd: 0,
        remaining: remainingUsd,
        remainingUsd,
      },
    ],
  };
}

describe("automatic payment reconciliation", () => {
  it("TEST 01 cash USD only stays on the cash dollar field", () => {
    const drafts = seedAutoAdjustDraftsFromPaymentLines([line({ id: "c", paymentMethod: "CASH", usdAmount: 1000 })], RATE);
    assert.equal(drafts.CASH.usd, "1000");
    assert.equal(drafts.CASH.ils, "");
    assert.equal(calculatePaymentIntentDeduction({ amountNative: 1000, currency: "USD", method: "CASH" }).amountUsd, 1000);
  });

  it("TEST 02 cash ILS only converts with the intake rate and no VAT strip", () => {
    const drafts = seedAutoAdjustDraftsFromPaymentLines([line({ id: "c", paymentMethod: "CASH", ilsAmount: 1000 })], RATE);
    assert.equal(drafts.CASH.ils, "1000");
    assert.equal(
      calculatePaymentIntentDeduction({ amountNative: 1000, currency: "ILS", exchangeRate: RATE, method: "CASH" }).amountUsd,
      277.78,
    );
  });

  it("TEST 03 combined cash keeps both original currencies", () => {
    const drafts = seedAutoAdjustDraftsFromPaymentLines(
      [line({ id: "c", paymentMethod: "CASH", usdAmount: 1000, ilsAmount: 1000 })],
      RATE,
    );
    assert.equal(drafts.CASH.usd, "1000");
    assert.equal(drafts.CASH.ils, "1000");
    const table = buildAutoAdjustMethodTable(drafts, [line({ id: "c", paymentMethod: "CASH", usdAmount: 1000, ilsAmount: 1000 })], RATE);
    assert.equal(table[0]?.netUsd, 1277.78);
  });

  it("TEST 04 bank transfer keeps USD and ILS and applies VAT only to ILS", () => {
    const drafts = seedAutoAdjustDraftsFromPaymentLines(
      [line({ id: "b", paymentMethod: "BANK_TRANSFER", usdAmount: 1000, ilsAmount: 1000, vatMode: "INCLUDING_VAT" })],
      RATE,
    );
    assert.equal(drafts.BANK_TRANSFER.usd, "1000");
    assert.equal(drafts.BANK_TRANSFER.ils, "1000");
    const usd = calculatePaymentIntentDeduction({ amountNative: 1000, currency: "USD", method: "BANK_TRANSFER" });
    const ils = calculatePaymentIntentDeduction({
      amountNative: 1000,
      currency: "ILS",
      exchangeRate: RATE,
      method: "BANK_TRANSFER",
    });
    assert.equal(usd.amountUsd, 1000);
    assert.equal(usd.vatIls, 0);
    assert.equal(ils.netNative, 847.46);
    assert.equal(ils.amountUsd, 235.41);
    const table = buildAutoAdjustMethodTable(
      drafts,
      [line({ id: "b", paymentMethod: "BANK_TRANSFER", usdAmount: 1000, ilsAmount: 1000, vatMode: "INCLUDING_VAT" })],
      RATE,
    );
    assert.equal(table[0]?.netUsd, 1235.41);
  });

  it("TEST 05 cash, bank, credit and checks load together", () => {
    const drafts = seedAutoAdjustDraftsFromPaymentLines(screenshotLines, RATE);
    const intents = autoAdjustDraftsToIntents(drafts);
    assert.equal(intents.length, 6);
    assert.ok(intents.some((row) => row.method === "CASH" && row.currency === "USD" && row.amountNative === 1000));
    assert.ok(intents.some((row) => row.method === "BANK_TRANSFER" && row.currency === "USD" && row.amountNative === 1000));
    assert.ok(intents.some((row) => row.method === "CHECK" && row.currency === "ILS" && row.amountNative === 1000));
    assert.ok(intents.some((row) => row.method === "CREDIT" && row.currency === "ILS" && row.amountNative === 1000));
  });

  it("TEST 06 two cash records stay expandable and sum without dropping USD", () => {
    const lines = [
      line({ id: "c1", paymentMethod: "CASH", usdAmount: 400 }),
      line({ id: "c2", paymentMethod: "CASH", usdAmount: 600, ilsAmount: 360 }),
    ];
    const drafts = seedAutoAdjustDraftsFromPaymentLines(lines, RATE);
    assert.equal(drafts.CASH.usd, "1000");
    assert.equal(drafts.CASH.ils, "360");
    const table = buildAutoAdjustMethodTable(drafts, lines, RATE);
    assert.equal(table[0]?.details.length, 2);
  });

  it("TEST 07 check details keep number and due date", () => {
    const lines = [
      line({
        id: "k",
        paymentMethod: "CHECK",
        ilsAmount: 1000,
        ilsChecks: [
          { id: "a", checkNumber: "111", dueDateYmd: "2026-12-20", amount: 400 },
          { id: "b", checkNumber: "222", dueDateYmd: "2026-12-27", amount: 600 },
        ],
      }),
    ];
    const drafts = seedAutoAdjustDraftsFromPaymentLines(lines, RATE);
    const table = buildAutoAdjustMethodTable(drafts, lines, RATE);
    assert.equal(table[0]?.details[0]?.checks.length, 2);
    assert.equal(table[0]?.details[0]?.checks[1]?.dueDateYmd, "2026-12-27");
  });

  it("TEST 08 VAT stays method-specific: cash exempt, bank ILS included", () => {
    const cash = calculatePaymentIntentDeduction({
      amountNative: 1180,
      currency: "ILS",
      exchangeRate: RATE,
      method: "CASH",
    });
    const bank = calculatePaymentIntentDeduction({
      amountNative: 1180,
      currency: "ILS",
      exchangeRate: RATE,
      method: "BANK_TRANSFER",
    });
    assert.equal(cash.vatIls, 0);
    assert.equal(cash.amountUsd, 327.78);
    assert.equal(bank.vatIls, 180);
    assert.equal(bank.netNative, 1000);
    assert.equal(bank.amountUsd, 277.78);
  });

  it("TEST 09 partial payment leaves remaining debt", () => {
    const plan = planPaymentIntentAdjustments({
      orders: [order("o1", 1000, "BANK_TRANSFER")],
      intents: [{ method: "CASH", currency: "USD", amountNative: 400 }],
      exchangeRate: RATE,
      customerOpenDebtUsd: 1000,
    });
    assert.equal(plan.ok, true);
    if (!plan.ok) return;
    assert.equal(plan.hasOverpayment, false);
    assert.equal(projectCustomerNetBalanceUsd({ openDebtUsd: 1000, availableCreditUsd: 0, applyUsd: 400 }), -600);
  });

  it("TEST 10 exact payment balances the customer", () => {
    assert.equal(projectCustomerNetBalanceUsd({ openDebtUsd: 1000, availableCreditUsd: 0, applyUsd: 1000 }), 0);
  });

  it("TEST 11 overpayment becomes customer credit", () => {
    assert.equal(projectCustomerNetBalanceUsd({ openDebtUsd: 1000, availableCreditUsd: 0, applyUsd: 1200 }), 200);
  });

  it("TEST 12 opening and closing without save leaves captured lines unchanged", () => {
    const before = JSON.stringify(screenshotLines);
    const drafts = seedAutoAdjustDraftsFromPaymentLines(screenshotLines, RATE);
    assert.equal(autoAdjustDraftsMatchPaymentLines(drafts, screenshotLines, RATE), true);
    assert.equal(JSON.stringify(screenshotLines), before);
  });

  it("TEST 13 changing an amount after load is detected before save", () => {
    const drafts = seedAutoAdjustDraftsFromPaymentLines(screenshotLines, RATE);
    drafts.CASH.usd = "900";
    assert.equal(autoAdjustDraftsMatchPaymentLines(drafts, screenshotLines, RATE), false);
  });

  it("TEST 14 intake total and auto-adjust total use the same SSOT", () => {
    const intake = calculateTotals(screenshotLines, RATE).totalUsd;
    const drafts = seedAutoAdjustDraftsFromPaymentLines(screenshotLines, RATE);
    const table = buildAutoAdjustMethodTable(drafts, screenshotLines, RATE);
    const auto = table.reduce((sum, row) => sum + (row.netUsd ?? 0), 0);
    assert.equal(intake, 3068.75);
    assert.equal(Math.round(auto * 100) / 100, 3068.75);
    for (const row of screenshotLines) {
      assert.equal(
        calculateLineTotalPaymentUsd(row, RATE),
        calculateTotals([row], RATE).totalUsd,
      );
    }
  });

  it("TEST 15 seeding twice does not duplicate amounts or convert twice", () => {
    const first = seedAutoAdjustDraftsFromPaymentLines(screenshotLines, RATE);
    const second = seedAutoAdjustDraftsFromPaymentLines(screenshotLines, RATE);
    assert.deepEqual(first, second);
    assert.equal(first.CASH.usd, "1000");
    assert.equal(first.BANK_TRANSFER.usd, "1000");
    const summary = summarizeAutoAdjustCapture(screenshotLines, RATE);
    assert.equal(summary.receivedUsd, 2000);
    assert.equal(summary.receivedIls, 4000);
    assert.equal(summary.debtCloseUsd, 3068.75);
    assert.equal(summary.estimatedIlsEquivalent, 11047.5);
  });

  it("TEST 16 auto-adjust financial scope stays on the active country", () => {
    const tr = requireExplicitCountryScope("TR");
    const cn = requireExplicitCountryScope("CN");
    assert.equal(tr.workCountry, "TR");
    assert.notEqual(tr.workCountry, cn.workCountry);
    assert.throws(() => requireExplicitCountryScope(null));
  });

  it("TEST 17 IL and PS cash drawers stay separate labels from converted ILS value", () => {
    const summary = summarizeAutoAdjustCapture(screenshotLines, RATE);
    assert.equal(summary.receivedIls, 4000);
    assert.notEqual(summary.receivedIls, summary.estimatedIlsEquivalent);
    assert.equal(summary.estimatedIlsEquivalent, 11047.5);
  });

  it("TEST 18 screenshot scenario loads every captured component", () => {
    const drafts = seedAutoAdjustDraftsFromPaymentLines(screenshotLines, RATE);
    assert.deepEqual(drafts, {
      CASH: { usd: "1000", ils: "1000", vatMode: "EXEMPT" },
      BANK_TRANSFER: { usd: "1000", ils: "1000", vatMode: "INCLUDING_VAT" },
      CREDIT: { usd: "", ils: "1000", vatMode: "EXEMPT" },
      CHECK: { usd: "", ils: "1000", vatMode: "EXEMPT" },
      OTHER: { usd: "", ils: "", vatMode: "EXEMPT" },
    });
    const table = buildAutoAdjustMethodTable(drafts, screenshotLines, RATE);
    const byMethod = Object.fromEntries(table.map((row) => [row.method, row.netUsd]));
    assert.equal(byMethod.CASH, 1277.78);
    assert.equal(byMethod.BANK_TRANSFER, 1235.41);
    assert.equal(byMethod.CHECK, 277.78);
    assert.equal(byMethod.CREDIT, 277.78);
    assert.equal(
      Math.round(table.reduce((sum, row) => sum + (row.netUsd ?? 0), 0) * 100) / 100,
      3068.75,
    );
  });
});
