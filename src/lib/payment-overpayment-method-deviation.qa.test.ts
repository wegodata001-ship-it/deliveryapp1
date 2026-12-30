/**
 * Overpayment and planned-method deviation stay independent.
 * Surplus must not hide, cancel, or auto-rewrite a real method mismatch.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  buildIntakeBreakdownPlan,
  classifyMethodIntakeGate,
  computeIntakeSaveDeviations,
  filterIntakeCorrectionRowsForDisplay,
  intakeHasMethodMismatch,
} from "@/lib/cash-control-intake-breakdown";
import { evaluatePaymentBusinessRules } from "@/lib/payment-business-validation";
import { PAYMENT_BUCKET_LABELS, type PaymentBucketKey } from "@/lib/payment-breakdown-shared";
import type { PaymentIntakeOrderRow } from "@/lib/payment-intake";
import { buildLivePaymentMethodControlRows } from "@/lib/payment-intake-method-control";
import type { LivePaymentFormKpis, LivePaymentMethodBucket } from "@/lib/payment-intake-live-kpi";
import { overpaymentDebtCloseAutoAdjustIntents } from "@/lib/payment-intake-auto-adjust-save";
import { paymentIntakeOrderRateGate } from "@/lib/payment-intake-order-rate-match";
import {
  computePaymentOverpayment,
  paymentIntakeRequiresOverpaymentApproval,
} from "@/lib/payment-overpayment";
import { restoreCollectibleDebtForExistingCapture } from "@/lib/payment-intake-preview";
import {
  formatCustomerNetBalanceUsd,
  projectCustomerNetBalanceUsd,
} from "@/lib/customer-account-balances-shared";

const DEBT = 1212;
const PARTIAL = 800;
const EXACT = 1212;
const OVER = 1400;
const SURPLUS = 188;
const RATE = 3.5;

type MethodCase = {
  name: string;
  bucket: PaymentBucketKey;
  planned: PaymentBucketKey;
};

const METHODS: MethodCase[] = [
  { name: "cash USD", bucket: "CASH", planned: "BANK_TRANSFER" },
  { name: "cash ILS", bucket: "CASH", planned: "BANK_TRANSFER" },
  { name: "bank USD", bucket: "BANK_TRANSFER", planned: "CASH" },
  { name: "bank ILS", bucket: "BANK_TRANSFER", planned: "CASH" },
  { name: "credit ILS", bucket: "CREDIT", planned: "BANK_TRANSFER" },
  { name: "check ILS", bucket: "CHECK", planned: "BANK_TRANSFER" },
];

function bucket(totalUsd: number): LivePaymentMethodBucket {
  return { totalUsd, enteredUsd: totalUsd, enteredIls: 0 };
}

function kpisFor(method: PaymentBucketKey, amount: number): LivePaymentFormKpis {
  const empty = bucket(0);
  return {
    totalPaymentUsd: amount,
    cash: method === "CASH" ? bucket(amount) : empty,
    bankTransfer: method === "BANK_TRANSFER" ? bucket(amount) : empty,
    credit: method === "CREDIT" ? bucket(amount) : empty,
    checks: method === "CHECK" ? bucket(amount) : empty,
    other: method === "OTHER" ? bucket(amount) : empty,
  };
}

function order(planned: PaymentBucketKey): PaymentIntakeOrderRow {
  return {
    id: "ov-1212",
    orderNumber: "TR-155-OV1212",
    dateYmd: "2026-12-30",
    paymentCode: null,
    week: "AH-155",
    amountUsd: String(DEBT),
    commissionUsd: "0",
    totalIls: String(DEBT * RATE),
    totalAmountUsd: String(DEBT),
    dbPaidUsd: "0",
    dbRemainingUsd: String(DEBT),
    status: "unpaid",
    lastPaymentDateYmd: null,
    sourceCountry: "TURKEY",
    isComposite: false,
    actualMethods: [],
    hasMethodDeviation: false,
    rate: String(RATE),
    breakdown: [
      {
        method: planned,
        label: PAYMENT_BUCKET_LABELS[planned],
        currency: "USD",
        planned: DEBT,
        plannedUsd: DEBT,
        paid: 0,
        paidUsd: 0,
        remaining: DEBT,
        remainingUsd: DEBT,
      },
    ],
  };
}

function entered(bucketKey: PaymentBucketKey, amount: number) {
  return [{ bucket: bucketKey, label: PAYMENT_BUCKET_LABELS[bucketKey], enteredUsd: amount }];
}

function snapshot(planned: PaymentBucketKey, paid: PaymentBucketKey, amount: number) {
  const orders = [order(planned)];
  const enteredByBucket = entered(paid, amount);
  const deviations = computeIntakeSaveDeviations({
    orders,
    includedOrderIds: null,
    enteredByBucket,
    formRateN: RATE,
    totalPaymentUsd: amount,
  });
  const over = computePaymentOverpayment(DEBT, amount);
  const state = over.hasOverpayment ? "surplus" : amount + 0.02 < DEBT ? "debt" : "cleared";
  const visible = filterIntakeCorrectionRowsForDisplay(deviations, state);
  const gate = classifyMethodIntakeGate({
    orders,
    includedOrderIds: null,
    enteredByBucket,
    totalPaymentUsd: amount,
  });
  const control = buildLivePaymentMethodControlRows(orders, null, kpisFor(paid, amount), amount);
  const server = evaluatePaymentBusinessRules({
    plannedByMethod: buildIntakeBreakdownPlan(orders, null),
    enteredByMethod: enteredByBucket,
    totalDebtUsd: DEBT,
    totalPaymentUsd: amount,
    surplusDisposition: over.hasOverpayment ? "credit" : null,
    deferShortageResolution: true,
  });
  const net = projectCustomerNetBalanceUsd({
    openDebtUsd: DEBT,
    availableCreditUsd: 0,
    applyUsd: amount,
  });
  return { deviations, visible, gate, control, server, over, net };
}

function snapshotUnplanned(unplanned: PaymentIntakeOrderRow, amount: number) {
  const orders = [unplanned];
  const enteredByBucket = entered("CASH", amount);
  const deviations = computeIntakeSaveDeviations({
    orders,
    includedOrderIds: null,
    enteredByBucket,
    formRateN: RATE,
    totalPaymentUsd: amount,
  });
  const over = computePaymentOverpayment(DEBT, amount);
  const state = over.hasOverpayment ? "surplus" : amount + 0.02 < DEBT ? "debt" : "cleared";
  const visible = filterIntakeCorrectionRowsForDisplay(deviations, state);
  const gate = classifyMethodIntakeGate({
    orders,
    includedOrderIds: null,
    enteredByBucket,
    totalPaymentUsd: amount,
  });
  const server = evaluatePaymentBusinessRules({
    plannedByMethod: buildIntakeBreakdownPlan(orders, null),
    enteredByMethod: enteredByBucket,
    totalDebtUsd: DEBT,
    totalPaymentUsd: amount,
    surplusDisposition: over.hasOverpayment ? "credit" : null,
    deferShortageResolution: true,
  });
  const net = projectCustomerNetBalanceUsd({
    openDebtUsd: DEBT,
    availableCreditUsd: 0,
    applyUsd: amount,
  });
  return { deviations, visible, gate, server, over, net };
}

describe("overpayment keeps planned-method deviation", () => {
  it("preview remaining $0 does not drop the open order from method validation", () => {
    const live = order("BANK_TRANSFER");
    assert.equal(Number(live.dbRemainingUsd), DEBT);
    assert.equal(buildIntakeBreakdownPlan([live], null)[0]?.remainingUsd, DEBT);
    const afterPreviewPaid = snapshot("BANK_TRANSFER", "CASH", OVER);
    assert.equal(afterPreviewPaid.gate.kind, "METHOD_DEVIATION");
    assert.equal(intakeHasMethodMismatch(afterPreviewPaid.deviations), true);
  });

  for (const method of METHODS) {
    it(`${method.name} TEST A: partial wrong method shows deviation and remaining debt`, () => {
      const row = snapshot(method.planned, method.bucket, PARTIAL);
      assert.equal(row.over.hasOverpayment, false);
      assert.equal(row.gate.kind, "METHOD_DEVIATION");
      assert.equal(row.visible.length > 0, true);
      assert.equal(row.control.some((r) => r.status === "excess"), true);
      assert.equal(row.server.code, "INVALID_METHODS");
      assert.equal(
        paymentIntakeRequiresOverpaymentApproval({ openDebtUsd: DEBT, incomingPaymentUsd: PARTIAL }),
        false,
      );
    });

    it(`${method.name} TEST B: exact wrong method stays blocked`, () => {
      const row = snapshot(method.planned, method.bucket, EXACT);
      assert.equal(row.over.hasOverpayment, false);
      assert.equal(row.gate.kind, "METHOD_DEVIATION");
      assert.equal(row.visible.length > 0, true);
      assert.equal(row.server.code, "INVALID_METHODS");
      assert.equal(formatCustomerNetBalanceUsd(row.net), "$0.00");
    });

    it(`${method.name} TEST C/D: overpayment with method deviation keeps both exceptions`, () => {
      const row = snapshot(method.planned, method.bucket, OVER);
      assert.equal(row.over.hasOverpayment, true);
      assert.equal(row.over.overpaymentUsd, SURPLUS);
      assert.equal(formatCustomerNetBalanceUsd(row.net), "+$188.00");
      assert.equal(row.gate.kind, "METHOD_DEVIATION");
      assert.equal(intakeHasMethodMismatch(row.deviations), true);
      assert.equal(row.visible.length > 0, true);
      assert.equal(row.control.some((r) => r.status === "excess"), true);
      assert.equal(row.server.code, "INVALID_METHODS");
      assert.equal(
        paymentIntakeRequiresOverpaymentApproval({ openDebtUsd: DEBT, incomingPaymentUsd: OVER }),
        true,
      );
      assert.equal(
        overpaymentDebtCloseAutoAdjustIntents({
          orders: [order(method.planned)],
          includedOrderIds: null,
          enteredByBucket: entered(method.bucket, OVER),
          totalPaymentUsd: OVER,
          paymentLines: [{ usdAmount: OVER, usdPaymentMethod: method.bucket, paymentMethod: method.bucket }],
          exchangeRate: RATE,
          customerOpenDebtUsd: DEBT,
        }),
        null,
      );
    });

    it(`${method.name} TEST E: same-method overpayment is surplus without a fake method alert`, () => {
      const row = snapshot(method.bucket, method.bucket, OVER);
      assert.equal(row.over.hasOverpayment, true);
      assert.equal(row.over.overpaymentUsd, SURPLUS);
      assert.equal(row.gate.kind, "SURPLUS_AFTER_CLOSURE");
      assert.equal(intakeHasMethodMismatch(row.deviations), false);
      assert.equal(row.visible.length, 0);
      assert.equal(row.control.some((r) => r.status === "excess"), false);
      assert.equal(row.server.code, "READY");
    });
  }

  it("ILS rate mismatch does not cancel overpayment or method-deviation detection", () => {
    const over = computePaymentOverpayment(DEBT, OVER);
    const method = snapshot("BANK_TRANSFER", "CASH", OVER);
    const gate = paymentIntakeOrderRateGate({
      paymentRate: 3.7,
      orders: [{ id: "ov-1212", orderNumber: "TR-155-OV1212", rate: "3.5000" }],
      allocatedOrderIds: ["ov-1212"],
      hasIlsPayment: true,
    });
    assert.equal(over.hasOverpayment, true);
    assert.equal(over.overpaymentUsd, SURPLUS);
    assert.equal(method.gate.kind, "METHOD_DEVIATION");
    assert.equal(method.visible.length > 0, true);
    assert.equal(gate.ok, false);
  });

  it("USD payment with a different order rate is not blocked by FX", () => {
    const gate = paymentIntakeOrderRateGate({
      paymentRate: 3.7,
      orders: [{ id: "ov-1212", orderNumber: "TR-155-OV1212", rate: "3.5000" }],
      allocatedOrderIds: ["ov-1212"],
      hasIlsPayment: false,
    });
    assert.equal(gate.ok, true);
    assert.equal(computePaymentOverpayment(DEBT, OVER).overpaymentUsd, SURPLUS);
  });

  it("save paths require explicit auto-adjust and keep method checks ahead of surplus approval", () => {
    const modal = readFileSync("src/components/admin/PaymentModalUpdated.tsx", "utf8");
    const save = readFileSync("src/app/admin/payments-updated/actions.ts", "utf8");
    assert.equal(modal.includes("overpaymentDebtCloseAutoAdjustIntents"), false);
    assert.equal(save.includes("overpaymentDebtCloseAutoAdjustIntents"), false);
    assert.match(modal, /options\?\.autoAdjustIntents && options\.autoAdjustIntents\.length > 0/);
    assert.match(save, /form\.autoAdjustIntents && form\.autoAdjustIntents\.length > 0/);
    assert.match(save, /validatePaymentMethods/);
    assert.match(save, /paymentIntakeRequiresOverpaymentApproval/);
    const methodIdx = save.indexOf("validatePaymentMethods");
    const surplusIdx = save.indexOf("paymentIntakeRequiresOverpaymentApproval");
    assert.ok(methodIdx > 0 && surplusIdx > methodIdx);
    const openOverage = modal.slice(modal.indexOf("function openInlineOverageModal"));
    assert.match(openOverage.slice(0, 700), /hasMethodMismatchLive/);
    assert.match(openOverage.slice(0, 700), /setSaveErr\(null\)/);
    assert.match(modal, /if \(hasMethodMismatchLive\) \{\s*setOverageModalOpen\(false\)/);
  });

  it("unplanned overpayment stays blocked until auto-adjust, including credit surplus", () => {
    const unplanned: PaymentIntakeOrderRow = {
      ...order("BANK_TRANSFER"),
      id: "ov-no-plan",
      orderNumber: "TR-155-NOPLAN",
      breakdown: [],
    };
    const partial = snapshotUnplanned(unplanned, PARTIAL);
    assert.equal(partial.gate.kind, "METHOD_DEVIATION");
    assert.equal(partial.visible.length > 0, true);
    assert.equal(partial.server.code, "INVALID_METHODS");

    const over = snapshotUnplanned(unplanned, OVER);
    assert.equal(over.over.hasOverpayment, true);
    assert.equal(formatCustomerNetBalanceUsd(over.net), "+$188.00");
    assert.equal(over.gate.kind, "METHOD_DEVIATION");
    assert.equal(intakeHasMethodMismatch(over.deviations), true);
    assert.equal(over.visible.length > 0, true);
    assert.equal(over.server.code, "INVALID_METHODS");
    assert.equal(
      paymentIntakeRequiresOverpaymentApproval({ openDebtUsd: DEBT, incomingPaymentUsd: OVER }),
      true,
    );
  });

  it("customer credit does not hide unpaid planned methods or allow save without matching", () => {
    const creditCovered: PaymentIntakeOrderRow = {
      ...order("BANK_TRANSFER"),
      dbRemainingUsd: "0.00",
      status: "paid",
    };
    const cashOver = snapshotUnplanned(creditCovered, OVER);
    assert.equal(cashOver.gate.kind, "METHOD_DEVIATION");
    assert.equal(intakeHasMethodMismatch(cashOver.deviations), true);
    assert.equal(cashOver.visible.length > 0, true);
    assert.equal(cashOver.server.code, "INVALID_METHODS");

    const server = evaluatePaymentBusinessRules({
      plannedByMethod: [
        {
          bucket: "BANK_TRANSFER",
          label: PAYMENT_BUCKET_LABELS.BANK_TRANSFER,
          plannedUsd: DEBT,
          remainingUsd: DEBT,
        },
      ],
      enteredByMethod: entered("CASH", OVER),
      totalDebtUsd: 0,
      totalPaymentUsd: OVER,
      surplusDisposition: "credit",
    });
    assert.equal(server.code, "INVALID_METHODS");
  });

  it("customer credit with no open debt does not require method matching", () => {
    const gate = classifyMethodIntakeGate({
      orders: [],
      includedOrderIds: null,
      enteredByBucket: entered("CASH", 500),
      totalPaymentUsd: 500,
    });
    assert.equal(gate.kind, "SURPLUS_AFTER_CLOSURE");
    const server = evaluatePaymentBusinessRules({
      plannedByMethod: [],
      enteredByMethod: entered("CASH", 500),
      totalDebtUsd: 0,
      totalPaymentUsd: 500,
      surplusDisposition: "credit",
    });
    assert.equal(server.code, "READY");
  });

  it("editing a saved capture restores closed debt and still requires surplus approval", () => {
    const restoredCompleted = restoreCollectibleDebtForExistingCapture({
      currentCollectibleUsd: 0,
      restoredOrdersCollectibleUsd: 0,
      allocatedUsd: DEBT,
    });
    const restoredOpen = restoreCollectibleDebtForExistingCapture({
      currentCollectibleUsd: 0,
      restoredOrdersCollectibleUsd: DEBT,
      allocatedUsd: DEBT,
    });
    const restoredPartial = restoreCollectibleDebtForExistingCapture({
      currentCollectibleUsd: 412,
      restoredOrdersCollectibleUsd: 412,
      allocatedUsd: PARTIAL,
    });
    assert.equal(restoredCompleted, DEBT);
    assert.equal(restoredOpen, DEBT);
    assert.equal(restoredPartial, DEBT);
    assert.equal(
      paymentIntakeRequiresOverpaymentApproval({
        openDebtUsd: restoredCompleted,
        incomingPaymentUsd: 1500,
      }),
      true,
    );
    assert.equal(computePaymentOverpayment(restoredCompleted, 1500).overpaymentUsd, 288);

    const modal = readFileSync("src/components/admin/PaymentModalUpdated.tsx", "utf8");
    const save = readFileSync("src/app/admin/payments-updated/actions.ts", "utf8");
    assert.equal(modal.includes("restoreCollectibleDebtForExistingCapture"), true);
    assert.equal(save.includes("restoreCollectibleDebtForExistingCapture"), true);
    assert.match(modal, /!isExistingPayment && \(intakeCollectibleDebtUsd \?\? 0\) <= 0\.02/);
    assert.match(save, /existingCapture\s*\n\s*\? totalDebtUsd <= ALLOC_EPS/);
    assert.equal(save.includes("customerOpenDebtUsd + existingCapture.allocatedUsd"), false);
  });
});
