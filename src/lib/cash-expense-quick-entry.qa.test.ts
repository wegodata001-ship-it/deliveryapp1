import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CASH_EXPENSE_DESCRIPTION_ERROR,
  resolveQuickCashExpenseAssignment,
  validateQuickCashExpenseAmount,
  validateQuickCashExpenseDescription,
} from "@/lib/cash-expense-quick-entry";
import {
  CASH_EXPENSE_AMOUNT_ERROR,
  resolveCreateCashMovement,
} from "@/lib/cash-control-movement";

describe("quick cash expense entry", () => {
  it("rejects an empty description", () => {
    assert.equal(validateQuickCashExpenseDescription("  "), CASH_EXPENSE_DESCRIPTION_ERROR);
    assert.equal(validateQuickCashExpenseDescription("דלק"), null);
  });

  it("rejects zero and keeps a signed negative amount", () => {
    assert.equal(validateQuickCashExpenseAmount("0"), CASH_EXPENSE_AMOUNT_ERROR);
    assert.equal(validateQuickCashExpenseAmount("-100"), null);
    const negative = resolveCreateCashMovement({ amount: "-100" });
    assert.equal(negative.ok, true);
    if (negative.ok) assert.equal(negative.amount, -100);
    const positive = resolveCreateCashMovement({ amount: "100" });
    assert.equal(positive.ok, true);
    if (positive.ok) assert.equal(positive.amount, 100);
  });

  it("assigns the current work country, cash drawer, and screen currency", () => {
    const turkey = resolveQuickCashExpenseAssignment({ urlCountry: "TURKEY" });
    assert.equal(turkey.ok, true);
    if (turkey.ok) {
      assert.equal(turkey.assignment.workCountry, "TR");
      assert.equal(turkey.assignment.currency, "ILS");
      assert.equal(turkey.assignment.paymentMethod, "CASH");
    }

    const chinaUsd = resolveQuickCashExpenseAssignment({
      urlCountry: "CHINA",
      urlCurrency: "USD",
    });
    assert.equal(chinaUsd.ok, true);
    if (chinaUsd.ok) {
      assert.equal(chinaUsd.assignment.workCountry, "CN");
      assert.equal(chinaUsd.assignment.currency, "USD");
      assert.equal(chinaUsd.assignment.paymentMethod, "CASH");
    }
  });

  it("refuses an unknown currency instead of guessing", () => {
    const bad = resolveQuickCashExpenseAssignment({
      urlCountry: "TURKEY",
      urlCurrency: "EUR",
    });
    assert.equal(bad.ok, false);
  });

  it("accepts work-country codes and refuses a missing country", () => {
    const fromTr = resolveQuickCashExpenseAssignment({ urlCountry: "TR" });
    assert.equal(fromTr.ok, true);
    if (fromTr.ok) assert.equal(fromTr.assignment.workCountry, "TR");

    const fromStored = resolveQuickCashExpenseAssignment({ storedCountry: "CHINA" });
    assert.equal(fromStored.ok, true);
    if (fromStored.ok) assert.equal(fromStored.assignment.workCountry, "CN");

    const missing = resolveQuickCashExpenseAssignment({});
    assert.equal(missing.ok, false);

    const unknownUrl = resolveQuickCashExpenseAssignment({
      urlCountry: "MARS",
      storedCountry: "TURKEY",
    });
    assert.equal(unknownUrl.ok, false);
  });
});
