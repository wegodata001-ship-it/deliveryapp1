import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveCaptureFinancialFromForm } from "@/lib/capture-form-snapshot";

describe("capture financial snapshot", () => {
  it("accepts a zero dollar fee from the capture screen", () => {
    const resolved = resolveCaptureFinancialFromForm({
      baseDollarRate: "3.5000",
      dollarFee: "0.0000",
      finalDollarRate: "3.5000",
    });
    assert.equal(resolved.ok, true);
    if (!resolved.ok) return;
    assert.equal(resolved.rates.base.toString(), "3.5");
    assert.equal(resolved.rates.fee.toString(), "0");
    assert.equal(resolved.rates.final.toString(), "3.5");
  });

  it("treats a missing dollar fee as zero", () => {
    const resolved = resolveCaptureFinancialFromForm({
      baseDollarRate: "3.5",
      dollarFee: "",
      finalDollarRate: "3.5",
    });
    assert.equal(resolved.ok, true);
    if (!resolved.ok) return;
    assert.equal(resolved.rates.fee.toString(), "0");
  });

  it("rejects a negative dollar fee", () => {
    const resolved = resolveCaptureFinancialFromForm({
      baseDollarRate: "3.5",
      dollarFee: "-0.1",
      finalDollarRate: "3.5",
    });
    assert.equal(resolved.ok, false);
  });
});
