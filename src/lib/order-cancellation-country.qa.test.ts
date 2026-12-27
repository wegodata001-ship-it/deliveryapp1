import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

describe("order cancellation country scope", () => {
  it("computes customer balance with the cancelled order country", () => {
    const src = readFileSync("src/lib/order-cancellation.ts", "utf8").replace(/\r\n/g, "\n");
    assert.equal(src.includes("getCustomerInternalBalanceUsd(row.customerId);"), false);
    assert.equal(src.includes("requireExplicitCountryScope(row.sourceCountry)"), true);
    assert.equal(src.includes("getCustomerInternalBalanceUsd(row.customerId, balanceScope)"), true);
  });

  it("order edit cancel reads the existing order country before balance", () => {
    const actions = readFileSync("src/app/admin/capture/actions.ts", "utf8").replace(/\r\n/g, "\n");
    assert.equal(actions.includes("getCustomerInternalBalanceUsd(customer.id);"), false);
    assert.equal(
      actions.includes("requireExplicitCountryScope(existing.sourceCountry).sourceCountry"),
      true,
    );
  });
});
