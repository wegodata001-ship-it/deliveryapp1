import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  coercePaymentLineToIlsOnly,
  createDefaultPaymentLine,
  derivePaymentAmountSlots,
  paymentMethodRequiresIlsOnly,
  paymentSlotsToAmounts,
} from "@/lib/payment-updated";

describe("Credit and check payment lines stay in shekels", () => {
  it("marks credit and check as shekel-only", () => {
    assert.equal(paymentMethodRequiresIlsOnly("CREDIT"), true);
    assert.equal(paymentMethodRequiresIlsOnly("CREDIT_CARD"), true);
    assert.equal(paymentMethodRequiresIlsOnly("CHECK"), true);
    assert.equal(paymentMethodRequiresIlsOnly("CASH"), false);
    assert.equal(paymentMethodRequiresIlsOnly("BANK_TRANSFER"), false);
  });

  it("shows the shekel slot first when credit has no dollar amount", () => {
    const line = {
      ...createDefaultPaymentLine("p1"),
      paymentMethod: "CREDIT",
      usdPaymentMethod: "CREDIT",
      ilsPaymentMethod: "CREDIT",
      ilsAmount: 150,
    };
    const [slot1, slot2] = derivePaymentAmountSlots(line);
    assert.equal(slot1.currency, "ILS");
    assert.equal(slot1.amount, 150);
    assert.equal(slot2.currency, "ILS");
    assert.equal(slot2.amount, "");
  });

  it("converts a dollar credit amount to shekels by the intake rate", () => {
    const line = {
      ...createDefaultPaymentLine("p2"),
      paymentMethod: "CREDIT",
      usdPaymentMethod: "CREDIT",
      ilsPaymentMethod: "CREDIT",
      usdAmount: 100,
      ilsAmount: 50,
    };
    const coerced = coercePaymentLineToIlsOnly(line, 3.5);
    assert.equal(coerced.usdAmount, "");
    assert.equal(coerced.ilsAmount, 400);
  });

  it("keeps cash on the dollar and shekel slots", () => {
    const line = {
      ...createDefaultPaymentLine("p3"),
      usdAmount: 20,
      ilsAmount: 70,
    };
    const [slot1, slot2] = derivePaymentAmountSlots(line);
    assert.equal(slot1.currency, "USD");
    assert.equal(slot1.amount, 20);
    assert.equal(slot2.currency, "ILS");
    assert.equal(slot2.amount, 70);
    assert.deepEqual(paymentSlotsToAmounts(slot1, slot2), { usdAmount: 20, ilsAmount: 70 });
  });
});
