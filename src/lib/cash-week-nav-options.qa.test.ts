import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { goToNextWeek, goToPrevWeek } from "@/lib/weeks/ah-week-nav";
import { parseAhWeekNumber } from "@/lib/weeks/ah-week-nav";
import {
  buildCashWeekNavOptions,
  cashControlWeekFromSearch,
  resolveCashControlWeek,
} from "@/lib/cash-week-nav-options";

describe("cash control week nav options", () => {
  it("keeps the selected week and the next week in the list", () => {
    const options = buildCashWeekNavOptions("AH-155", "AH-155");
    assert.equal(options.includes("AH-155"), true);
    assert.equal(options.includes("AH-154"), true);
    assert.equal(options.includes("AH-156"), true);
    assert.equal((parseAhWeekNumber(options[0]) ?? 0) > (parseAhWeekNumber(options[1]) ?? 0), true);
  });

  it("lets next/prev stay on a displayable week from the current week", () => {
    const current = "AH-155";
    const next = goToNextWeek(current);
    const prev = goToPrevWeek(current);
    assert.equal(next, "AH-156");
    assert.equal(prev, "AH-154");
    const afterNext = buildCashWeekNavOptions(next ?? current, current);
    const afterPrev = buildCashWeekNavOptions(prev ?? current, current);
    assert.equal(afterNext.includes("AH-156"), true);
    assert.equal(afterPrev.includes("AH-154"), true);
  });

  it("reads the cash-control week from the URL before the active fallback", () => {
    assert.equal(cashControlWeekFromSearch("AH-154", "AH-155"), "AH-154");
    assert.equal(cashControlWeekFromSearch(["AH-153"], "AH-155"), "AH-153");
    assert.equal(resolveCashControlWeek("bad", "AH-155"), "AH-155");
  });
});
