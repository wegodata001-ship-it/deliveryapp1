/**
 * Permanent overpayment regression matrix.
 * Detection uses collectible debt vs net USD payment, independent of method or currency.
 * ILS bank, credit, and check still compare in ILS before conversion.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  formatCustomerNetBalanceUsd,
  projectCustomerNetBalanceUsd,
} from "@/lib/customer-account-balances-shared";
import { detectSameCurrencyOverpayment } from "@/lib/payment-intake-same-currency";
import {
  collectibleDebtFromIntakeSnapshot,
  resolvePaymentPreviewCollectibleDebt,
} from "@/lib/payment-intake-preview";
import { paymentIntakeOrderRateGate } from "@/lib/payment-intake-order-rate-match";
import { intentsFromDraftPaymentLines } from "@/lib/payment-method-payment-intent";
import {
  computePaymentOverpayment,
  paymentIntakeRequiresOverpaymentApproval,
} from "@/lib/payment-overpayment";
import {
  calculateTotals,
  createDefaultPaymentLine,
  DEFAULT_VAT_RATE,
  type PaymentLine,
  type PaymentLineMethod,
} from "@/lib/payment-updated";
import { convertDebtUsdToIlsIncludingVat, convertUsdToIlsNet } from "@/lib/usd-balance-ils-vat";
import { ORDER_DEBT_EPS } from "@/lib/order-remaining-debt";

const DEBT = 1212;
const ORDER_RATE = 3.5;
const INTAKE_RATE = 3.7;
const OPEN_ORDER = {
  orderStatus: "OPEN",
  dbRemainingUsd: "1212.00",
  totalAmountUsd: "1212.00",
  dbPaidUsd: "0",
};
const OPEN_ORDER_ID = "ord-154-0010";
const OPEN_ORDER_RATE = { id: OPEN_ORDER_ID, orderNumber: "TR-154-0010", rate: "3.5000" };

type MethodCase = {
  name: string;
  method: PaymentLineMethod;
  currency: "USD" | "ILS";
  vatMode: "EXEMPT" | "INCLUDING_VAT";
};

const METHODS: MethodCase[] = [
  { name: "cash USD", method: "CASH", currency: "USD", vatMode: "EXEMPT" },
  { name: "cash ILS", method: "CASH", currency: "ILS", vatMode: "EXEMPT" },
  { name: "bank USD", method: "BANK_TRANSFER", currency: "USD", vatMode: "EXEMPT" },
  { name: "bank ILS", method: "BANK_TRANSFER", currency: "ILS", vatMode: "INCLUDING_VAT" },
  { name: "credit ILS", method: "CREDIT", currency: "ILS", vatMode: "INCLUDING_VAT" },
  { name: "check ILS", method: "CHECK", currency: "ILS", vatMode: "INCLUDING_VAT" },
];

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function ilsForUsd(usd: number, method: MethodCase, rate: number): number {
  return method.vatMode === "INCLUDING_VAT"
    ? convertDebtUsdToIlsIncludingVat(usd, rate)
    : convertUsdToIlsNet(usd, rate);
}

function lineFor(method: MethodCase, usd: number, rate: number, id: string): PaymentLine {
  const base = createDefaultPaymentLine(id);
  if (method.currency === "USD") {
    return {
      ...base,
      vatMode: method.vatMode,
      usdAmount: usd,
      ilsAmount: "",
      usdPaymentMethod: method.method,
      ilsPaymentMethod: method.method,
      paymentMethod: method.method,
    };
  }
  return {
    ...base,
    vatMode: method.vatMode,
    usdAmount: "",
    ilsAmount: ilsForUsd(usd, method, rate),
    usdPaymentMethod: method.method,
    ilsPaymentMethod: method.method,
    paymentMethod: method.method,
  };
}

function netUsd(lines: PaymentLine[], rate: number): number {
  return calculateTotals(lines, rate, DEFAULT_VAT_RATE).totalUsd;
}

function overpayState(openDebtUsd: number, incomingPaymentUsd: number) {
  const over = computePaymentOverpayment(openDebtUsd, incomingPaymentUsd);
  const net = projectCustomerNetBalanceUsd({
    openDebtUsd,
    availableCreditUsd: 0,
    applyUsd: incomingPaymentUsd,
  });
  return { over, net };
}

describe("overpayment method matrix", () => {
  it("OPEN remaining is collectible even when SSOT customer debt is 0", () => {
    const collectible = collectibleDebtFromIntakeSnapshot([OPEN_ORDER], 0);
    assert.equal(collectible, DEBT);
    assert.equal(
      resolvePaymentPreviewCollectibleDebt({
        customerOpenDebtUsd: 0,
        selectedOrdersRemainingUsd: DEBT,
        nonDebtOrdersRemainingUsd: DEBT,
        ssotLoaded: true,
      }),
      DEBT,
    );
  });

  for (const method of METHODS) {
    it(`${method.name} TEST A: partial payment keeps open debt`, () => {
      const lines = [lineFor(method, 800, ORDER_RATE, `${method.name}-a`)];
      const pay = netUsd(lines, ORDER_RATE);
      const { over, net } = overpayState(DEBT, pay);
      assert.equal(over.hasOverpayment, false);
      assert.ok(over.openDebtUsd - pay > ORDER_DEBT_EPS);
      assert.ok(net < -ORDER_DEBT_EPS);
      assert.equal(
        paymentIntakeRequiresOverpaymentApproval({ openDebtUsd: DEBT, incomingPaymentUsd: pay }),
        false,
      );
    });

    it(`${method.name} TEST B: exact payment is balanced`, () => {
      const lines = [lineFor(method, DEBT, ORDER_RATE, `${method.name}-b`)];
      const pay = netUsd(lines, ORDER_RATE);
      const { over, net } = overpayState(DEBT, pay);
      assert.equal(over.hasOverpayment, false);
      assert.ok(Math.abs(pay - DEBT) <= ORDER_DEBT_EPS);
      assert.ok(Math.abs(net) <= ORDER_DEBT_EPS);
      assert.equal(formatCustomerNetBalanceUsd(net), "$0.00");
    });

    it(`${method.name} TEST C: overpayment is detected and requires approval`, () => {
      const lines = [lineFor(method, 1400, ORDER_RATE, `${method.name}-c`)];
      const pay = netUsd(lines, ORDER_RATE);
      const { over, net } = overpayState(DEBT, pay);
      const same = detectSameCurrencyOverpayment({
        openDebtUsd: DEBT,
        intents: intentsFromDraftPaymentLines(lines),
        exchangeRate: ORDER_RATE,
      });
      assert.equal(over.hasOverpayment, true);
      assert.equal(same.hasOverpayment, true);
      assert.ok(over.overpaymentUsd > ORDER_DEBT_EPS);
      assert.ok(Math.abs(over.overpaymentUsd - same.overpaymentUsd) <= ORDER_DEBT_EPS);
      assert.ok(net > ORDER_DEBT_EPS);
      assert.equal(formatCustomerNetBalanceUsd(net).startsWith("+$"), true);
      assert.equal(
        paymentIntakeRequiresOverpaymentApproval({ openDebtUsd: DEBT, incomingPaymentUsd: pay }),
        true,
      );
    });

    it(`${method.name} TEST D: $0.01 follows approved financial precision`, () => {
      const tiny = overpayState(DEBT, round2(DEBT + 0.01));
      const aboveEps = overpayState(DEBT, round2(DEBT + 0.03));
      assert.equal(tiny.over.hasOverpayment, false);
      assert.equal(aboveEps.over.hasOverpayment, true);
      assert.equal(aboveEps.over.overpaymentUsd, 0.03);
    });

    it(`${method.name} TEST E: cancelling surplus approval does not authorize save`, () => {
      const lines = [lineFor(method, 1400, ORDER_RATE, `${method.name}-e`)];
      const pay = netUsd(lines, ORDER_RATE);
      assert.equal(
        paymentIntakeRequiresOverpaymentApproval({
          openDebtUsd: DEBT,
          incomingPaymentUsd: pay,
          surplusDisposition: null,
        }),
        true,
      );
      assert.equal(
        paymentIntakeRequiresOverpaymentApproval({
          openDebtUsd: DEBT,
          incomingPaymentUsd: pay,
          surplusDisposition: "credit",
        }),
        false,
      );
    });

    it(`${method.name} TEST F: switching onto this method still detects surplus`, () => {
      const lines = [lineFor(method, 1400, ORDER_RATE, `${method.name}-f`)];
      const pay = netUsd(lines, ORDER_RATE);
      assert.equal(computePaymentOverpayment(DEBT, pay).hasOverpayment, true);
    });

    it(`${method.name} TEST G: remaining debt after a prior payment still detects surplus`, () => {
      const remaining = 412;
      const lines = [lineFor(method, 500, ORDER_RATE, `${method.name}-g`)];
      const pay = netUsd(lines, ORDER_RATE);
      const over = computePaymentOverpayment(remaining, pay);
      assert.equal(over.hasOverpayment, true);
      assert.ok(Math.abs(over.overpaymentUsd - (pay - remaining)) <= ORDER_DEBT_EPS);
    });
  }

  it("combined cash USD and bank ILS detect the combined surplus", () => {
    const lines: PaymentLine[] = [
      lineFor(METHODS[0]!, 600, ORDER_RATE, "combo-usd"),
      lineFor(METHODS[3]!, 700, ORDER_RATE, "combo-ils"),
    ];
    const pay = netUsd(lines, ORDER_RATE);
    const over = computePaymentOverpayment(DEBT, pay);
    assert.ok(Math.abs(pay - 1300) <= ORDER_DEBT_EPS);
    assert.equal(over.hasOverpayment, true);
    assert.ok(Math.abs(over.overpaymentUsd - 88) <= ORDER_DEBT_EPS);
  });

  it("TEST H: week-scoped collectible uses only the selected intake week", () => {
    const save = readFileSync("src/app/admin/payments-updated/actions.ts", "utf8");
    const modal = readFileSync("src/components/admin/PaymentModalUpdated.tsx", "utf8");
    assert.match(save, /weekCodeForOpenBalances: ordersSourceWeek/);
    assert.match(modal, /draftAppliesToSelectedWeek/);
    const week154 = collectibleDebtFromIntakeSnapshot([OPEN_ORDER], 0);
    const week155 = collectibleDebtFromIntakeSnapshot(
      [{ ...OPEN_ORDER, dbRemainingUsd: "500.00", totalAmountUsd: "500.00" }],
      0,
    );
    assert.equal(week154, 1212);
    assert.equal(week155, 500);
    assert.equal(computePaymentOverpayment(week154, 1400).overpaymentUsd, 188);
    assert.equal(computePaymentOverpayment(week155, 1400).overpaymentUsd, 900);
  });

  it("TEST I: ILS 6,000 at 3.7000 shows expected surplus and a rate block together", () => {
    const lines: PaymentLine[] = [
      {
        ...createDefaultPaymentLine("ils-6000"),
        vatMode: "INCLUDING_VAT",
        usdAmount: "",
        ilsAmount: 6000,
        usdPaymentMethod: "BANK_TRANSFER",
        ilsPaymentMethod: "BANK_TRANSFER",
        paymentMethod: "BANK_TRANSFER",
      },
    ];
    const pay = netUsd(lines, INTAKE_RATE);
    const over = computePaymentOverpayment(DEBT, pay);
    const same = detectSameCurrencyOverpayment({
      openDebtUsd: DEBT,
      intents: intentsFromDraftPaymentLines(lines),
      exchangeRate: INTAKE_RATE,
    });
    const gate = paymentIntakeOrderRateGate({
      paymentRate: INTAKE_RATE,
      orders: [OPEN_ORDER_RATE],
      allocatedOrderIds: [OPEN_ORDER_ID],
      hasIlsPayment: true,
    });
    assert.equal(pay, 1374.26);
    assert.equal(over.hasOverpayment, true);
    assert.equal(over.overpaymentUsd, 162.26);
    assert.equal(same.hasOverpayment, true);
    assert.ok(Math.abs(same.overpaymentUsd - 162.26) <= ORDER_DEBT_EPS);
    assert.equal(gate.ok, false);
    const net = projectCustomerNetBalanceUsd({
      openDebtUsd: DEBT,
      availableCreditUsd: 0,
      applyUsd: pay,
    });
    assert.equal(formatCustomerNetBalanceUsd(net), "+$162.26");
  });

  it("TEST J: USD payment with a different order rate is not blocked and still detects surplus", () => {
    const lines = [lineFor(METHODS[2]!, 1400, INTAKE_RATE, "usd-rate")];
    const pay = netUsd(lines, INTAKE_RATE);
    const gate = paymentIntakeOrderRateGate({
      paymentRate: INTAKE_RATE,
      orders: [OPEN_ORDER_RATE],
      allocatedOrderIds: [OPEN_ORDER_ID],
      hasIlsPayment: false,
    });
    assert.equal(pay, 1400);
    assert.equal(gate.ok, true);
    assert.equal(computePaymentOverpayment(DEBT, pay).overpaymentUsd, 188);
    assert.equal(
      paymentIntakeRequiresOverpaymentApproval({ openDebtUsd: DEBT, incomingPaymentUsd: pay }),
      true,
    );
  });

  it("scenario A: USD bank $1,400 against $1,212 is $188 overpayment", () => {
    const lines = [lineFor(METHODS[2]!, 1400, ORDER_RATE, "scenario-a")];
    const pay = netUsd(lines, ORDER_RATE);
    const over = computePaymentOverpayment(DEBT, pay);
    const net = projectCustomerNetBalanceUsd({
      openDebtUsd: DEBT,
      availableCreditUsd: 0,
      applyUsd: pay,
    });
    assert.equal(over.overpaymentUsd, 188);
    assert.equal(formatCustomerNetBalanceUsd(net), "+$188.00");
  });

  it("wires one overpayment gate, projected header, and return-to-payment without a DB write", () => {
    const modal = readFileSync("src/components/admin/PaymentModalUpdated.tsx", "utf8");
    const save = readFileSync("src/app/admin/payments-updated/actions.ts", "utf8");
    const overage = readFileSync("src/components/admin/CustomerPaymentOverageModal.tsx", "utf8");
    assert.match(modal, /paymentIntakeRequiresOverpaymentApproval/);
    assert.match(modal, /openInlineOverageModal\("new"\)/);
    assert.match(modal, /openInlineOverageModal\("close"\)/);
    assert.match(modal, /customerNetBalanceUsd > 0.01/);
    assert.match(modal, /onEditOrder=\{onOverageEditOrder\}/);
    assert.equal(modal.includes("openOrderForEdit(target.id)"), false);
    assert.match(modal, /orderRateMismatches.length > 0/);
    assert.match(save, /paymentIntakeRequiresOverpaymentApproval/);
    assert.match(overage, /זוהה תשלום יתר/);
    assert.match(overage, /חזרה לעריכת התשלום/);
    assert.match(overage, /הוסף לעמלות/);
    assert.match(overage, /השאר ביתרת זכות ללקוח/);
  });
});
