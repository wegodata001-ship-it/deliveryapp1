import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  customerNetBalanceTone,
  formatCustomerNetBalanceUsd,
  projectCustomerNetBalanceUsd,
} from "@/lib/customer-account-balances-shared";
import { detectSameCurrencyOverpayment } from "@/lib/payment-intake-same-currency";
import { planPaymentIntentAdjustments } from "@/lib/payment-method-payment-intent";
import { aggregateLivePaymentFormKpis } from "@/lib/payment-intake-live-kpi";
import { calculateTotals, type PaymentLine } from "@/lib/payment-updated";
import { canSaveSurplusWithoutOrderAllocation } from "@/lib/payment-debt-surplus-split";
import { computePaymentsTotalReceivedIls } from "@/lib/flow-control/flow-calculation-service";
import { aggregateDailyIntakes } from "@/lib/cash-control-daily";
import { convertDebtUsdToIlsIncludingVat, convertUsdToIlsNet } from "@/lib/usd-balance-ils-vat";
import type { PaymentIntakeOrderRow } from "@/lib/payment-intake";
import { restoreIntakeOrdersForExistingCapture } from "@/lib/payment-capture-edit-shared";
import { classifyMethodIntakeGate } from "@/lib/cash-control-intake-breakdown";
import { computePaymentIntakeApplyUsd } from "@/lib/payment-intake-customer-debt";
import { customerActualPaymentsReceivedUsd } from "@/lib/customer-balances-reconciliation";
import {
  ledgerCaptureRunningPaymentUsd,
  parsePaymentLinesFromNotes,
  type LedgerPaymentBatchRow,
} from "@/lib/ledger-payment-detail";
import { linePaymentMethod, normalizePaymentLine } from "@/lib/payment-updated";

function line(partial: Partial<PaymentLine> & { id: string }): PaymentLine {
  return {
    vatMode: "EXEMPT",
    usdAmount: "",
    ilsAmount: "",
    usdPaymentMethod: "CASH",
    ilsPaymentMethod: "CASH",
    paymentMethod: "CASH",
    ...partial,
  };
}

function order(remainingUsd: number): PaymentIntakeOrderRow {
  return {
    id: "a",
    orderNumber: "TR-1",
    dateYmd: "2026-08-01",
    amountUsd: String(remainingUsd),
    commissionUsd: "0",
    totalAmountUsd: String(remainingUsd),
    dbPaidUsd: "0",
    dbRemainingUsd: String(remainingUsd),
    paymentMethod: "CASH",
    rate: "3.6",
    breakdown: [
      {
        method: "CASH",
        label: "מזומן",
        currency: "USD",
        planned: remainingUsd,
        plannedUsd: remainingUsd,
        paid: 0,
        paidUsd: 0,
        remaining: remainingUsd,
        remainingUsd,
      },
    ],
  } as unknown as PaymentIntakeOrderRow;
}

describe("payment intake full fix", () => {
  it("full payment is balanced", () => {
    const net = projectCustomerNetBalanceUsd({ openDebtUsd: 1700, availableCreditUsd: 0, applyUsd: 1700 });
    assert.equal(formatCustomerNetBalanceUsd(net), "$0.00");
    assert.equal(customerNetBalanceTone(net), "balanced");
  });

  it("partial payment keeps remaining debt", () => {
    const net = projectCustomerNetBalanceUsd({ openDebtUsd: 1700, availableCreditUsd: 0, applyUsd: 1600 });
    assert.equal(formatCustomerNetBalanceUsd(net), "-$100.00");
    assert.equal(customerNetBalanceTone(net), "debt");
  });

  it("overpayment shows credit and is not zeroed", () => {
    const net = projectCustomerNetBalanceUsd({ openDebtUsd: 1700, availableCreditUsd: 0, applyUsd: 1800 });
    assert.equal(net, 100);
    assert.equal(formatCustomerNetBalanceUsd(net), "+$100.00");
    assert.equal(customerNetBalanceTone(net), "credit");
    assert.notEqual(formatCustomerNetBalanceUsd(net), "$0.00");
  });

  it("payment with no open debt becomes credit", () => {
    const net = projectCustomerNetBalanceUsd({ openDebtUsd: 0, availableCreditUsd: 0, applyUsd: 500 });
    assert.equal(formatCustomerNetBalanceUsd(net), "+$500.00");
    assert.equal(
      canSaveSurplusWithoutOrderAllocation({
        surplusAsCredit: true,
        surplusToCommission: false,
        unallocatedUsd: 500,
        customerOpenDebtUsd: 0,
      }),
      true,
    );
  });

  it("existing credit stays visible and grows with a new payment", () => {
    const net = projectCustomerNetBalanceUsd({ openDebtUsd: 0, availableCreditUsd: 80, applyUsd: 20 });
    assert.equal(formatCustomerNetBalanceUsd(net), "+$100.00");
  });

  it("credit-only and check-only amounts enter the live totals", () => {
    const creditOnly = aggregateLivePaymentFormKpis(
      [line({ id: "1", paymentMethod: "CREDIT", usdPaymentMethod: "CREDIT", usdAmount: 100 })],
      3.6,
    );
    assert.equal(creditOnly.credit.totalUsd, 100);
    assert.equal(creditOnly.totalPaymentUsd, 100);

    const checkOnly = aggregateLivePaymentFormKpis(
      [line({ id: "2", paymentMethod: "CHECK", usdPaymentMethod: "CHECK", usdAmount: 200 })],
      3.6,
    );
    assert.equal(checkOnly.checks.totalUsd, 200);
    assert.equal(checkOnly.totalPaymentUsd, 200);
  });

  it("combined methods sum to the intake total", () => {
    const lines = [
      line({ id: "c", paymentMethod: "CREDIT", usdPaymentMethod: "CREDIT", ilsPaymentMethod: "CREDIT", ilsAmount: 100 }),
      line({ id: "k", paymentMethod: "CHECK", usdPaymentMethod: "CHECK", ilsPaymentMethod: "CHECK", ilsAmount: 200 }),
      line({ id: "m", paymentMethod: "CASH", usdPaymentMethod: "CASH", ilsPaymentMethod: "CASH", ilsAmount: 300 }),
      line({
        id: "b",
        paymentMethod: "BANK_TRANSFER",
        usdPaymentMethod: "BANK_TRANSFER",
        ilsPaymentMethod: "BANK_TRANSFER",
        ilsAmount: 400,
        vatMode: "INCLUDING_VAT",
      }),
    ];
    const kpis = aggregateLivePaymentFormKpis(lines, 3.6);
    const totals = calculateTotals(lines, 3.6);
    assert.equal(kpis.credit.enteredIls, 100);
    assert.equal(kpis.checks.enteredIls, 200);
    assert.equal(kpis.cash.enteredIls, 300);
    assert.equal(kpis.bankTransfer.enteredIls, 400);
    assert.equal(kpis.totalPaymentUsd, totals.totalUsd);
    assert.ok(kpis.credit.totalUsd > 0);
    assert.ok(kpis.checks.totalUsd > 0);
    assert.ok(kpis.cash.totalUsd > 0);
    assert.ok(kpis.bankTransfer.totalUsd > 0);
  });

  it("ILS bank transfer is compared in ILS before conversion", () => {
    const rate = 3.6;
    const debtUsd = Math.round((1700 / (rate * 1.18)) * 100) / 100;
    const debtIls = convertDebtUsdToIlsIncludingVat(debtUsd, rate);
    const payIls = Math.round((debtIls + 100) * 100) / 100;
    const over = detectSameCurrencyOverpayment({
      openDebtUsd: debtUsd,
      exchangeRate: rate,
      intents: [{ method: "BANK_TRANSFER", currency: "ILS", amountNative: payIls }],
    });
    assert.equal(over.comparedIn, "ILS");
    assert.equal(over.hasOverpayment, true);
    assert.equal(over.debtIls, debtIls);
    assert.equal(over.surplusIls, 100);
    assert.ok(over.overpaymentUsd > 0);
  });

  it("ILS cash is compared to net ILS debt, not mixed with dollars", () => {
    const rate = 3.6;
    const debtUsd = Math.round((1700 / rate) * 100) / 100;
    const debtIls = convertUsdToIlsNet(debtUsd, rate);
    const payIls = Math.round((debtIls + 100) * 100) / 100;
    const over = detectSameCurrencyOverpayment({
      openDebtUsd: debtUsd,
      exchangeRate: rate,
      intents: [{ method: "CASH", currency: "ILS", amountNative: payIls }],
    });
    assert.equal(over.comparedIn, "ILS");
    assert.equal(over.debtIls, debtIls);
    assert.equal(over.surplusIls, 100);
    assert.equal(over.hasOverpayment, true);
  });

  it("auto-match keeps FIFO and records overpayment instead of blocking", () => {
    const plan = planPaymentIntentAdjustments({
      orders: [order(1700)],
      intents: [{ method: "BANK_TRANSFER", currency: "USD", amountNative: 1800 }],
      customerOpenDebtUsd: 1700,
    });
    assert.equal(plan.ok, true);
    if (!plan.ok) return;
    assert.equal(plan.hasOverpayment, true);
    assert.equal(plan.closesDebtUsd, 1700);
    assert.equal(plan.overpaymentUsd, 100);
    assert.equal(plan.intents[0]?.amountNative, 1800);
  });

  it("auto-match includes credit and check intents", () => {
    const plan = planPaymentIntentAdjustments({
      orders: [order(1000)],
      intents: [
        { method: "CREDIT", currency: "ILS", amountNative: 100 },
        { method: "CHECK", currency: "ILS", amountNative: 200 },
        { method: "CASH", currency: "ILS", amountNative: 300 },
        { method: "BANK_TRANSFER", currency: "ILS", amountNative: 400 },
      ],
      exchangeRate: 3.6,
      customerOpenDebtUsd: 1000,
    });
    assert.equal(plan.ok, true);
    if (!plan.ok) return;
    assert.equal(plan.intents.length, 4);
    assert.ok(plan.intents.some((row) => row.method === "CREDIT" && row.amountNative === 100));
    assert.ok(plan.intents.some((row) => row.method === "CHECK" && row.amountNative === 200));
    assert.ok(plan.methodAllocation.some((row) => row.method === "CREDIT"));
    assert.ok(plan.methodAllocation.some((row) => row.method === "CHECK"));
  });

  it("cash-flow counts one FIFO intake once when siblings share paymentNumber", () => {
    const createdAt = new Date("2026-12-19T00:11:00+02:00");
    const primary = {
      id: "primary",
      paymentCode: "TR-P-000001",
      paymentNumber: 1,
      amountUsd: { toString: () => "10.1" },
      amountIls: null,
      paymentMethod: "CASH",
      usdPaymentMethod: "CASH",
      ilsPaymentMethod: null,
      exchangeRate: { toString: () => "3.6" },
      methodAllocations: [{ method: "CASH", currency: "USD", sourceAmount: { toString: () => "40.6" } }],
      paymentDate: createdAt,
      intakeDate: createdAt,
      createdAt,
    };
    const siblingA = {
      ...primary,
      id: "sib-a",
      paymentCode: null,
      amountUsd: { toString: () => "20.2" },
      methodAllocations: [],
    };
    const siblingB = {
      ...primary,
      id: "sib-b",
      paymentCode: null,
      amountUsd: { toString: () => "10.3" },
      methodAllocations: [],
    };
    assert.equal(computePaymentsTotalReceivedIls([primary, siblingA, siblingB]), 146.16);
    const daily = aggregateDailyIntakes([primary, siblingA, siblingB]);
    const day = [...daily.values()][0];
    assert.equal(day?.CASH_USD, 40.6);
  });

  it("editing a saved payment restores the debt that payment already closed", () => {
    const paidOrder = {
      ...order(60.6),
      dbPaidUsd: "40.60",
      dbRemainingUsd: "20.00",
      breakdown: [
        {
          method: "CASH",
          label: "מזומן",
          currency: "USD" as const,
          planned: 60.6,
          plannedUsd: 60.6,
          paid: 40.6,
          paidUsd: 40.6,
          remaining: 20,
          remainingUsd: 20,
        },
      ],
    };
    const restored = restoreIntakeOrdersForExistingCapture(
      [paidOrder],
      [{ orderId: "a", amountUsd: 40.6, method: "CASH" }],
    );
    assert.equal(restored[0]?.dbRemainingUsd, "60.60");
    assert.equal(restored[0]?.breakdown[0]?.remainingUsd, 60.6);
    const blocked = classifyMethodIntakeGate({
      orders: [paidOrder],
      includedOrderIds: null,
      enteredByBucket: [{ bucket: "CASH", label: "מזומן", enteredUsd: 50.6 }],
      totalPaymentUsd: 10,
    });
    assert.equal(blocked.kind, "METHOD_DEVIATION");
    const allowed = classifyMethodIntakeGate({
      orders: restored,
      includedOrderIds: null,
      enteredByBucket: [{ bucket: "CASH", label: "מזומן", enteredUsd: 50.6 }],
      totalPaymentUsd: 50.6,
    });
    assert.notEqual(allowed.kind, "METHOD_DEVIATION");
  });

  it("after save, the unchanged form does not apply the payment twice", () => {
    const applyUsd = computePaymentIntakeApplyUsd({
      isExistingPayment: true,
      formTotalUsd: 2,
      savedBaselineTotalUsd: 2,
    });
    assert.equal(applyUsd, 0);
    const net = projectCustomerNetBalanceUsd({
      openDebtUsd: 0,
      availableCreditUsd: 7,
      applyUsd,
    });
    assert.equal(formatCustomerNetBalanceUsd(net), "+$7.00");
    const doubled = projectCustomerNetBalanceUsd({
      openDebtUsd: 0,
      availableCreditUsd: 7,
      applyUsd: 2,
    });
    assert.equal(formatCustomerNetBalanceUsd(doubled), "+$9.00");
  });

  it("reloading a saved credit or check payment keeps that method", () => {
    const creditLines = parsePaymentLinesFromNotes(
      "#1 | USD $2.00 · CREDIT | usdBase=$2.00 usdVat=$0.00 | vatMode=INCLUDING_VAT",
    );
    assert.equal(creditLines.length, 1);
    assert.equal(linePaymentMethod(normalizePaymentLine(creditLines[0]!)), "CREDIT");

    const checkLines = parsePaymentLinesFromNotes(
      "#1 | USD $3.00 · CHECK | usdBase=$3.00 usdVat=$0.00 | vatMode=INCLUDING_VAT",
    );
    assert.equal(linePaymentMethod(normalizePaymentLine(checkLines[0]!)), "CHECK");
  });

  it("ledger running balance counts a no-order credit receipt once", () => {
    const creditOnly: LedgerPaymentBatchRow[] = [
      {
        id: "receipt",
        paymentCode: "TR-P-000006",
        paymentNumber: 6,
        paymentDate: new Date("2026-12-19"),
        orderId: null,
        amountUsd: 25,
        amountIls: null,
        exchangeRate: 3.6,
        paymentMethod: "CASH",
        usdPaymentMethod: "CASH",
        ilsPaymentMethod: "CASH",
        notes: null,
        status: "ACTIVE",
        businessType: "STANDARD",
      },
      {
        id: "credit",
        paymentCode: null,
        paymentNumber: 6,
        paymentDate: new Date("2026-12-19"),
        orderId: null,
        amountUsd: 25,
        amountIls: null,
        exchangeRate: 3.6,
        paymentMethod: "CASH",
        usdPaymentMethod: "CASH",
        ilsPaymentMethod: "CASH",
        notes: null,
        status: "ACTIVE",
        businessType: "CUSTOMER_CREDIT",
      },
    ];
    assert.equal(ledgerCaptureRunningPaymentUsd(creditOnly), 25);

    const overpayAgainstDebt: LedgerPaymentBatchRow[] = [
      {
        id: "allocated",
        paymentCode: "TR-P-000007",
        paymentNumber: 7,
        paymentDate: new Date("2026-12-19"),
        orderId: "order-1",
        amountUsd: 400.19,
        amountIls: 1800,
        exchangeRate: 3.6,
        paymentMethod: "BANK_TRANSFER",
        usdPaymentMethod: null,
        ilsPaymentMethod: "BANK_TRANSFER",
        notes: null,
        status: "ACTIVE",
        businessType: "STANDARD",
      },
      {
        id: "surplus",
        paymentCode: null,
        paymentNumber: 7,
        paymentDate: new Date("2026-12-19"),
        orderId: null,
        amountUsd: 23.54,
        amountIls: null,
        exchangeRate: 3.6,
        paymentMethod: "BANK_TRANSFER",
        usdPaymentMethod: null,
        ilsPaymentMethod: "BANK_TRANSFER",
        notes: null,
        status: "ACTIVE",
        businessType: "CUSTOMER_CREDIT",
      },
    ];
    assert.equal(ledgerCaptureRunningPaymentUsd(overpayAgainstDebt), 423.73);
  });

  it("balances payments count a no-order credit receipt once", () => {
    assert.equal(
      customerActualPaymentsReceivedUsd({
        debtPaymentsUsd: 25,
        availableCreditUsd: 25,
        creditOnlyReceiptUsd: 25,
      }),
      25,
    );
    assert.equal(
      customerActualPaymentsReceivedUsd({
        debtPaymentsUsd: 400.19,
        availableCreditUsd: 23.54,
        creditOnlyReceiptUsd: 0,
      }),
      423.73,
    );
  });
});
