/**
 * Credit and check intake use the same VAT default, net conversion,
 * overpayment detection, and method-exception rules as bank transfer.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { evaluatePaymentBusinessRules } from "@/lib/payment-business-validation";
import { PAYMENT_BUCKET_LABELS } from "@/lib/payment-breakdown-shared";
import {
  formatCustomerNetBalanceUsd,
  projectCustomerNetBalanceUsd,
} from "@/lib/customer-account-balances-shared";
import { parsePaymentLinesFromNotes } from "@/lib/ledger-payment-detail";
import { aggregateLivePaymentFormKpis } from "@/lib/payment-intake-live-kpi";
import { detectSameCurrencyOverpayment } from "@/lib/payment-intake-same-currency";
import { calculatePaymentIntentDeduction, effectivePaymentIntentVatMode } from "@/lib/payment-intent-vat";
import {
  emptyAutoAdjustDrafts,
  seedAutoAdjustDraftsFromPaymentLines,
} from "@/lib/payment-method-auto-adjust-seed";
import { intentsFromDraftPaymentLines, planPaymentIntentAdjustments } from "@/lib/payment-method-payment-intent";
import {
  computePaymentOverpayment,
  paymentIntakeRequiresOverpaymentApproval,
} from "@/lib/payment-overpayment";
import type { PaymentIntakeOrderRow } from "@/lib/payment-intake";
import {
  calculatePaymentLine,
  calculateTotals,
  createDefaultPaymentLine,
  effectiveVatModeForLine,
  paymentMethodAllowsVatMode,
  vatModeForPaymentMethodChange,
  type PaymentLine,
  type PaymentLineMethod,
} from "@/lib/payment-updated";

const RATE = 3.5;
const GROSS_ILS = 5600;
const DEBT = 1515;
const NET_USD = 1355.93;
const REMAINING = 159.07;
const VAT_METHODS = ["BANK_TRANSFER", "CREDIT", "CHECK"] as const;

function line(partial: Partial<PaymentLine> & Pick<PaymentLine, "id" | "paymentMethod">): PaymentLine {
  const method = partial.paymentMethod ?? "CASH";
  return {
    ...createDefaultPaymentLine(partial.id),
    usdPaymentMethod: method,
    ilsPaymentMethod: method,
    ...partial,
    paymentMethod: method,
  };
}

function ilsVatLine(method: PaymentLineMethod, vatMode: PaymentLine["vatMode"] = vatModeForPaymentMethodChange(method)): PaymentLine {
  return line({
    id: method,
    paymentMethod: method,
    ilsAmount: GROSS_ILS,
    vatMode,
  });
}

function plannedOrder(method: string, remainingUsd: number): PaymentIntakeOrderRow {
  return {
    id: "o1",
    orderNumber: "TR-155-0022",
    paymentCode: null,
    dateYmd: "2026-08-01",
    week: "AH-155",
    rate: "3.5000",
    amountUsd: "1500.00",
    commissionUsd: "15.00",
    totalIls: "0",
    totalAmountUsd: String(remainingUsd),
    dbPaidUsd: "0",
    dbRemainingUsd: String(remainingUsd),
    status: "unpaid",
    lastPaymentDateYmd: null,
    sourceCountry: "TURKEY",
    isComposite: false,
    breakdown: [
      {
        method,
        label: method,
        planned: remainingUsd,
        plannedUsd: remainingUsd,
        paid: 0,
        paidUsd: 0,
        remaining: remainingUsd,
        remainingUsd,
        currency: "USD",
      },
    ],
    actualMethods: [],
    hasMethodDeviation: false,
  };
}

describe("credit and check VAT default matches bank transfer", () => {
  it("TEST 01-03 bank transfer, credit, and check default to including VAT", () => {
    for (const method of VAT_METHODS) {
      assert.equal(paymentMethodAllowsVatMode(method), true);
      assert.equal(vatModeForPaymentMethodChange(method), "INCLUDING_VAT");
      assert.equal(effectivePaymentIntentVatMode(method, null), "INCLUDING_VAT");
      const selected = line({
        id: method,
        paymentMethod: method,
        vatMode: vatModeForPaymentMethodChange(method),
      });
      assert.equal(effectiveVatModeForLine(selected), "INCLUDING_VAT");
    }
    assert.equal(vatModeForPaymentMethodChange("CASH"), "EXEMPT");
    const drafts = emptyAutoAdjustDrafts();
    assert.equal(drafts.BANK_TRANSFER.vatMode, "INCLUDING_VAT");
    assert.equal(drafts.CREDIT.vatMode, "INCLUDING_VAT");
    assert.equal(drafts.CHECK.vatMode, "INCLUDING_VAT");
  });

  it("TEST 04 manual exempt recalculates and stays exempt", () => {
    for (const method of VAT_METHODS) {
      const exempt = ilsVatLine(method, "EXEMPT");
      const calc = calculatePaymentLine(exempt, RATE);
      assert.equal(effectiveVatModeForLine(exempt), "EXEMPT");
      assert.equal(calc.ils.vatAmount, 0);
      assert.equal(calc.ils.baseAmount, GROSS_ILS);
      assert.equal(calc.finalUsd, 1600);
    }
  });

  it("TEST 05-06 5600 ILS including VAT nets 1355.93 and leaves 159.07 debt", () => {
    for (const method of VAT_METHODS) {
      const including = ilsVatLine(method);
      const calc = calculatePaymentLine(including, RATE);
      assert.equal(calc.ils.finalAmount, GROSS_ILS);
      assert.equal(calc.ils.baseAmount, 4745.76);
      assert.equal(calc.ils.vatAmount, 854.24);
      assert.equal(calc.finalUsd, NET_USD);

      const deduction = calculatePaymentIntentDeduction({
        amountNative: GROSS_ILS,
        currency: "ILS",
        exchangeRate: RATE,
        method,
      });
      assert.equal(deduction.netNative, 4745.76);
      assert.equal(deduction.vatIls, 854.24);
      assert.equal(deduction.amountUsd, NET_USD);

      const over = computePaymentOverpayment(DEBT, calc.finalUsd);
      assert.equal(over.hasOverpayment, false);
      assert.equal(over.closesDebtUsd, NET_USD);
      assert.equal(round2(DEBT - calc.finalUsd), REMAINING);

      const net = projectCustomerNetBalanceUsd({
        openDebtUsd: DEBT,
        availableCreditUsd: 0,
        applyUsd: calc.finalUsd,
      });
      assert.equal(formatCustomerNetBalanceUsd(net), "-$159.07");
    }
  });

  it("TEST 07-08 credit and check overpayment require the same approval as bank transfer", () => {
    const overpayIls = 7000;
    for (const method of VAT_METHODS) {
      const paymentUsd = calculateTotals([ilsVatLine(method, "INCLUDING_VAT")], RATE).totalUsd;
      const including = calculatePaymentIntentDeduction({
        amountNative: overpayIls,
        currency: "ILS",
        exchangeRate: RATE,
        method,
        vatMode: "INCLUDING_VAT",
      });
      assert.ok((including.amountUsd ?? 0) > DEBT);
      const over = computePaymentOverpayment(DEBT, including.amountUsd ?? 0);
      assert.equal(over.hasOverpayment, true);
      assert.equal(
        paymentIntakeRequiresOverpaymentApproval({
          openDebtUsd: DEBT,
          incomingPaymentUsd: including.amountUsd ?? 0,
        }),
        true,
      );
      assert.equal(
        paymentIntakeRequiresOverpaymentApproval({
          openDebtUsd: DEBT,
          incomingPaymentUsd: including.amountUsd ?? 0,
          surplusDisposition: "credit",
        }),
        false,
      );
      assert.ok(paymentUsd > 0);
    }
  });

  it("TEST 09-10 prior cash or bank payment plus credit or check detects cumulative overpayment", () => {
    const remainingAfterCash = 800;
    const creditUsd = calculateTotals([ilsVatLine("CREDIT")], RATE).totalUsd;
    assert.equal(creditUsd, NET_USD);
    const creditOver = computePaymentOverpayment(remainingAfterCash, creditUsd);
    assert.equal(creditOver.hasOverpayment, true);
    assert.equal(creditOver.overpaymentUsd, round2(NET_USD - remainingAfterCash));

    const remainingAfterBank = 900;
    const checkUsd = calculateTotals([ilsVatLine("CHECK")], RATE).totalUsd;
    const checkOver = computePaymentOverpayment(remainingAfterBank, checkUsd);
    assert.equal(checkOver.hasOverpayment, true);
    assert.equal(checkOver.overpaymentUsd, round2(NET_USD - remainingAfterBank));
  });

  it("TEST 11 combined credit, check, and bank transfer sum on net including VAT", () => {
    const lines = [
      line({ id: "c", paymentMethod: "CREDIT", ilsAmount: 1180, vatMode: "INCLUDING_VAT" }),
      line({ id: "k", paymentMethod: "CHECK", ilsAmount: 1180, vatMode: "INCLUDING_VAT" }),
      line({ id: "b", paymentMethod: "BANK_TRANSFER", ilsAmount: 1180, vatMode: "INCLUDING_VAT" }),
    ];
    const totals = calculateTotals(lines, RATE);
    const kpis = aggregateLivePaymentFormKpis(lines, RATE);
    assert.equal(totals.totalUsd, 857.13);
    assert.equal(kpis.totalPaymentUsd, totals.totalUsd);
    assert.equal(kpis.credit.totalUsd, 285.71);
    assert.equal(kpis.checks.totalUsd, 285.71);
    assert.equal(kpis.bankTransfer.totalUsd, 285.71);
  });

  it("TEST 12 switching method refreshes VAT, net, and overpayment from the new method", () => {
    const bank = ilsVatLine("BANK_TRANSFER");
    const credit = { ...bank, paymentMethod: "CREDIT", usdPaymentMethod: "CREDIT", ilsPaymentMethod: "CREDIT", vatMode: vatModeForPaymentMethodChange("CREDIT") };
    const check = { ...credit, paymentMethod: "CHECK", usdPaymentMethod: "CHECK", ilsPaymentMethod: "CHECK", vatMode: vatModeForPaymentMethodChange("CHECK") };
    const cash = { ...check, paymentMethod: "CASH", usdPaymentMethod: "CASH", ilsPaymentMethod: "CASH", vatMode: vatModeForPaymentMethodChange("CASH") };
    assert.equal(calculateTotals([bank], RATE).totalUsd, NET_USD);
    assert.equal(calculateTotals([credit], RATE).totalUsd, NET_USD);
    assert.equal(calculateTotals([check], RATE).totalUsd, NET_USD);
    assert.equal(calculateTotals([cash], RATE).totalUsd, 1600);
    assert.equal(computePaymentOverpayment(DEBT, calculateTotals([credit], RATE).totalUsd).hasOverpayment, false);
    assert.equal(computePaymentOverpayment(DEBT, calculateTotals([cash], RATE).totalUsd).hasOverpayment, true);
  });

  it("TEST 13 untreated credit or check overpayment stays blocked", () => {
    for (const method of ["CREDIT", "CHECK"] as const) {
      const paymentUsd = calculateTotals(
        [line({ id: method, paymentMethod: method, ilsAmount: 7000, vatMode: "INCLUDING_VAT" })],
        RATE,
      ).totalUsd;
      const blocked = evaluatePaymentBusinessRules({
        plannedByMethod: [
          {
            bucket: method,
            label: PAYMENT_BUCKET_LABELS[method],
            plannedUsd: DEBT,
            remainingUsd: DEBT,
          },
        ],
        enteredByMethod: [{ bucket: method, label: PAYMENT_BUCKET_LABELS[method], enteredUsd: paymentUsd }],
        totalDebtUsd: DEBT,
        totalPaymentUsd: paymentUsd,
        deferSurplusDisposition: false,
      });
      assert.equal(blocked.ok, false);
      assert.equal(blocked.code, "CHOOSE_SURPLUS_DISPOSITION");
    }
  });

  it("TEST 14 surplus credit is the net overpayment once, not the gross ILS amount", () => {
    const including = calculatePaymentIntentDeduction({
      amountNative: 7000,
      currency: "ILS",
      exchangeRate: RATE,
      method: "CREDIT",
      vatMode: "INCLUDING_VAT",
    });
    const over = computePaymentOverpayment(DEBT, including.amountUsd ?? 0);
    const net = projectCustomerNetBalanceUsd({
      openDebtUsd: DEBT,
      availableCreditUsd: 0,
      applyUsd: including.amountUsd ?? 0,
    });
    assert.equal(over.hasOverpayment, true);
    assert.equal(formatCustomerNetBalanceUsd(net), `+$${over.overpaymentUsd.toFixed(2)}`);
    assert.notEqual(over.overpaymentUsd, round2(7000 / RATE - DEBT));
  });

  it("TEST 15 historical exempt credit keeps the saved VAT mode on reload", () => {
    const parsed = parsePaymentLinesFromNotes(
      "#1 | ILS ₪5600.00 · CREDIT | ilsBase=₪5600.00 ilsVat=₪0.00 | ilsToUsd=$1600.00 @ 3.5000 | vatMode=EXEMPT",
    );
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0]?.paymentMethod, "CREDIT");
    assert.equal(parsed[0]?.vatMode, "EXEMPT");
    assert.equal(effectiveVatModeForLine(parsed[0]!), "EXEMPT");
    assert.equal(calculateTotals(parsed, RATE).totalUsd, 1600);
  });

  it("method mismatch and same-currency overpayment treat credit and check like bank transfer", () => {
    const mismatch = evaluatePaymentBusinessRules({
      plannedByMethod: [
        {
          bucket: "CASH",
          label: PAYMENT_BUCKET_LABELS.CASH,
          plannedUsd: DEBT,
          remainingUsd: DEBT,
        },
      ],
      enteredByMethod: [{ bucket: "CREDIT", label: PAYMENT_BUCKET_LABELS.CREDIT, enteredUsd: NET_USD }],
      totalDebtUsd: DEBT,
      totalPaymentUsd: NET_USD,
      deferShortageResolution: true,
    });
    assert.equal(mismatch.ok, false);
    assert.equal(mismatch.code, "INVALID_METHODS");

    const sameCurrency = detectSameCurrencyOverpayment({
      openDebtUsd: DEBT,
      exchangeRate: RATE,
      intents: [{ method: "CHECK", currency: "ILS", amountNative: 7000, vatMode: "INCLUDING_VAT" }],
    });
    assert.equal(sameCurrency.hasOverpayment, true);
    assert.equal(sameCurrency.comparedIn, "ILS");

    const plan = planPaymentIntentAdjustments({
      orders: [plannedOrder("CASH", DEBT)],
      intents: intentsFromDraftPaymentLines([ilsVatLine("CREDIT")]),
      exchangeRate: RATE,
      customerOpenDebtUsd: DEBT,
    });
    assert.equal(plan.ok, true);
    if (!plan.ok) return;
    assert.equal(plan.totalPayUsd, NET_USD);
    assert.equal(plan.hasOverpayment, false);
    assert.equal(plan.intents[0]?.vatMode, "INCLUDING_VAT");

    const seeded = seedAutoAdjustDraftsFromPaymentLines([ilsVatLine("CHECK")], RATE);
    assert.equal(seeded.CHECK.vatMode, "INCLUDING_VAT");
  });

  it("save paths keep the shared overpayment gate and persist the effective VAT mode", () => {
    const save = readFileSync("src/app/admin/payments-updated/actions.ts", "utf8");
    const modal = readFileSync("src/components/admin/PaymentModalUpdated.tsx", "utf8");
    const card = readFileSync("src/components/admin/PaymentLineDualCard.tsx", "utf8");
    const saveFn = save.slice(save.indexOf("export async function savePaymentUpdatedAction"));
    assert.equal(saveFn.includes("paymentIntakeRequiresOverpaymentApproval"), true);
    assert.equal(saveFn.includes("vatMode=${effectiveVatModeForLine(n)}"), true);
    assert.equal(modal.includes("paymentIntakeRequiresOverpaymentApproval"), true);
    assert.equal(modal.includes("onSaveAndNew"), true);
    assert.equal(card.includes("vatModeForPaymentMethodChange(m)"), true);
  });
});

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}
