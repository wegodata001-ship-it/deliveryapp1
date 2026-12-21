import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BALANCE_COLORS,
  balanceAmountClass,
  balanceColor,
  balanceColorFromDisplayedAmount,
  balanceColorFromDisplayedText,
  balanceToneFromBooks,
  balanceToneFromBusinessSigned,
  balanceToneFromDisplayedAmount,
  balanceToneFromNetBalance,
  balanceToneFromOpenRemaining,
  balanceToneFromDisplayedText,
  balanceToneFromTurkeyDue,
  parseDisplayedBalanceAmount,
} from "@/lib/balance-color";
import {
  buildCustomerFinancialState,
  customerNetBalanceTone,
  formatCustomerNetBalanceUsd,
} from "@/lib/customer-account-balances-shared";
import { formatCustomerBalanceDisplay } from "@/lib/customer-balance";

describe("balance color standard", () => {
  it("uses the three standard colors", () => {
    assert.equal(BALANCE_COLORS.credit, "#16A34A");
    assert.equal(BALANCE_COLORS.debt, "#DC2626");
    assert.equal(BALANCE_COLORS.balanced, "#2563EB");
    assert.equal(balanceColor("credit"), "#16A34A");
    assert.equal(balanceColor("debt"), "#DC2626");
    assert.equal(balanceColor("balanced"), "#2563EB");
  });

  it("colors a displayed signed balance by its numeric value", () => {
    assert.equal(balanceToneFromDisplayedAmount(25), "credit");
    assert.equal(balanceToneFromDisplayedAmount(-85), "debt");
    assert.equal(balanceToneFromDisplayedAmount(0), "balanced");
    assert.equal(balanceColorFromDisplayedAmount(25), "#16A34A");
    assert.equal(balanceColorFromDisplayedAmount(-85), "#DC2626");
    assert.equal(balanceColorFromDisplayedAmount(0), "#2563EB");
    assert.equal(parseDisplayedBalanceAmount("+$25.00"), 25);
    assert.equal(parseDisplayedBalanceAmount("-$85.00"), -85);
    assert.equal(parseDisplayedBalanceAmount("$0.00"), 0);
    assert.equal(parseDisplayedBalanceAmount("($40.00)"), -40);
    assert.equal(parseDisplayedBalanceAmount("₪ 1,234.56"), 1234.56);
  });

  it("colors displayed text by sign convention without flipping the shown amount", () => {
    assert.equal(balanceToneFromDisplayedText("-$85.00", "net"), "debt");
    assert.equal(balanceToneFromDisplayedText("+$25.00", "net"), "credit");
    assert.equal(balanceToneFromDisplayedText("$0.00", "net"), "balanced");
    assert.equal(balanceColorFromDisplayedText("-$85.00", "net"), "#DC2626");
    assert.equal(balanceToneFromDisplayedText("$ 8.50", "businessSigned"), "debt");
    assert.equal(balanceToneFromDisplayedText("$ -270.83", "businessSigned"), "credit");
    assert.equal(balanceToneFromDisplayedText("($ 40.00)", "businessSigned"), "credit");
    assert.equal(balanceToneFromDisplayedText("$ 15.00", "openRemaining"), "debt");
    assert.equal(balanceToneFromDisplayedText("$ 0.00", "openRemaining"), "balanced");
  });

  it("colors business-signed balances by debt, credit, and zero", () => {
    assert.equal(balanceToneFromBusinessSigned(120.5), "debt");
    assert.equal(balanceToneFromBusinessSigned(-40), "credit");
    assert.equal(balanceToneFromBusinessSigned(0), "balanced");
    assert.equal(balanceToneFromBusinessSigned(0.004), "balanced");
  });

  it("colors SSOT net balance by the displayed signed value", () => {
    assert.equal(balanceToneFromNetBalance(-120.5), "debt");
    assert.equal(balanceToneFromNetBalance(40), "credit");
    assert.equal(balanceToneFromNetBalance(0), "balanced");
    assert.equal(customerNetBalanceTone(-120.5), "debt");
    assert.equal(customerNetBalanceTone(40), "credit");
  });

  it("shows the same customer balance in the same color across display conventions", () => {
    const debt = buildCustomerFinancialState({ openDebtUsd: 85, availableCreditUsd: 0 });
    const credit = buildCustomerFinancialState({ openDebtUsd: 0, availableCreditUsd: 25 });
    const even = buildCustomerFinancialState({ openDebtUsd: 0, availableCreditUsd: 0 });

    assert.equal(balanceToneFromBooks(85, 0), "debt");
    assert.equal(balanceToneFromBusinessSigned(debt.displaySignedUsd), "debt");
    assert.equal(balanceToneFromNetBalance(-85), "debt");
    assert.equal(formatCustomerBalanceDisplay(debt.displaySignedUsd, "USD").kind, "debt");

    assert.equal(balanceToneFromBooks(0, 25), "credit");
    assert.equal(balanceToneFromBusinessSigned(credit.displaySignedUsd), "credit");
    assert.equal(balanceToneFromNetBalance(25), "credit");
    assert.equal(formatCustomerBalanceDisplay(credit.displaySignedUsd, "USD").kind, "credit");

    assert.equal(balanceToneFromBooks(0, 0), "balanced");
    assert.equal(balanceToneFromBusinessSigned(even.displaySignedUsd), "balanced");
    assert.equal(balanceToneFromNetBalance(0), "balanced");
  });

  it("keeps the existing plus and minus display", () => {
    assert.equal(formatCustomerNetBalanceUsd(-85), "-$85.00");
    assert.equal(formatCustomerNetBalanceUsd(25), "+$25.00");
    assert.equal(formatCustomerNetBalanceUsd(0), "$0.00");
  });

  it("colors open order remaining and turkey settlement by meaning", () => {
    assert.equal(balanceToneFromOpenRemaining(15), "debt");
    assert.equal(balanceToneFromOpenRemaining(0), "balanced");
    assert.equal(balanceToneFromTurkeyDue(300), "debt");
    assert.equal(balanceToneFromTurkeyDue(-50), "credit");
    assert.equal(balanceToneFromTurkeyDue(0), "balanced");
    assert.equal(balanceAmountClass("debt"), "wego-balance wego-balance--debt");
  });
});
