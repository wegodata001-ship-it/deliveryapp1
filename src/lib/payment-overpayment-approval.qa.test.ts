/**
 * Multi-payment overpayment detection uses SSOT debt vs the current net payment,
 * independent of method. Save stays blocked until surplus disposition is approved.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { evaluatePaymentBusinessRules } from "@/lib/payment-business-validation";
import { classifyMethodIntakeGate } from "@/lib/cash-control-intake-breakdown";
import { PAYMENT_BUCKET_LABELS } from "@/lib/payment-breakdown-shared";
import type { PaymentIntakeOrderRow } from "@/lib/payment-intake";
import { paymentIntakeOrderRateGate } from "@/lib/payment-intake-order-rate-match";
import {
  computePaymentOverpayment,
  paymentIntakeRequiresOverpaymentApproval,
} from "@/lib/payment-overpayment";
import { calculateTotals, DEFAULT_VAT_RATE, type PaymentLine } from "@/lib/payment-updated";
import {
  overpaymentDebtCloseAutoAdjustIntents,
  resolveIntakeOrdersAfterAutoAdjustIntents,
} from "@/lib/payment-intake-auto-adjust-save";
import { buildIntakeBreakdownPlan } from "@/lib/cash-control-intake-breakdown";
import { convertDebtUsdToIlsIncludingVat, convertUsdToIlsNet } from "@/lib/usd-balance-ils-vat";

const DEBT = 244.45;
const PAY = 274.85;
const SURPLUS = 30.4;
const RATE = 3.5;

function roundPaid(n: number): number {
  return Math.round(n * 100) / 100;
}

function line(partial: Partial<PaymentLine> & Pick<PaymentLine, "usdPaymentMethod" | "ilsPaymentMethod">): PaymentLine {
  return {
    id: "l1",
    vatMode: "EXEMPT",
    usdAmount: "",
    ilsAmount: "",
    ...partial,
  };
}

function remainingOrder(method: string, remainingUsd: number): PaymentIntakeOrderRow {
  return {
    id: "o1",
    orderNumber: "TR-154-0008",
    paymentCode: null,
    dateYmd: "2026-07-01",
    week: "AH-154",
    rate: "3.5000",
    amountUsd: "1580.00",
    commissionUsd: "15.80",
    totalIls: "0",
    totalAmountUsd: "1595.80",
    dbPaidUsd: String(1595.8 - remainingUsd),
    dbRemainingUsd: String(remainingUsd),
    status: "partial",
    lastPaymentDateYmd: null,
    sourceCountry: "TURKEY",
    isComposite: false,
    breakdown: [
      {
        method,
        label: method,
        planned: 1595.8,
        plannedUsd: 1595.8,
        paid: roundPaid(1595.8 - remainingUsd),
        paidUsd: roundPaid(1595.8 - remainingUsd),
        remaining: remainingUsd,
        remainingUsd,
      },
    ],
    actualMethods: [],
    hasMethodDeviation: false,
  };
}

function rules(params: {
  plannedMethod: "CASH" | "BANK_TRANSFER" | "CREDIT" | "CHECK";
  entered: Array<{ bucket: "CASH" | "BANK_TRANSFER" | "CREDIT" | "CHECK"; enteredUsd: number }>;
  debt: number;
  payment: number;
  disposition?: "credit" | "commission" | null;
  defer?: boolean;
}) {
  return evaluatePaymentBusinessRules({
    plannedByMethod: [
      {
        bucket: params.plannedMethod,
        label: PAYMENT_BUCKET_LABELS[params.plannedMethod],
        plannedUsd: params.debt,
        remainingUsd: params.debt,
      },
    ],
    enteredByMethod: params.entered.map((row) => ({
      bucket: row.bucket,
      label: PAYMENT_BUCKET_LABELS[row.bucket],
      enteredUsd: row.enteredUsd,
    })),
    totalDebtUsd: params.debt,
    totalPaymentUsd: params.payment,
    surplusDisposition: params.disposition ?? null,
    deferSurplusDisposition: params.defer ?? true,
    deferShortageResolution: true,
  });
}

describe("multi-payment overpayment approval gate", () => {
  it("detects $30.40 surplus after prior cash when the new payment is a bank transfer", () => {
    const preview = computePaymentOverpayment(DEBT, PAY);
    assert.equal(preview.openDebtUsd, DEBT);
    assert.equal(preview.incomingPaymentUsd, PAY);
    assert.equal(preview.overpaymentUsd, SURPLUS);
    assert.equal(preview.hasOverpayment, true);
    assert.equal(
      paymentIntakeRequiresOverpaymentApproval({
        openDebtUsd: DEBT,
        incomingPaymentUsd: PAY,
      }),
      true,
    );
    const blocked = rules({
      plannedMethod: "BANK_TRANSFER",
      entered: [{ bucket: "BANK_TRANSFER", enteredUsd: PAY }],
      debt: DEBT,
      payment: PAY,
    });
    assert.equal(blocked.code, "CHOOSE_SURPLUS_DISPOSITION");
    assert.equal(blocked.ok, false);
    assert.equal(blocked.surplusUsd, SURPLUS);
  });

  it("detects surplus when prior transfer is followed by cash", () => {
    const blocked = rules({
      plannedMethod: "CASH",
      entered: [{ bucket: "CASH", enteredUsd: PAY }],
      debt: DEBT,
      payment: PAY,
    });
    assert.equal(blocked.code, "CHOOSE_SURPLUS_DISPOSITION");
    assert.equal(blocked.surplusUsd, SURPLUS);
  });

  it("detects surplus when prior cash is followed by credit", () => {
    const blocked = rules({
      plannedMethod: "CREDIT",
      entered: [{ bucket: "CREDIT", enteredUsd: PAY }],
      debt: DEBT,
      payment: PAY,
    });
    assert.equal(blocked.code, "CHOOSE_SURPLUS_DISPOSITION");
  });

  it("detects surplus when prior cash is followed by a check", () => {
    const blocked = rules({
      plannedMethod: "CHECK",
      entered: [{ bucket: "CHECK", enteredUsd: PAY }],
      debt: DEBT,
      payment: PAY,
    });
    assert.equal(blocked.code, "CHOOSE_SURPLUS_DISPOSITION");
  });

  it("sums cash and bank transfer in the same intake before comparing to debt", () => {
    const totals = calculateTotals(
      [
        line({ usdAmount: 100, usdPaymentMethod: "CASH", ilsPaymentMethod: "CASH" }),
        line({
          id: "l2",
          usdAmount: 174.85,
          usdPaymentMethod: "BANK_TRANSFER",
          ilsPaymentMethod: "BANK_TRANSFER",
        }),
      ],
      RATE,
      DEFAULT_VAT_RATE,
    );
    assert.equal(totals.totalUsd, PAY);
    const preview = computePaymentOverpayment(DEBT, totals.totalUsd);
    assert.equal(preview.overpaymentUsd, SURPLUS);
    const blocked = evaluatePaymentBusinessRules({
      plannedByMethod: [
        {
          bucket: "CASH",
          label: PAYMENT_BUCKET_LABELS.CASH,
          plannedUsd: 100,
          remainingUsd: 100,
        },
        {
          bucket: "BANK_TRANSFER",
          label: PAYMENT_BUCKET_LABELS.BANK_TRANSFER,
          plannedUsd: 144.45,
          remainingUsd: 144.45,
        },
      ],
      enteredByMethod: [
        { bucket: "CASH", label: PAYMENT_BUCKET_LABELS.CASH, enteredUsd: 100 },
        { bucket: "BANK_TRANSFER", label: PAYMENT_BUCKET_LABELS.BANK_TRANSFER, enteredUsd: 174.85 },
      ],
      totalDebtUsd: DEBT,
      totalPaymentUsd: totals.totalUsd,
      deferSurplusDisposition: true,
    });
    assert.equal(blocked.code, "CHOOSE_SURPLUS_DISPOSITION");
    assert.equal(blocked.ok, false);
    assert.equal(blocked.surplusUsd, SURPLUS);
  });

  it("uses converted ILS cash, bank transfer, credit, and check totals against SSOT debt", () => {
    const cashIls = convertUsdToIlsNet(PAY, RATE);
    const bankIls = convertDebtUsdToIlsIncludingVat(PAY, RATE);
    const cashUsd = calculateTotals(
      [line({ ilsAmount: cashIls, usdPaymentMethod: "CASH", ilsPaymentMethod: "CASH", vatMode: "EXEMPT" })],
      RATE,
      DEFAULT_VAT_RATE,
    ).totalUsd;
    const bankUsd = calculateTotals(
      [
        line({
          ilsAmount: bankIls,
          usdPaymentMethod: "BANK_TRANSFER",
          ilsPaymentMethod: "BANK_TRANSFER",
          vatMode: "INCLUDING_VAT",
        }),
      ],
      RATE,
      DEFAULT_VAT_RATE,
    ).totalUsd;
    const creditUsd = calculateTotals(
      [
        line({
          ilsAmount: bankIls,
          usdPaymentMethod: "CREDIT",
          ilsPaymentMethod: "CREDIT",
          vatMode: "INCLUDING_VAT",
        }),
      ],
      RATE,
      DEFAULT_VAT_RATE,
    ).totalUsd;
    const checkUsd = calculateTotals(
      [
        line({
          ilsAmount: bankIls,
          usdPaymentMethod: "CHECK",
          ilsPaymentMethod: "CHECK",
          vatMode: "INCLUDING_VAT",
        }),
      ],
      RATE,
      DEFAULT_VAT_RATE,
    ).totalUsd;
    for (const paymentUsd of [cashUsd, bankUsd, creditUsd, checkUsd]) {
      const preview = computePaymentOverpayment(DEBT, paymentUsd);
      assert.equal(preview.hasOverpayment, true);
      assert.ok(Math.abs(preview.overpaymentUsd - SURPLUS) <= 0.02);
    }
  });

  it("allows an exact payment to close normally", () => {
    const exact = rules({
      plannedMethod: "BANK_TRANSFER",
      entered: [{ bucket: "BANK_TRANSFER", enteredUsd: DEBT }],
      debt: DEBT,
      payment: DEBT,
    });
    assert.equal(exact.code, "READY");
    assert.equal(exact.ok, true);
    assert.equal(
      paymentIntakeRequiresOverpaymentApproval({ openDebtUsd: DEBT, incomingPaymentUsd: DEBT }),
      false,
    );
  });

  it("allows a partial payment and keeps remaining debt", () => {
    const partial = rules({
      plannedMethod: "CASH",
      entered: [{ bucket: "CASH", enteredUsd: 100 }],
      debt: DEBT,
      payment: 100,
    });
    assert.equal(partial.code, "READY");
    assert.equal(partial.shortageUsd, 144.45);
  });

  it("treats a customer with no open debt as credit without a second approval block", () => {
    assert.equal(
      paymentIntakeRequiresOverpaymentApproval({
        openDebtUsd: 0,
        incomingPaymentUsd: 500,
      }),
      false,
    );
    const noDebt = evaluatePaymentBusinessRules({
      plannedByMethod: [],
      enteredByMethod: [{ bucket: "CASH", label: "מזומן", enteredUsd: 500 }],
      totalDebtUsd: 0,
      totalPaymentUsd: 500,
      surplusDisposition: "credit",
    });
    assert.equal(noDebt.code, "READY");
  });

  it("keeps prior cash paid when auto-adjusting the remaining debt to a bank transfer", () => {
    const before = remainingOrder("CASH", DEBT);
    const entered = [
      { bucket: "BANK_TRANSFER" as const, label: PAYMENT_BUCKET_LABELS.BANK_TRANSFER, enteredUsd: PAY },
    ];
    const silentIntents = overpaymentDebtCloseAutoAdjustIntents({
      orders: [before],
      includedOrderIds: null,
      enteredByBucket: entered,
      totalPaymentUsd: PAY,
      paymentLines: [{ usdAmount: PAY, usdPaymentMethod: "BANK_TRANSFER", paymentMethod: "BANK_TRANSFER" }],
      exchangeRate: RATE,
      customerOpenDebtUsd: DEBT,
    });
    assert.equal(silentIntents, null);
    const blockedBeforeAdjust = evaluatePaymentBusinessRules({
      plannedByMethod: buildIntakeBreakdownPlan([before], null),
      enteredByMethod: entered,
      totalDebtUsd: DEBT,
      totalPaymentUsd: PAY,
      surplusDisposition: "credit",
    });
    assert.equal(blockedBeforeAdjust.code, "INVALID_METHODS");
    const intents = [{ method: "BANK_TRANSFER", currency: "USD" as const, amountNative: PAY }];
    const after = resolveIntakeOrdersAfterAutoAdjustIntents({
      orders: [before],
      intents,
      exchangeRate: RATE,
      customerOpenDebtUsd: DEBT,
    });
    const cash = after[0]?.breakdown.find((row) => row.method === "CASH");
    const bank = after[0]?.breakdown.find((row) => row.method === "BANK_TRANSFER");
    assert.equal(cash?.paidUsd, 1351.35);
    assert.equal(cash?.remainingUsd, 0);
    assert.equal(bank?.remainingUsd, DEBT);
    const gate = classifyMethodIntakeGate({
      orders: after,
      includedOrderIds: null,
      enteredByBucket: entered,
      totalPaymentUsd: PAY,
    });
    assert.equal(gate.kind, "SURPLUS_AFTER_CLOSURE");
    const blocked = evaluatePaymentBusinessRules({
      plannedByMethod: buildIntakeBreakdownPlan(after, null),
      enteredByMethod: entered,
      totalDebtUsd: DEBT,
      totalPaymentUsd: PAY,
      deferSurplusDisposition: true,
    });
    assert.equal(blocked.code, "CHOOSE_SURPLUS_DISPOSITION");
    assert.equal(blocked.surplusUsd, SURPLUS);
  });

  it("requires approval for overpayment during auto-adjust even when defer is requested", () => {
    const before = remainingOrder("CASH", DEBT);
    const gate = classifyMethodIntakeGate({
      orders: [before],
      includedOrderIds: null,
      enteredByBucket: [
        { bucket: "BANK_TRANSFER", label: PAYMENT_BUCKET_LABELS.BANK_TRANSFER, enteredUsd: PAY },
      ],
      totalPaymentUsd: PAY,
    });
    assert.equal(gate.kind, "METHOD_DEVIATION");
    const blocked = evaluatePaymentBusinessRules({
      plannedByMethod: [
        {
          bucket: "BANK_TRANSFER",
          label: PAYMENT_BUCKET_LABELS.BANK_TRANSFER,
          plannedUsd: DEBT,
          remainingUsd: DEBT,
        },
      ],
      enteredByMethod: [
        { bucket: "BANK_TRANSFER", label: PAYMENT_BUCKET_LABELS.BANK_TRANSFER, enteredUsd: PAY },
      ],
      totalDebtUsd: DEBT,
      totalPaymentUsd: PAY,
      deferSurplusDisposition: true,
    });
    assert.equal(blocked.code, "CHOOSE_SURPLUS_DISPOSITION");
    const approved = evaluatePaymentBusinessRules({
      plannedByMethod: [
        {
          bucket: "BANK_TRANSFER",
          label: PAYMENT_BUCKET_LABELS.BANK_TRANSFER,
          plannedUsd: DEBT,
          remainingUsd: DEBT,
        },
      ],
      enteredByMethod: [
        { bucket: "BANK_TRANSFER", label: PAYMENT_BUCKET_LABELS.BANK_TRANSFER, enteredUsd: PAY },
      ],
      totalDebtUsd: DEBT,
      totalPaymentUsd: PAY,
      surplusDisposition: "credit",
    });
    assert.equal(approved.code, "READY");
    assert.equal(approved.surplusUsd, SURPLUS);
  });

  it("keeps dollar-rate mismatch blocking independent of overpayment approval", () => {
    const gate = paymentIntakeOrderRateGate({
      paymentRate: 3.7,
      orders: [{ id: "ord-350", orderNumber: "TR-154-0008", rate: "3.5000" }],
      allocatedOrderIds: ["ord-350"],
      hasIlsPayment: true,
    });
    assert.equal(gate.ok, false);
  });

  it("wires save, save-and-new, and the server to the same pre-write approval gate", () => {
    const save = readFileSync("src/app/admin/payments-updated/actions.ts", "utf8");
    const modal = readFileSync("src/components/admin/PaymentModalUpdated.tsx", "utf8");
    const overage = readFileSync("src/components/admin/CustomerPaymentOverageModal.tsx", "utf8");
    const autoAdjust = readFileSync("src/components/admin/PaymentMethodAutoAdjustModal.tsx", "utf8");
    const saveFn = save.slice(save.indexOf("export async function savePaymentUpdatedAction"));
    const gateAt = saveFn.indexOf("paymentIntakeRequiresOverpaymentApproval");
    const txAt = saveFn.indexOf("await prisma.$transaction", gateAt);
    assert.equal(gateAt > 0 && txAt > gateAt, true);
    assert.equal(saveFn.includes("deferSurplusDisposition: false"), true);
    assert.equal(saveFn.includes("form.deferSurplusDisposition ?? true"), false);
    assert.equal(saveFn.includes("const deferSurplus = false"), true);
    assert.equal(saveFn.includes("paymentIntakeOrderRateGate"), true);
    assert.equal(modal.includes("paymentIntakeRequiresOverpaymentApproval"), true);
    assert.equal(modal.includes("onSaveAndNew"), true);
    assert.equal(modal.includes("onSaveAndClose"), true);
    assert.equal(modal.includes("openInlineOverageModal(\"new\")"), true);
    assert.equal(modal.includes("openInlineOverageModal(\"close\")"), true);
    assert.equal(modal.includes("deferSurplusDisposition: false"), true);
    assert.equal(overage.includes("זוהה תשלום יתר"), true);
    assert.equal(overage.includes("ממתין לאישור טיפול בתשלום יתר"), true);
    assert.equal(autoAdjust.includes("preview.hasOverpayment && !excessDestination"), true);
    const applyAt = autoAdjust.indexOf("if (preview.hasOverpayment)");
    const writeAt = autoAdjust.indexOf("await applyPaymentIntentPlanAction");
    assert.equal(applyAt > 0 && applyAt < writeAt, true);
  });
});
