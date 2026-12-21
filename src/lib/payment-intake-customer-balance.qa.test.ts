import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  customerNetBalanceTone,
  formatCustomerNetBalanceUsd,
  projectCustomerNetBalanceUsd,
} from "@/lib/customer-account-balances-shared";
import { buildPaymentPreview } from "@/lib/payment-intake-preview";

function net(openDebtUsd: number, availableCreditUsd: number, applyUsd: number): number {
  return projectCustomerNetBalanceUsd({ openDebtUsd, availableCreditUsd, applyUsd });
}

describe("payment intake customer net balance", () => {
  it("debt 1000 paid 800 shows remaining debt -200", () => {
    const value = net(1000, 0, 800);
    assert.equal(value, -200);
    assert.equal(formatCustomerNetBalanceUsd(value), "-$200.00");
    assert.equal(customerNetBalanceTone(value), "debt");
  });

  it("debt 1000 paid 1000 is balanced", () => {
    const value = net(1000, 0, 1000);
    assert.equal(value, 0);
    assert.equal(formatCustomerNetBalanceUsd(value), "$0.00");
    assert.equal(customerNetBalanceTone(value), "balanced");
  });

  it("debt 1000 paid 1200 shows credit +200", () => {
    const value = net(1000, 0, 1200);
    assert.equal(value, 200);
    assert.equal(formatCustomerNetBalanceUsd(value), "+$200.00");
    assert.equal(customerNetBalanceTone(value), "credit");
  });

  it("no debt paid 500 shows credit +500", () => {
    const value = net(0, 0, 500);
    assert.equal(value, 500);
    assert.equal(formatCustomerNetBalanceUsd(value), "+$500.00");
    assert.equal(customerNetBalanceTone(value), "credit");
  });

  it("keeps prior credit and adds the new payment", () => {
    assert.equal(net(0, 100, 50), 150);
    assert.equal(formatCustomerNetBalanceUsd(net(0, 100, 50)), "+$150.00");
  });

  it("offsets prior credit against debt before the payment", () => {
    assert.equal(net(1000, 200, 100), -700);
    assert.equal(net(1000, 200, 1000), 200);
  });

  it("reducing an existing payment restores debt instead of hiding credit", () => {
    assert.equal(net(0, 500, -100), 400);
    assert.equal(net(100, 0, -50), -150);
  });

  it("does not clamp the displayed net to zero on overpayment", () => {
    const preview = buildPaymentPreview({
      financialState: { openDebtUsd: 1000, availableCreditUsd: 0, commissionBalanceUsd: 0 },
      draftPaymentUsd: 1200,
    });
    assert.equal(preview.remainingDebt, 0);
    assert.equal(preview.projectedCredit, 200);
    assert.equal(net(1000, 0, 1200), 200);
    assert.notEqual(formatCustomerNetBalanceUsd(net(1000, 0, 1200)), "$0.00");
  });
});
