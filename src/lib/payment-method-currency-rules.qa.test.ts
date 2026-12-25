import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  firstUsdCreditOrCheckLineError,
  paymentMethodAllowedForCurrency,
  paymentMethodCurrencyError,
  USD_CREDIT_OR_CHECK_ERROR,
} from "@/lib/payment-method-currency-rules";

describe("payment method currency rules", () => {
  it("allows dollar cash and dollar bank transfer", () => {
    assert.equal(paymentMethodAllowedForCurrency("CASH", "USD"), true);
    assert.equal(paymentMethodAllowedForCurrency("BANK_TRANSFER", "USD"), true);
  });

  it("blocks dollar credit and dollar checks", () => {
    assert.equal(paymentMethodAllowedForCurrency("CREDIT", "USD"), false);
    assert.equal(paymentMethodAllowedForCurrency("CREDIT_CARD", "USD"), false);
    assert.equal(paymentMethodAllowedForCurrency("CHECK", "USD"), false);
    assert.equal(paymentMethodCurrencyError("CHECK", "USD"), USD_CREDIT_OR_CHECK_ERROR);
  });

  it("keeps shekel credit and shekel checks", () => {
    assert.equal(paymentMethodAllowedForCurrency("CREDIT", "ILS"), true);
    assert.equal(paymentMethodAllowedForCurrency("CHECK", "ILS"), true);
  });

  it("rejects a captured dollar credit or check line", () => {
    assert.equal(
      firstUsdCreditOrCheckLineError([{ paymentMethod: "CREDIT", usdPaymentMethod: "CREDIT", usdAmount: 102 }]),
      USD_CREDIT_OR_CHECK_ERROR,
    );
    assert.equal(
      firstUsdCreditOrCheckLineError([{ paymentMethod: "CASH", usdPaymentMethod: "CASH", usdAmount: 50 }]),
      null,
    );
  });

  it("does not treat a converted shekel credit or check as a dollar payment", () => {
    assert.equal(
      firstUsdCreditOrCheckLineError([
        { paymentMethod: "CREDIT", usdPaymentMethod: "CREDIT", usdAmount: "" },
        { paymentMethod: "CHECK", usdPaymentMethod: "CHECK", usdAmount: 0 },
      ]),
      null,
    );
    assert.equal(
      firstUsdCreditOrCheckLineError([
        { paymentMethod: "CASH", usdPaymentMethod: "CASH", usdAmount: 1000 },
        { paymentMethod: "CREDIT", usdPaymentMethod: "CREDIT", usdAmount: "" },
      ]),
      null,
    );
  });
});
