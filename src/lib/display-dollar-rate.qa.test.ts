import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DOLLAR_RATE_UNAVAILABLE_LABEL,
  displayDollarRate,
  displayDollarRateNumber,
  displayDollarRateTitle,
} from "@/lib/display-dollar-rate";
import { previewFinalDollarRate, type SerializedFinancial } from "@/lib/financial-settings.shared";

const saved: SerializedFinancial = {
  baseDollarRate: "3.5000",
  dollarFee: "0.1000",
  finalDollarRate: "3.6000",
  defaultCommissionPercent: "0.0000",
  source: "MANUAL",
  updatedAt: null,
  updatedByName: null,
};

describe("display dollar rate", () => {
  it("shows the saved final rate", () => {
    assert.equal(displayDollarRate(saved), "3.6000");
    assert.equal(displayDollarRateNumber(saved), 3.6);
    assert.match(displayDollarRateTitle(saved) ?? "", /3\.6000/);
  });

  it("does not show a false zero when settings are missing", () => {
    assert.equal(displayDollarRate(null), DOLLAR_RATE_UNAVAILABLE_LABEL);
    assert.equal(displayDollarRateNumber(null), 0);
    assert.equal(displayDollarRate({ ...saved, finalDollarRate: "0.0000", baseDollarRate: "0.0000" }), DOLLAR_RATE_UNAVAILABLE_LABEL);
  });

  it("computes final rate as base plus rate cost", () => {
    assert.equal(previewFinalDollarRate("3.50", "0.10"), "3.6000");
    assert.equal(previewFinalDollarRate("3.6000", "0.1000"), "3.7000");
    assert.equal(previewFinalDollarRate("3.5", "0"), "3.5000");
    assert.equal(previewFinalDollarRate("0", "0.10"), null);
  });
});
