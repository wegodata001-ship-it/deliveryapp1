import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  defaultPaymentIntakeDateYmd,
  defaultPaymentIntakeDateYmdForNewCapture,
  defaultPaymentIntakeWeekCode,
} from "@/lib/payment-intake-default-week";
import { resolveSubmittedPaymentWorkWeek } from "@/lib/payment-work-week";
import { getAhWeekRange, prevWeekCode } from "@/lib/work-week";

describe("payment intake default week — previous global week", () => {
  it("AH-155 → AH-154, AH-156 → AH-155, AH-154 → AH-153", () => {
    assert.equal(defaultPaymentIntakeWeekCode("AH-155"), "AH-154");
    assert.equal(defaultPaymentIntakeWeekCode("AH-156"), "AH-155");
    assert.equal(defaultPaymentIntakeWeekCode("AH-154"), "AH-153");
  });

  it("uses the existing AH previous-week service, including year transition", () => {
    assert.equal(getAhWeekRange("AH-156")?.from.slice(0, 4), "2027");
    assert.equal(getAhWeekRange("AH-155")?.from.slice(0, 4), "2026");
    assert.equal(defaultPaymentIntakeWeekCode("AH-156"), prevWeekCode("AH-156"));
  });

  it("saved / submitted intake week stays the selected week, not a second default shift", () => {
    const opened = defaultPaymentIntakeWeekCode("AH-155");
    assert.equal(opened, "AH-154");
    assert.equal(resolveSubmittedPaymentWorkWeek(opened), "AH-154");
    assert.equal(resolveSubmittedPaymentWorkWeek("AH-155"), "AH-155");
    assert.equal(resolveSubmittedPaymentWorkWeek("AH-152"), "AH-152");
  });

  it("new-capture payment date stays the previous global Saturday", () => {
    assert.equal(defaultPaymentIntakeDateYmdForNewCapture("AH-155"), defaultPaymentIntakeDateYmd("AH-155"));
    assert.equal(defaultPaymentIntakeDateYmd("AH-135"), "2026-08-08");
  });
});
