import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  assignPaymentWeek,
  cashflowWeekPaymentsWhere,
  rangesFor,
} from "@/lib/flow-control/simple-cash-flow-week";
import { parseLocalDate } from "@/lib/work-week";

describe("cashflow payment week membership", () => {
  const ranges = rangesFor(["AH-153", "AH-154"]);
  const codes = new Set(["AH-153", "AH-154"]);

  it("assigns an intake-week payment to weekCode even when intakeDate is the previous Saturday", () => {
    const week = assignPaymentWeek(
      {
        weekCode: "AH-154",
        intakeDate: parseLocalDate("2026-12-19"),
      },
      ranges,
      codes,
    );
    assert.equal(week, "AH-154");
  });

  it("does not place that payment on the financial week of intakeDate", () => {
    const week = assignPaymentWeek(
      {
        weekCode: "AH-154",
        intakeDate: parseLocalDate("2026-12-19"),
      },
      rangesFor(["AH-153"]),
      new Set(["AH-153"]),
    );
    assert.equal(week, null);
  });

  it("falls back to intakeDate only when weekCode is missing", () => {
    const week = assignPaymentWeek(
      {
        weekCode: null,
        intakeDate: parseLocalDate("2026-12-19"),
      },
      rangesFor(["AH-153"]),
      new Set(["AH-153"]),
    );
    assert.equal(week, "AH-153");
  });

  it("queries cashflow payments by weekCode, with intakeDate only for legacy rows", () => {
    const where = cashflowWeekPaymentsWhere(
      ["AH-154"],
      parseLocalDate("2026-12-20"),
      parseLocalDate("2026-12-27"),
    );
    const or = (where as { OR: unknown[] }).OR;
    assert.deepEqual(or[0], { weekCode: { in: ["AH-154"] } });
    assert.ok(Array.isArray(or) && or.length === 2);
  });
});
