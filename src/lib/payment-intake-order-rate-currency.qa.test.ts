import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  paymentIntakeOrderRateGate,
  paymentLinesHaveIlsAmount,
} from "@/lib/payment-intake-order-rate-match";

const order350 = { id: "ord-154-0009", orderNumber: "TR-154-0009", rate: "3.5000" };
const order370 = { id: "ord-370", orderNumber: "TR-154-0010", rate: "3.7000" };

describe("currency-based exchange rate validation", () => {
  it("TEST 01: USD payment with different rates is not blocked", () => {
    assert.equal(paymentLinesHaveIlsAmount([{ usdAmount: 100, ilsAmount: 0 }]), false);
    const gate = paymentIntakeOrderRateGate({
      paymentRate: 3.6,
      orders: [order350],
      allocatedOrderIds: ["ord-154-0009"],
      hasIlsPayment: false,
    });
    assert.equal(gate.ok, true);
  });

  it("TEST 02: USD payment with matching rates is not blocked", () => {
    const gate = paymentIntakeOrderRateGate({
      paymentRate: 3.5,
      orders: [order350],
      allocatedOrderIds: ["ord-154-0009"],
      hasIlsPayment: false,
    });
    assert.equal(gate.ok, true);
  });

  it("TEST 03: ILS payment with different rates is blocked", () => {
    assert.equal(paymentLinesHaveIlsAmount([{ usdAmount: 0, ilsAmount: 100 }]), true);
    const gate = paymentIntakeOrderRateGate({
      paymentRate: 3.6,
      orders: [order350],
      allocatedOrderIds: ["ord-154-0009"],
      hasIlsPayment: true,
    });
    assert.equal(gate.ok, false);
    if (gate.ok) return;
    assert.match(gate.error, /לא ניתן לבצע תשלום בשקלים/);
  });

  it("TEST 04: ILS payment with matching rates can continue", () => {
    const gate = paymentIntakeOrderRateGate({
      paymentRate: 3.5,
      orders: [order350],
      allocatedOrderIds: ["ord-154-0009"],
      hasIlsPayment: true,
    });
    assert.equal(gate.ok, true);
  });

  it("TEST 05: mixed USD and ILS with different rates is blocked for the ILS component", () => {
    assert.equal(paymentLinesHaveIlsAmount([{ usdAmount: 100, ilsAmount: 500 }]), true);
    const gate = paymentIntakeOrderRateGate({
      paymentRate: 3.6,
      orders: [order350],
      allocatedOrderIds: ["ord-154-0009"],
      hasIlsPayment: true,
    });
    assert.equal(gate.ok, false);
  });

  it("TEST 06: removing the ILS component from a mixed payment clears the rate block", () => {
    assert.equal(paymentLinesHaveIlsAmount([{ usdAmount: 100, ilsAmount: 0 }]), false);
    const gate = paymentIntakeOrderRateGate({
      paymentRate: 3.6,
      orders: [order350],
      allocatedOrderIds: ["ord-154-0009"],
      hasIlsPayment: paymentLinesHaveIlsAmount([{ usdAmount: 100, ilsAmount: 0 }]),
    });
    assert.equal(gate.ok, true);
  });

  it("TEST 07: full USD payment across orders with different rates is not blocked", () => {
    const gate = paymentIntakeOrderRateGate({
      paymentRate: 3.6,
      orders: [order350, order370],
      allocatedOrderIds: ["ord-154-0009", "ord-370"],
      hasIlsPayment: false,
    });
    assert.equal(gate.ok, true);
  });

  it("TEST 08: USD overpayment with a different rate is not blocked by the rate gate", () => {
    const gate = paymentIntakeOrderRateGate({
      paymentRate: 3.6,
      orders: [order350],
      allocatedOrderIds: ["ord-154-0009"],
      hasIlsPayment: false,
    });
    assert.equal(gate.ok, true);
  });

  it("TEST 09: server save blocks an ILS payment when rates differ", () => {
    const save = readFileSync("src/app/admin/payments-updated/actions.ts", "utf8");
    const saveFn = save.slice(save.indexOf("export async function savePaymentUpdatedAction"));
    assert.equal(saveFn.includes("hasIlsPayment: paymentLinesHaveIlsAmount(form.payments ?? [])"), true);
    const gate = paymentIntakeOrderRateGate({
      paymentRate: 3.6,
      orders: [order350],
      allocatedOrderIds: ["ord-154-0009"],
      hasIlsPayment: paymentLinesHaveIlsAmount([{ ilsAmount: 100, usdAmount: "" }]),
    });
    assert.equal(gate.ok, false);
  });

  it("TEST 10: USD payment with a different rate does not rewrite the order rate", () => {
    const save = readFileSync("src/app/admin/payments-updated/actions.ts", "utf8");
    const saveFn = save.slice(save.indexOf("export async function savePaymentUpdatedAction"));
    assert.equal(saveFn.includes("applyOrderRateSplitPlanInTx"), false);
    assert.equal(saveFn.includes("usdRateUsed: rateN"), false);
    assert.equal(saveFn.includes("data: { usdRateUsed"), false);
    const gate = paymentIntakeOrderRateGate({
      paymentRate: 3.6,
      orders: [order350],
      allocatedOrderIds: ["ord-154-0009"],
      hasIlsPayment: false,
    });
    assert.equal(gate.ok, true);
    assert.equal(order350.rate, "3.5000");
  });

  it("detects ILS from entered amounts, not from payment method or an empty currency field", () => {
    assert.equal(paymentLinesHaveIlsAmount([{ usdAmount: 100, ilsAmount: "", currency: "ILS" }]), false);
    assert.equal(paymentLinesHaveIlsAmount([{ usdAmount: "", ilsAmount: "100", currency: "" }]), true);
    assert.equal(paymentLinesHaveIlsAmount([{ usdAmount: 100, ilsAmount: 0, ilsChecks: [{ amount: 50 }] }]), true);
  });
});
