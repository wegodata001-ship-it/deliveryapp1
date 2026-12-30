/**
 * Strict week-scoped customer balance for payment intake.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { ahWeekIndex, recordWeekOnOrBeforeSelected } from "@/lib/ah-week-slice";
import { paymentIntakeWeekFinancialScope, toCustomerBalanceCalcScope } from "@/lib/customer-financial-scope";
import { paymentIntakeDraftStashKey, paymentLinesHaveDraftAmount } from "@/lib/payment-intake-week-draft";
import { projectCustomerNetBalanceUsd } from "@/lib/customer-account-balances-shared";
import type { PaymentLine } from "@/lib/payment-updated";

function line(partial: Partial<PaymentLine>): PaymentLine {
  return {
    id: "l1",
    vatMode: "EXEMPT",
    usdAmount: "",
    ilsAmount: "",
    usdPaymentMethod: "CASH",
    ilsPaymentMethod: "CASH",
    ...partial,
  };
}

describe("payment intake strict week-scoped balance", () => {
  it("TEST 01/09: a later weekCode payment does not belong to an earlier intake week", () => {
    assert.equal(recordWeekOnOrBeforeSelected("AH-155", "AH-154"), false);
    assert.equal(recordWeekOnOrBeforeSelected("AH-155", "AH-153"), false);
    assert.equal(recordWeekOnOrBeforeSelected("AH-154", "AH-154"), true);
    assert.equal(recordWeekOnOrBeforeSelected(null, "AH-154"), true);
  });

  it("TEST 02/03: selected week scope stays historical and carries the week code", () => {
    const week154 = paymentIntakeWeekFinancialScope({ selectedWeekCode: "AH-154", sourceCountry: "TURKEY" });
    const week155 = paymentIntakeWeekFinancialScope({ selectedWeekCode: "AH-155", sourceCountry: "TURKEY" });
    const week153 = paymentIntakeWeekFinancialScope({ selectedWeekCode: "AH-153", sourceCountry: "TURKEY" });
    assert.equal(week154.weekCode, "AH-154");
    assert.equal(week155.weekCode, "AH-155");
    assert.equal(week153.weekCode, "AH-153");
    assert.equal(toCustomerBalanceCalcScope(week154).weekCode, "AH-154");
    assert.ok(ahWeekIndex("AH-153")! < ahWeekIndex("AH-154")!);
    assert.ok(ahWeekIndex("AH-154")! < ahWeekIndex("AH-155")!);
  });

  it("TEST 05: an unsaved draft is not historical credit", () => {
    assert.equal(paymentLinesHaveDraftAmount([line({ ilsAmount: 5000 })]), true);
    assert.equal(paymentLinesHaveDraftAmount([line({ ilsAmount: "5,000" as unknown as number })]), true);
    assert.equal(paymentLinesHaveDraftAmount([line({})]), false);
    const existingWeekCredit = 0;
    const draftUsd = 1210.65;
    const projectedIfDraftApplied = projectCustomerNetBalanceUsd({
      openDebtUsd: 0,
      availableCreditUsd: existingWeekCredit,
      applyUsd: draftUsd,
    });
    const weekBalanceWithoutDraft = projectCustomerNetBalanceUsd({
      openDebtUsd: 0,
      availableCreditUsd: existingWeekCredit,
      applyUsd: 0,
    });
    assert.equal(projectedIfDraftApplied, 1210.65);
    assert.equal(weekBalanceWithoutDraft, 0);
  });

  it("TEST 06: draft stash is keyed by customer and week", () => {
    assert.equal(paymentIntakeDraftStashKey("cust-110", "AH-155"), "cust-110|AH-155");
    assert.notEqual(
      paymentIntakeDraftStashKey("cust-110", "AH-155"),
      paymentIntakeDraftStashKey("cust-110", "AH-154"),
    );
  });

  it("TEST 07/12: snapshot cache and modal reload are keyed by customer and week", () => {
    const client = readFileSync(join(process.cwd(), "src/lib/payment-intake-client.ts"), "utf8");
    const modal = readFileSync(join(process.cwd(), "src/components/admin/PaymentModalUpdated.tsx"), "utf8");
    assert.match(client, /\$\{customerId\.trim\(\)\}\|\$\{country\.trim\(\)\}\|\$\{week\?\.trim\(\) \|\| ""\}/);
    assert.match(client, /requestedWeek !== responseWeek/);
    assert.match(modal, /clearIntakeWeekWorkspace/);
    assert.match(modal, /draftStashRef\.current\.clear\(\)/);
    assert.match(modal, /pendingWeekSwitch/);
  });

  it("TEST 08: auto-match uses the intake week and blocks a stale week confirm", () => {
    const modal = readFileSync(join(process.cwd(), "src/components/admin/PaymentMethodAutoAdjustModal.tsx"), "utf8");
    const intake = readFileSync(join(process.cwd(), "src/components/admin/PaymentModalUpdated.tsx"), "utf8");
    assert.match(intake, /weekCode=\{intakeWeekCode\}/);
    assert.match(modal, /שבוע התאמה פעיל/);
    assert.match(modal, /openedWeekRef\.current !== activeWeek/);
    assert.match(modal, /fetchPaymentIntakeSnapshotClient\(customerId, activeWeek, workCountry/);
  });

  it("TEST 10/11: save validates selected week, week orders, and week-scoped debt", () => {
    const save = readFileSync(join(process.cwd(), "src/app/admin/payments-updated/actions.ts"), "utf8");
    assert.match(save, /weekCodeForOpenBalances: ordersSourceWeek/);
    assert.match(save, /paymentIntakeWeekFinancialScope/);
    assert.match(save, /לא ניתן לשייך תשלום להזמנה שאינה בחתך השבוע שנבחר/);
    assert.equal(save.includes("weekCodeForOpenBalances: null"), false);
  });

  it("TEST 13: live header and bottom card share the projected customer net", () => {
    const modal = readFileSync(join(process.cwd(), "src/components/admin/PaymentModalUpdated.tsx"), "utf8");
    assert.match(modal, /const headerProjectedCreditUsd = isHistoricalPaymentView/);
    assert.match(modal, /customerNetBalanceUsd > 0.01/);
    assert.match(modal, /const headerProjectedTone = isHistoricalPaymentView/);
    assert.match(modal, /customerNetBalanceToneValue/);
    assert.match(modal, /projectCustomerNetBalanceUsd/);
    assert.match(modal, /draftAppliesToSelectedWeek/);
    assert.equal(modal.includes("const headerProjectedCreditUsd = displayCreditBalanceUsd"), false);
    assert.equal(modal.includes("const headerProjectedTone = customerFinancial.tone"), false);
  });
});
