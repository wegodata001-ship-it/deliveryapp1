import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  allocatedOrderIdsForRateCheck,
  formatPaymentOrderRateMismatchMessage,
  paymentIntakeOrderRateGate,
  paymentLinesHaveIlsAmount,
} from "@/lib/payment-intake-order-rate-match";

const order350 = { id: "ord-350", orderNumber: "TR-154-0008", rate: "3.5000" };
const order370 = { id: "ord-370", orderNumber: "TR-154-0009", rate: "3.7000" };

describe("payment intake order rate match", () => {
  it("blocks TR-154-0008 when the order rate is 3.5000 and the payment rate is 3.7000", () => {
    const gate = paymentIntakeOrderRateGate({
      paymentRate: 3.7,
      orders: [order350],
      allocatedOrderIds: ["ord-350"],
      hasIlsPayment: true,
    });
    assert.equal(gate.ok, false);
    if (gate.ok) return;
    assert.equal(
      gate.error,
      [
        "לא ניתן לבצע קליטת תשלום",
        "לא ניתן לבצע תשלום בשקלים מכיוון ששער הדולר בהזמנה אינו תואם לשער הדולר בקליטת התשלום.",
        "שער ההזמנה 3.5000",
        "שער התשלום 3.7000",
        "יש להיכנס להזמנה ולעדכן את השער לפני ביצוע התשלום.",
        "מעבר להזמנה TR-154-0008",
      ].join("\n"),
    );
  });

  it("allows save when the payment rate equals the paid order rate", () => {
    const gate = paymentIntakeOrderRateGate({
      paymentRate: "3.5000",
      orders: [order350],
      allocatedOrderIds: ["ord-350"],
      hasIlsPayment: true,
    });
    assert.equal(gate.ok, true);
  });

  it("allows a no-order credit receipt when no order is allocated", () => {
    const gate = paymentIntakeOrderRateGate({
      paymentRate: 3.7,
      orders: [order350],
      allocatedOrderIds: [],
      hasIlsPayment: true,
    });
    assert.equal(gate.ok, true);
  });

  it("checks every allocated order separately", () => {
    const gate = paymentIntakeOrderRateGate({
      paymentRate: 3.7,
      orders: [order350, order370],
      allocatedOrderIds: ["ord-350", "ord-370"],
      hasIlsPayment: true,
    });
    assert.equal(gate.ok, false);
    if (gate.ok) return;
    assert.deepEqual(
      gate.mismatches.map((row) => row.orderNumber),
      ["TR-154-0008"],
    );
    assert.match(gate.error, /TR-154-0008/);
    assert.equal(gate.error.includes("TR-154-0009"), false);
  });

  it("does not treat an unpaid mismatched order as a block when it received no allocation", () => {
    const allocated = allocatedOrderIdsForRateCheck([
      { orderId: "ord-370", amountUsd: 40 },
      { orderId: "ord-350", amountUsd: 0 },
    ]);
    const gate = paymentIntakeOrderRateGate({
      paymentRate: 3.7,
      orders: [order350, order370],
      allocatedOrderIds: allocated,
      hasIlsPayment: true,
    });
    assert.deepEqual(allocated, ["ord-370"]);
    assert.equal(gate.ok, true);
  });

  it("blocks a missing order rate instead of guessing", () => {
    const gate = paymentIntakeOrderRateGate({
      paymentRate: 3.5,
      orders: [{ id: "ord-missing", orderNumber: "TR-1", rate: "—" }],
      allocatedOrderIds: ["ord-missing"],
      hasIlsPayment: true,
    });
    assert.equal(gate.ok, false);
    if (gate.ok) return;
    assert.equal(gate.mismatches[0]?.orderRate, "—");
  });

  it("formats a multi-order message with one block per mismatched order", () => {
    const message = formatPaymentOrderRateMismatchMessage([
      { orderId: "a", orderNumber: "TR-1", orderRate: "3.5000", paymentRate: "3.7000" },
      { orderId: "b", orderNumber: "TR-2", orderRate: "3.6000", paymentRate: "3.7000" },
    ]);
    assert.match(message, /מעבר להזמנה TR-1/);
    assert.match(message, /מעבר להזמנה TR-2/);
    assert.match(message, /שער ההזמנה 3.6000/);
  });

  it("wires the save API, payment screen, and credit application to the same gate", () => {
    const save = readFileSync("src/app/admin/payments-updated/actions.ts", "utf8");
    const modal = readFileSync("src/components/admin/PaymentModalUpdated.tsx", "utf8");
    const route = readFileSync("src/app/api/payment-intake/save/route.ts", "utf8");
    const saveFn = save.slice(save.indexOf("export async function savePaymentUpdatedAction"));
    const creditFn = save.slice(save.indexOf("export async function applyCustomerCreditToOpenOrdersAction"));
    assert.equal(saveFn.includes("paymentIntakeOrderRateGate"), true);
    assert.equal(saveFn.includes("paymentLinesHaveIlsAmount"), true);
    assert.equal(creditFn.includes("paymentIntakeOrderRateGate"), true);
    assert.equal(modal.includes("paymentIntakeOrderRateGate"), true);
    assert.equal(modal.includes("paymentLinesHaveIlsAmount"), true);
    assert.equal(modal.includes("PaymentIntakeOrderRateMismatchNotice"), true);
    assert.equal(modal.includes("openOrderForEdit"), true);
    assert.equal(route.includes("savePaymentUpdatedAction"), true);
    assert.equal(saveFn.includes("applyOrderRateSplitPlanInTx"), false);
    assert.equal(saveFn.includes("usdRateUsed: rateN"), false);
    assert.equal(saveFn.includes("data: { usdRateUsed"), false);
  });

  it("does not block a USD-only payment when the rates differ", () => {
    assert.equal(paymentLinesHaveIlsAmount([{ usdAmount: 100, ilsAmount: 0 }]), false);
    const gate = paymentIntakeOrderRateGate({
      paymentRate: 3.6,
      orders: [{ id: "ord-154-0009", orderNumber: "TR-154-0009", rate: "3.5000" }],
      allocatedOrderIds: ["ord-154-0009"],
      hasIlsPayment: false,
    });
    assert.equal(gate.ok, true);
  });

  it("blocks an ILS payment when the rates differ", () => {
    assert.equal(paymentLinesHaveIlsAmount([{ usdAmount: 0, ilsAmount: 100 }]), true);
    const gate = paymentIntakeOrderRateGate({
      paymentRate: 3.6,
      orders: [{ id: "ord-154-0009", orderNumber: "TR-154-0009", rate: "3.5000" }],
      allocatedOrderIds: ["ord-154-0009"],
      hasIlsPayment: true,
    });
    assert.equal(gate.ok, false);
  });
});
