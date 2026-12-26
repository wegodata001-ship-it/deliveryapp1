import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { CountryScopeError } from "@/lib/country-data-scope";
import { calculateCustomerBalance } from "@/lib/customer-balance-calculator";
import { collectUniquePaymentLineChecks } from "@/lib/payment-checks";
import { attachSavedChecksToPaymentLines } from "@/lib/payment-entry-payload";
import { parsePaymentLinesFromNotes } from "@/lib/ledger-payment-detail";
import {
  PAYMENT_SAVE_FAILED_HE,
  paymentIntakeUserErrorMessage,
} from "@/lib/payment-intake-save-error";

describe("payment intake server error", () => {
  it("customer balance calculation requires an explicit country", async () => {
    await assert.rejects(
      () => calculateCustomerBalance("customer-1"),
      (error: unknown) => error instanceof CountryScopeError,
    );
  });

  it("payment save refreshes the customer snapshot with the capture country", () => {
    const actions = readFileSync("src/app/admin/payments-updated/actions.ts", "utf8").replace(/\r\n/g, "\n");
    assert.equal(actions.includes("getCustomerInternalBalanceUsd(cid);"), false);
    assert.equal(
      actions.includes("getCustomerInternalBalanceUsd(\n      cid,\n      openDebtScopeForWorkCountry(payWorkCountry),"),
      true,
    );
    assert.equal(
      actions.includes("openDebtScopeForWorkCountry(form.workCountry)"),
      true,
    );
  });

  it("hides the Next.js production render error behind a Hebrew retry message", () => {
    assert.equal(
      paymentIntakeUserErrorMessage(
        new Error(
          "An error occurred in the Server Components render. The specific message is omitted in production builds to avoid leaking sensitive details.",
        ),
      ),
      PAYMENT_SAVE_FAILED_HE,
    );
    assert.equal(paymentIntakeUserErrorMessage(new Error("חסר לקוח")), "חסר לקוח");
  });

  it("reloading a saved check payment restores the saved check details", () => {
    const lines = parsePaymentLinesFromNotes(
      "#1 | ILS ₪1000.00 · CHECK | ilsBase=₪1000.00 ilsVat=₪0.00 | ilsToUsd=$277.78 @ 3.6000 | vatMode=INCLUDING_VAT",
    );
    const restored = attachSavedChecksToPaymentLines(lines, [
      {
        id: "chk-1",
        checkNumber: "1234",
        dueDate: new Date("2026-12-26T00:00:00.000Z"),
        amount: 1000,
      },
    ]);
    assert.equal(restored[0]?.ilsChecks?.[0]?.checkNumber, "1234");
    assert.equal(restored[0]?.ilsChecks?.[0]?.amount, 1000);
    assert.equal(restored[0]?.checks?.[0]?.checkNumber, "1234");
  });

  it("saving a restored check line writes the check once", () => {
    const checks = collectUniquePaymentLineChecks({
      id: "hist_1",
      vatMode: "INCLUDING_VAT",
      usdAmount: "",
      ilsAmount: 1000,
      paymentMethod: "CHECK",
      usdPaymentMethod: "CHECK",
      ilsPaymentMethod: "CHECK",
      checks: [{ id: "chk-1", checkNumber: "1234", dueDateYmd: "2026-12-26", amount: 1000 }],
      ilsChecks: [{ id: "chk-1", checkNumber: "1234", dueDateYmd: "2026-12-26", amount: 1000 }],
    });
    assert.equal(checks.length, 1);
    assert.equal(checks[0]?.checkNumber, "1234");
  });
});
