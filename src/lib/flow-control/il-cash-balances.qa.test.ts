import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import {
  emptyBooks,
  ilFxUsdInCash,
  ilTurkeyCashDelta,
  projectWeek,
  projectWeeks,
  type WeekFacts,
} from "@/lib/flow-control/simple-cash-flow";
import { bookClosingGap, explainBook } from "@/lib/flow-control/simple-cash-flow-drill";
import {
  buildIlCashHistory,
  ilCashHistoryPdfHtml,
  ilCashHistorySheet,
} from "@/lib/flow-control/il-cash-history";
import {
  emptyWorkSideDraft,
  planWorkScreen,
} from "@/lib/flow-control/work-screen-plan";
import { requireExplicitCountryScope } from "@/lib/country-data-scope";

function week(partial: Partial<WeekFacts> & { week: string }): WeekFacts {
  return { intake: {}, expenses: [], fx: [], turkey: [], ...partial };
}

function ilFx(usd: number, ils: number) {
  return {
    id: "il-fx",
    track: "IL" as const,
    ilsAmount: ils,
    usdReceived: usd,
    rate: ils / usd,
    commissionUsd: 0,
    commissionIls: 0,
    remainderBankIls: 0,
    allocationTracked: true,
    usdToCash: usd,
  };
}

describe("IL cash balances and history", () => {
  it("TEST 01: a dollar bank transfer enters IL USD cash", () => {
    const result = projectWeek(week({ week: "AH-1", intake: { BANK_TRANSFER_USD: 300 } }), emptyBooks());
    assert.equal(result.books.IL_USD.closing, 300);
    assert.equal(result.books.IL_ILS.closing, 0);
    assert.equal(result.books.PS_USD.closing, 0);
  });

  it("TEST 02: a shekel bank transfer enters IL ILS cash", () => {
    const result = projectWeek(week({ week: "AH-1", intake: { BANK_TRANSFER_ILS: 2380 } }), emptyBooks());
    assert.equal(result.books.IL_ILS.closing, 2380);
    assert.equal(result.books.IL_USD.closing, 0);
    assert.equal(result.books.PS_ILS.closing, 0);
  });

  it("TEST 03: recognized credit and checks enter IL ILS cash", () => {
    const result = projectWeek(
      week({ week: "AH-1", intake: { CREDIT_CARD_ILS: 250, CHECK_ILS: 200 } }),
      emptyBooks(),
    );
    assert.equal(result.books.IL_ILS.closing, 450);
    assert.equal(result.receipts.credit.ils, 250);
    assert.equal(result.receipts.checks.ils, 200);
  });

  it("TEST 04: an IL FX purchase spends shekels and credits all bought dollars to IL USD cash", () => {
    const facts = week({ week: "AH-1", fx: [ilFx(1000, 3000)] });
    const result = projectWeek(facts, { ...emptyBooks(), IL_ILS: 3000 });
    assert.equal(result.books.IL_ILS.closing, 0);
    assert.equal(result.books.IL_USD.closing, 1000);
    assert.equal(result.fxPurchasedUsd.IL, 1000);
    assert.equal(ilFxUsdInCash(facts.fx[0]!), 1000);
    const plan = planWorkScreen({
      psAvailable: { usd: 0, ils: 0 },
      ilAvailable: { usd: 300, ils: 2830 },
      ps: emptyWorkSideDraft(),
      il: { ...emptyWorkSideDraft(), fxIls: 2000, fxRate: 4 },
    });
    assert.equal(plan.il.purchasedUsd, 500);
    assert.equal(plan.il.ilsAfter, 830);
    assert.equal(plan.il.usdAfter, 800);
  });

  it("TEST 05: an IL Turkey transfer leaves IL USD cash and does not add the FX purchase again", () => {
    const facts = week({
      week: "AH-1",
      fx: [ilFx(1000, 3000)],
      turkey: [
        {
          id: "tr",
          type: "TRANSFER_TO_TURKEY",
          currency: "USD",
          amount: 600,
          reference: "IL",
          metadata: { commissionDeducted: true, fromUsd: 600, assignedFxUsd: 0 },
        },
      ],
    });
    const result = projectWeek(facts, { ...emptyBooks(), IL_ILS: 3000 });
    assert.equal(result.books.IL_USD.closing, 400);
    assert.equal(ilTurkeyCashDelta(facts.turkey[0]!, facts.fx), -600);
    const plan = planWorkScreen({
      psAvailable: { usd: 0, ils: 0 },
      ilAvailable: { usd: 0, ils: 3000 },
      ps: emptyWorkSideDraft(),
      il: {
        ...emptyWorkSideDraft(),
        fxUsd: 1000,
        fxIls: 3000,
        fromUsd: 600,
      },
    });
    assert.equal(plan.il.turkeyUsd, 600);
    assert.equal(plan.il.usdAfter, 400);
    assert.equal(plan.il.ilsAfter, 0);
  });

  it("TEST 06: unused purchased dollars stay in IL USD cash", () => {
    const facts = week({ week: "AH-1", fx: [ilFx(1000, 3000)] });
    const result = projectWeek(facts, { ...emptyBooks(), IL_ILS: 3000 });
    assert.equal(result.books.IL_USD.closing, 1000);
    assert.equal(ilFxUsdInCash(facts.fx[0]!), 1000);
  });

  it("TEST 07: FX dollars are not counted twice in IL USD cash", () => {
    const facts = week({
      week: "AH-1",
      intake: { BANK_TRANSFER_USD: 300 },
      fx: [ilFx(1000, 3000)],
      turkey: [
        {
          id: "tr",
          type: "TRANSFER_TO_TURKEY",
          currency: "USD",
          amount: 600,
          reference: "IL",
          metadata: { commissionDeducted: true, fromUsd: 600, assignedFxUsd: 0 },
        },
      ],
    });
    const result = projectWeek(facts, { ...emptyBooks(), IL_ILS: 3000 });
    assert.equal(result.books.IL_USD.closing, 700);
    assert.equal(explainBook(facts, "IL_USD", "AH-1").filter((row) => row.label.includes("מט״ח")).length, 1);
    assert.equal(bookClosingGap(facts, 0, "IL_USD"), null);
  });

  it("TEST 08: a PS to IL shekel transfer leaves PS and enters IL once", () => {
    const facts = week({
      week: "AH-1",
      expenses: [
        {
          id: "mv",
          amount: 650,
          currency: "ILS",
          paymentMethod: "CASH",
          notes: "SCF|TRANSFER|PS_TO_IL|ILS",
        },
      ],
    });
    const result = projectWeek(facts, { ...emptyBooks(), PS_ILS: 650 });
    assert.equal(result.books.PS_ILS.closing, 0);
    assert.equal(result.books.IL_ILS.closing, 650);
    const history = buildIlCashHistory({ countryCode: "TR", currency: "ILS", facts: [facts] });
    assert.equal(history.summary.fromPs, 650);
    assert.equal(history.summary.cashIls, 0);
    assert.equal(history.rows.some((row) => row.source === "העברות מ-PS"), true);
  });

  it("TEST 09: PS commission is deducted from Turkey in dollars and IL commission leaves the shekel bank", () => {
    const plan = planWorkScreen({
      psAvailable: { usd: 400, ils: 0 },
      ilAvailable: { usd: 400, ils: 830 },
      ps: { ...emptyWorkSideDraft(), fromUsd: 200, commissionUsd: 20 },
      il: { ...emptyWorkSideDraft(), fromUsd: 200, commissionIls: 100 },
    });
    assert.equal(plan.ps.turkeyUsd, 180);
    assert.equal(plan.il.turkeyUsd, 200);
    assert.equal(plan.ps.usdAfter, 200);
    assert.equal(plan.il.usdAfter, 200);
    assert.equal(plan.il.ilsAfter, 730);
    const facts = week({
      week: "AH-1",
      expenses: [
        {
          id: "fee",
          amount: 100,
          currency: "ILS",
          paymentMethod: "BANK_TRANSFER",
          notes: "SCF|COMMISSION",
        },
      ],
    });
    const result = projectWeek(facts, { ...emptyBooks(), IL_ILS: 830, IL_USD: 800 });
    assert.equal(result.books.IL_ILS.closing, 730);
    assert.equal(result.books.IL_USD.closing, 800);
    const history = buildIlCashHistory({ countryCode: "TR", currency: "ILS", facts: [facts] });
    assert.equal(history.rows.some((row) => row.type === "עמלת בנק" && row.outgoing === 100), true);
  });

  it("TEST 10: IL USD cash may be negative", () => {
    const facts = week({
      week: "AH-1",
      turkey: [{ id: "tr", type: "TRANSFER_TO_TURKEY", currency: "USD", amount: 1000, reference: "IL" }],
    });
    const result = projectWeek(facts, emptyBooks());
    assert.equal(result.books.IL_USD.closing, -1000);
  });

  it("TEST 11: IL ILS cash may be negative", () => {
    const facts = week({ week: "AH-1", fx: [ilFx(1000, 3000)] });
    const result = projectWeek(facts, emptyBooks());
    assert.equal(result.books.IL_ILS.closing, -3000);
    assert.equal(result.books.IL_USD.closing, 1000);
  });

  it("TEST 12: a later receipt reduces the minus in the same cash box", () => {
    const chained = projectWeeks(
      [
        week({
          week: "AH-1",
          turkey: [{ id: "tr", type: "TRANSFER_TO_TURKEY", currency: "USD", amount: 300, reference: "IL" }],
        }),
        week({ week: "AH-2", intake: { BANK_TRANSFER_USD: 500, BANK_TRANSFER_ILS: 200 } }),
        week({ week: "AH-3", fx: [ilFx(100, 300)] }),
      ],
      emptyBooks(),
    );
    assert.equal(chained["AH-1"]?.books.IL_USD.closing, -300);
    assert.equal(chained["AH-2"]?.books.IL_USD.closing, 200);
    assert.equal(chained["AH-2"]?.books.IL_ILS.closing, 200);
    assert.equal(chained["AH-3"]?.books.IL_ILS.closing, -100);
    assert.equal(chained["AH-3"]?.books.IL_USD.closing, 300);
  });

  it("TEST 13: movement history ends on the same balance as the cash box", () => {
    const facts = [
      week({ week: "AH-1", intake: { BANK_TRANSFER_USD: 300, BANK_TRANSFER_ILS: 2380, CREDIT_CARD_ILS: 250, CHECK_ILS: 200 } }),
      week({
        week: "AH-2",
        expenses: [{ id: "mv", amount: 650, currency: "ILS", paymentMethod: "CASH", notes: "SCF|TRANSFER|PS_TO_IL|ILS" }],
        fx: [ilFx(1000, 2000)],
        turkey: [
          {
            id: "tr",
            type: "TRANSFER_TO_TURKEY",
            currency: "USD",
            amount: 1000,
            reference: "IL",
            metadata: { commissionDeducted: true, fromUsd: 1000, assignedFxUsd: 0 },
          },
        ],
      }),
    ];
    const projected = projectWeeks(facts, emptyBooks());
    const usd = buildIlCashHistory({ countryCode: "TR", currency: "USD", facts });
    const ils = buildIlCashHistory({ countryCode: "TR", currency: "ILS", facts });
    assert.equal(usd.summary.closing, projected["AH-2"]?.books.IL_USD.closing);
    assert.equal(ils.summary.closing, projected["AH-2"]?.books.IL_ILS.closing);
    assert.equal(usd.rows.at(-1)?.balance, usd.summary.closing);
    assert.equal(ils.rows.at(-1)?.balance, ils.summary.closing);
    assert.equal(usd.summary.bankUsd, 300);
    assert.equal(usd.summary.fxToCash, 1000);
    assert.equal(ils.summary.bankIls, 2380);
    assert.equal(ils.summary.fromPs, 650);
    assert.equal(ils.summary.fxPurchases, 2000);
  });

  it("TEST 14: a later week keeps the previous closing as its opening balance", () => {
    const facts = [
      week({ week: "AH-1", intake: { BANK_TRANSFER_USD: 300, BANK_TRANSFER_ILS: 1000 } }),
      week({ week: "AH-2", intake: { BANK_TRANSFER_USD: 50 } }),
    ];
    const history = buildIlCashHistory({
      countryCode: "TR",
      currency: "USD",
      facts,
      filters: { fromWeek: "AH-2", toWeek: "AH-2" },
    });
    assert.equal(history.summary.opening, 300);
    assert.equal(history.summary.closing, 350);
    assert.match(history.summary.openingNote ?? "", /שקדמו/);
  });

  it("TEST 15: history stays inside the requested country and cash box", () => {
    const facts = [week({ week: "AH-1", intake: { BANK_TRANSFER_USD: 80, CASH_USD: 40, BANK_TRANSFER_ILS: 90 } })];
    const usd = buildIlCashHistory({ countryCode: "CN", currency: "USD", facts });
    const ils = buildIlCashHistory({ countryCode: "AE", currency: "ILS", facts });
    assert.equal(usd.countryCode, "CN");
    assert.equal(ils.countryCode, "AE");
    assert.equal(usd.summary.closing, 80);
    assert.equal(ils.summary.closing, 90);
    assert.equal(usd.rows.every((row) => row.source !== "מזומן"), true);
    assert.equal(requireExplicitCountryScope("TR").workCountry, "TR");
    assert.throws(() => requireExplicitCountryScope(""));
    const action = readFileSync("src/app/admin/cash-flow/il-cash-history-action.ts", "utf8");
    assert.match(action, /requireExplicitCountryScope/);
    assert.match(action, /countryCode: scope.workCountry/);
  });

  it("TEST 16: Excel and PDF exports carry the same IL cash totals", () => {
    const facts = [week({ week: "AH-1", intake: { BANK_TRANSFER_USD: 300, BANK_TRANSFER_ILS: 2380 } })];
    const usd = buildIlCashHistory({ countryCode: "TR", currency: "USD", facts });
    const ils = buildIlCashHistory({ countryCode: "TR", currency: "ILS", facts });
    const usdSheet = ilCashHistorySheet(usd).flat().join(" ");
    const ilsSheet = ilCashHistorySheet(ils).flat().join(" ");
    const usdPdf = ilCashHistoryPdfHtml(usd);
    const ilsPdf = ilCashHistoryPdfHtml(ils);
    assert.match(usdSheet, /300\.00/);
    assert.match(ilsSheet, /2380\.00/);
    assert.match(usdPdf, /פירוט תנועות קופת IL — דולר/);
    assert.match(ilsPdf, /פירוט תנועות קופת IL — שקל/);
    assert.match(usdPdf, /300\.00/);
    const route = readFileSync("src/app/api/cash-flow/il-cash-history-export/route.ts", "utf8");
    assert.match(route, /loadIlCashHistoryAction/);
    assert.match(route, /ilCashHistorySheet/);
    assert.match(route, /ilCashHistoryPdfHtml/);
  });

  it("does not treat converted shekel receipts as IL USD cash", () => {
    const result = projectWeek(
      week({ week: "AH-1", intake: { BANK_TRANSFER_ILS: 3000, CREDIT_CARD_ILS: 300, CHECK_ILS: 300, CASH_ILS: 300 } }),
      emptyBooks(),
    );
    assert.equal(result.books.IL_USD.closing, 0);
    assert.equal(result.books.IL_ILS.closing, 3600);
    assert.equal(result.books.IL_CASH_ILS.closing, 300);
    assert.equal(result.books.PS_ILS.closing, 0);
  });

  it("credits every IL purchase to cash, including a tracked purchase that was not allocated", () => {
    const facts = week({
      week: "AH-1",
      fx: [{ id: "tracked", track: "IL", ilsAmount: 3000, usdReceived: 1000, rate: 3, commissionUsd: 0, commissionIls: 0, remainderBankIls: 0, allocationTracked: true, usdToCash: 0 }],
    });
    const result = projectWeek(facts, { ...emptyBooks(), IL_ILS: 3000 });
    assert.equal(result.books.IL_USD.closing, 1000);
  });

  it("follows the complete IL example: purchase, shekel commission, then cash transfer", () => {
    const afterPurchase = projectWeek(
      week({ week: "AH-1", fx: [ilFx(500, 2000)] }),
      { ...emptyBooks(), IL_ILS: 2830, IL_USD: 300 },
    );
    assert.equal(afterPurchase.books.IL_ILS.closing, 830);
    assert.equal(afterPurchase.books.IL_USD.closing, 800);
    const afterFee = projectWeek(
      week({
        week: "AH-1",
        fx: [ilFx(500, 2000)],
        expenses: [{ id: "fee", amount: 100, currency: "ILS", paymentMethod: "BANK_TRANSFER", notes: "SCF|COMMISSION" }],
      }),
      { ...emptyBooks(), IL_ILS: 2830, IL_USD: 300 },
    );
    assert.equal(afterFee.books.IL_ILS.closing, 730);
    assert.equal(afterFee.books.IL_USD.closing, 800);
    const afterTransfer = projectWeek(
      week({
        week: "AH-1",
        fx: [ilFx(500, 2000)],
        expenses: [{ id: "fee", amount: 100, currency: "ILS", paymentMethod: "BANK_TRANSFER", notes: "SCF|COMMISSION" }],
        turkey: [{ id: "tr", type: "TRANSFER_TO_TURKEY", currency: "USD", amount: 600, reference: "IL", metadata: { commissionDeducted: true, fromUsd: 600, assignedFxUsd: 0 } }],
      }),
      { ...emptyBooks(), IL_ILS: 2830, IL_USD: 300 },
    );
    assert.equal(afterTransfer.books.IL_ILS.closing, 730);
    assert.equal(afterTransfer.books.IL_USD.closing, 200);
  });
});
