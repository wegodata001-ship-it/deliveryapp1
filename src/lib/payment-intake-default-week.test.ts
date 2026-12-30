import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  defaultPaymentIntakeDateYmd,
  defaultPaymentIntakeDateYmdForNewCapture,
  defaultPaymentIntakeWeekCode,
} from "@/lib/payment-intake-default-week";
import { resolveOrderSourceWeekCode } from "@/lib/payment-intake-week-context";
import { getAhWeekRange, getBusinessWeekClosingDate, prevWeekCode } from "@/lib/work-week";

describe("defaultPaymentIntakeWeekCode", () => {
  it("בית AH-155 → קליטה AH-154", () => {
    const payment = defaultPaymentIntakeWeekCode("AH-155");
    assert.equal(payment, "AH-154");
    assert.equal(resolveOrderSourceWeekCode(payment), "AH-154");
  });

  it("בית AH-156 → קליטה AH-155", () => {
    const payment = defaultPaymentIntakeWeekCode("AH-156");
    assert.equal(payment, "AH-155");
    assert.equal(resolveOrderSourceWeekCode(payment), "AH-155");
    assert.notEqual(payment, "AH-156");
  });

  it("בית AH-154 → קליטה AH-153", () => {
    assert.equal(defaultPaymentIntakeWeekCode("AH-154"), "AH-153");
  });

  it("נורמליזציה של קלט", () => {
    assert.equal(defaultPaymentIntakeWeekCode(" ah-155 "), "AH-154");
  });

  it("מעבר שנה: AH-156 (2027) → AH-155 שמתחיל ב-2026", () => {
    assert.equal(getAhWeekRange("AH-156")?.from, "2027-01-03");
    assert.equal(getAhWeekRange("AH-155")?.from, "2026-12-27");
    assert.equal(defaultPaymentIntakeWeekCode("AH-156"), prevWeekCode("AH-156"));
    assert.equal(defaultPaymentIntakeWeekCode("AH-156"), "AH-155");
  });

  it("AH-1 נשאר AH-1 כשאין שבוע קודם", () => {
    assert.equal(defaultPaymentIntakeWeekCode("AH-1"), "AH-1");
  });
});

describe("defaultPaymentIntakeDateYmd — Saturday of previous (financial) week", () => {
  it("AH-135 → financial AH-134 → 2026-08-08", () => {
    assert.equal(getAhWeekRange("AH-134")?.to, "2026-08-08");
    assert.equal(getBusinessWeekClosingDate("AH-134"), "2026-08-08");
    assert.equal(defaultPaymentIntakeDateYmd("AH-135"), "2026-08-08");
    assert.notEqual(defaultPaymentIntakeDateYmd("AH-135"), "2026-08-15");
  });

  it("שינוי שבוע קליטה מעדכן לשבת השבוע הקודם", () => {
    assert.equal(defaultPaymentIntakeDateYmd("AH-135"), "2026-08-08");
    assert.equal(defaultPaymentIntakeDateYmd("AH-136"), "2026-08-15");
    assert.equal(defaultPaymentIntakeDateYmd("AH-137"), "2026-08-22");
    assert.equal(defaultPaymentIntakeDateYmd("AH-135"), "2026-08-08");
  });

  it("תאריך היום לא משפיע על תאריך הביצוע של AH-135", () => {
    const RealDate = Date;
    const frozen = new RealDate("2026-09-06T14:52:00+03:00");
    class FakeDate extends RealDate {
      constructor(...args: ConstructorParameters<typeof Date>) {
        if (args.length === 0) super(frozen.getTime());
        else super(...args);
      }
      static now() {
        return frozen.getTime();
      }
    }
    const prev = globalThis.Date;
    globalThis.Date = FakeDate as unknown as DateConstructor;
    try {
      assert.equal(defaultPaymentIntakeDateYmd("AH-135"), "2026-08-08");
      assert.notEqual(defaultPaymentIntakeDateYmd("AH-135"), "2026-09-06");
      assert.notEqual(defaultPaymentIntakeDateYmd("AH-135"), "2026-08-15");
    } finally {
      globalThis.Date = prev;
    }
  });
});

describe("defaultPaymentIntakeDateYmdForNewCapture — תאריך ביצוע לא זז עם שבוע ברירת המחדל", () => {
  it("בית AH-155: קליטה AH-154, תאריך נשאר שבת AH-154", () => {
    assert.equal(defaultPaymentIntakeWeekCode("AH-155"), "AH-154");
    assert.equal(defaultPaymentIntakeDateYmdForNewCapture("AH-155"), "2026-12-26");
    assert.equal(defaultPaymentIntakeDateYmd("AH-155"), "2026-12-26");
    assert.notEqual(
      defaultPaymentIntakeDateYmdForNewCapture("AH-155"),
      defaultPaymentIntakeDateYmd("AH-154"),
    );
  });
});
