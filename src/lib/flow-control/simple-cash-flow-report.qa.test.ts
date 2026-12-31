import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SimpleCashFlowRange, SimpleCashFlowSnapshot } from "@/app/admin/cash-flow/simple-cash-flow-action";
import {
  describeWeekActivity,
  emptyBooks,
  emptyTurkeySettlement,
  projectWeek,
  summarizeCashFlowWeeks,
} from "@/lib/flow-control/simple-cash-flow";
import { simpleCashFlowPdfHtml, simpleCashFlowSheet } from "@/lib/flow-control/simple-cash-flow-report";
import { emptyWeekWorkState } from "@/lib/flow-control/work-screen-plan";
import { buildCashWorkspaceWeek } from "@/lib/flow-control/cash-workspace-engine";
import { computeCashFlowRange, computeCashFlowWeek } from "@/lib/flow-control/cash-flow-formulas";

function snapshot(): SimpleCashFlowSnapshot {
  const facts = {
    week: "AH-154",
    intake: {
      CASH_USD: 2820.6,
      CASH_ILS: 1450,
      BANK_TRANSFER_USD: 300,
      BANK_TRANSFER_ILS: 2380,
      CREDIT_CARD_ILS: 250,
      CHECK_ILS: 200,
    },
    expenses: [],
    fx: [],
    turkey: [],
  };
  const projected = projectWeek(facts, emptyBooks(), 4319.54);
  return {
    week: "AH-154",
    weekLabel: "AH-154",
    weekStartYmd: "2026-12-20",
    ordersUsd: 4319.54,
    receipts: projected.receipts,
    books: projected.books,
    fxPurchasedUsd: projected.fxPurchasedUsd,
    fxCashUsd: { PS: projected.fxPurchasedUsd.PS, IL: projected.fxPurchasedUsd.IL },
    ilTurkeyCashUsd: 0,
    turkeyUnsourced: projected.turkeyUnsourced,
    empty: false,
    revision: "qa",
    activity: describeWeekActivity(facts),
    turkeyObligationUsd: null,
    turkeySettlement: {
      ordersUsd: 4319.54,
      psUsd: 1203,
      ilUsd: 50,
      transfersUsd: 1253,
      balanceUsd: 3066.54,
    },
    fxDifferenceIls: 0,
    work: emptyWeekWorkState(),
    workspace: buildCashWorkspaceWeek(facts, projected),
    facts,
    calc: computeCashFlowWeek(facts, emptyBooks()),
  };
}

function range(): SimpleCashFlowRange {
  const weeks = [snapshot()];
  return { from: "AH-154", to: "AH-154", weeks, summary: summarizeCashFlowWeeks(weeks), rangeCalc: computeCashFlowRange(weeks.map((row) => row.calc)) };
}

describe("simple cash flow export columns", () => {
  it("omits USD credit and USD check columns from Excel and PDF", () => {
    const data = range();
    const header = simpleCashFlowSheet(data)[0] ?? [];
    const pdf = simpleCashFlowPdfHtml(data);
    assert.equal(header.includes("אשראי $"), false);
    assert.equal(header.includes("צ׳קים $"), false);
    assert.equal(header.includes("צ'קים $"), false);
    assert.deepEqual(header.slice(3, 10), [
      "הזמנות $",
      "התקבל $",
      "התקבל מזומן ₪",
      "העברה $",
      "העברה ₪",
      "אשראי ₪",
      "צ׳קים ₪",
    ]);
    assert.equal(header.includes("הפרשי שער מט״ח"), false);
    assert.equal(header.includes("קופת PS בדולר"), true);
    assert.equal(header.includes("קופת PS בשקל"), true);
    assert.equal(header.includes("קופת IL בדולר"), true);
    assert.equal(header.includes("קופת IL בשקל"), true);
    assert.equal(header.includes("יתרה לטורקיה $"), true);
    const sheet = simpleCashFlowSheet(data);
    const turkeyCol = header.indexOf("יתרה לטורקיה $");
    assert.equal(sheet[1]?.[turkeyCol], 3066.54);
    assert.equal(pdf.includes("$3,066.54"), true);
    assert.equal(sheet.some((row) => row[0] === "סה״כ הועבר לטורקיה $" && row[1] === 1253), true);
    assert.equal(sheet.some((row) => row[0] === "יתרה לטורקיה $" && row[1] === 3066.54), true);
    assert.equal(pdf.includes("אשראי $"), false);
    assert.equal(pdf.includes("צ׳קים $"), false);
    assert.equal(pdf.includes("צ'קים $"), false);
    assert.equal(pdf.includes("הפרשי שער"), false);
    assert.match(pdf, /העברה \$<\/th><th>העברה ₪<\/th><th>אשראי ₪<\/th><th>צ׳קים ₪/);
    assert.match(pdf, /קופת PS בדולר/);
    assert.match(pdf, /קופת IL בשקל/);
    assert.equal(data.weeks[0]?.receipts.credit.usd, 0);
    assert.equal(data.weeks[0]?.receipts.checks.usd, 0);
    assert.equal(data.weeks[0]?.receipts.receivedUsd, 2820.6);
  });
});
