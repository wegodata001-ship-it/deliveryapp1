import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Prisma } from "@prisma/client";
import { newOrderFinanceDefaults } from "@/lib/new-order-finance-defaults";
import type { SerializedFinancial } from "@/lib/financial-settings.shared";

const settings: SerializedFinancial = {
  baseDollarRate: "3.5000",
  dollarFee: "0.1000",
  finalDollarRate: "3.6000",
  defaultCommissionPercent: "2.0000",
  source: "MANUAL",
  updatedAt: null,
  updatedByName: null,
};

describe("new order finance defaults", () => {
  it("keeps rate-cost income and percent commission as separate components", () => {
    const row = newOrderFinanceDefaults(settings, new Prisma.Decimal("100"));
    assert.ok(row);
    assert.equal(row.commissionPercent.toFixed(4), "2.0000");
    assert.equal(row.commissionUsd.toFixed(4), "2.0000");
    assert.equal(row.totalUsd.toFixed(4), "102.0000");
    assert.equal(row.snapshotBaseDollarRate.toFixed(4), "3.5000");
    assert.equal(row.snapshotDollarFee.toFixed(4), "0.1000");
    assert.equal(row.snapshotFinalDollarRate.toFixed(4), "3.6000");
    assert.equal(row.exchangeRate.toFixed(4), "3.6000");
    assert.equal(row.amountIls.toFixed(2), "360.00");
    assert.equal(row.commissionIls.toFixed(2), "7.20");
  });
});
