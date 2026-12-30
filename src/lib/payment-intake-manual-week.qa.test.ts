import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { paymentIntakeWeekFinancialScope } from "@/lib/customer-financial-scope";
import { defaultPaymentIntakeWeekCode } from "@/lib/payment-intake-default-week";
import { paymentIntakeAhWeekEndDate } from "@/lib/payment-intake-order-filter";
import {
  defaultOrderSourceDateYmdForIntakeWeek,
  resolveManualPaymentIntakeWeek,
  resolvePaymentIntakeWeekContext,
  weekCodeForPaymentIntakeOrders,
} from "@/lib/payment-intake-week-context";
import { resolveSubmittedPaymentWorkWeek } from "@/lib/payment-work-week";
import { getAhWeekRange } from "@/lib/work-week";

describe("payment intake manual week scope", () => {
  it("new window with global AH-155 opens AH-154; manual AH-155 stays AH-155", () => {
    assert.equal(defaultPaymentIntakeWeekCode("AH-155"), "AH-154");
    assert.equal(resolveManualPaymentIntakeWeek("AH-155"), "AH-155");
    assert.equal(resolveSubmittedPaymentWorkWeek("AH-155"), "AH-155");
    assert.notEqual(resolveManualPaymentIntakeWeek("AH-155"), defaultPaymentIntakeWeekCode("AH-155"));
  });

  it("manual AH-155 uses Saturday 02/01/2027 for orders and balances", () => {
    const ctx = resolvePaymentIntakeWeekContext("AH-155");
    assert.ok(ctx);
    assert.equal(ctx.intakeWeekCode, "AH-155");
    assert.equal(ctx.orderSourceWeekCode, "AH-155");
    assert.equal(ctx.orderSourceDateYmd, "2027-01-02");
    assert.equal(weekCodeForPaymentIntakeOrders("AH-155"), "AH-155");
    assert.equal(getAhWeekRange("AH-155")?.to, "2027-01-02");
    assert.equal(defaultOrderSourceDateYmdForIntakeWeek("AH-155"), "2027-01-02");

    const scope = paymentIntakeWeekFinancialScope({
      selectedWeekCode: "AH-155",
      sourceCountry: "TURKEY",
    });
    assert.equal(scope.kind, "HISTORICAL");
    assert.equal(scope.cutoffYmd, "2027-01-02");
    assert.equal(scope.sourceCountry, "TURKEY");
  });

  it("selected week cutoff keeps prior weeks and excludes later order dates", () => {
    const end154 = paymentIntakeAhWeekEndDate("AH-154");
    const end155 = paymentIntakeAhWeekEndDate("AH-155");
    assert.ok(end154);
    assert.ok(end155);
    const prior = new Date("2026-12-20T12:00:00");
    const week155 = new Date("2026-12-29T12:00:00");
    const future = new Date("2027-01-03T12:00:00");
    assert.equal(prior <= end155, true);
    assert.equal(week155 <= end155, true);
    assert.equal(future <= end155, false);
    assert.equal(week155 <= end154, false);
  });

  it("manual week change does not rewrite payment execution date or global week", () => {
    const modal = readFileSync(join(process.cwd(), "src/components/admin/PaymentModalUpdated.tsx"), "utf8");
    const apply = modal.slice(modal.indexOf("const commitIntakeWeekCode"), modal.indexOf("const shiftIntakeWeek"));
    assert.equal(apply.includes("setPaymentDateYmd"), false);
    assert.equal(apply.includes("setIntakeDateYmd"), false);
    assert.equal(apply.includes("defaultPaymentIntakeDateYmd"), false);
    assert.equal(apply.includes("defaultPaymentIntakeWeekCode"), false);
    assert.match(apply, /setOrderSourceDateYmd\(defaultOrderSourceDateYmdForIntakeWeek\(norm\)\)/);
  });
});
