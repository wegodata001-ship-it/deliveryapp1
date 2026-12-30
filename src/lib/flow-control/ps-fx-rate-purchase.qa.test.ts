/**
 * QA — PS FX purchase from shekels and rate, then proposed Turkey and bank transfers.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  emptyBooks,
  projectWeek,
  proposedPsBankTransferIls,
  psFxPurchaseQuote,
  type WeekFacts,
} from "@/lib/flow-control/simple-cash-flow";
import {
  buildWeekWorkState,
  emptyWorkSideDraft,
  planWorkScreen,
  purchasedUsdFromIls,
} from "@/lib/flow-control/work-screen-plan";
import { cashWeekFlowWhere, requireExplicitCountryScope } from "@/lib/country-data-scope";

function week(partial: Partial<WeekFacts> & { week: string }): WeekFacts {
  return {
    intake: {},
    expenses: [],
    fx: [],
    turkey: [],
    ...partial,
  };
}

function psFx(ilsAmount: number, rate: number, id: string) {
  return {
    id,
    track: "PS" as const,
    ilsAmount,
    usdReceived: purchasedUsdFromIls(ilsAmount, rate),
    rate,
    commissionUsd: 0,
    commissionIls: 0,
    remainderBankIls: 0,
  };
}

describe("QA: PS FX purchase by rate", () => {
  it("calculates purchased dollars as shekels divided by the purchase rate", () => {
    const quote = psFxPurchaseQuote({
      availableIls: 3650,
      availableUsd: 0,
      ilsAmount: 3000,
      rate: 3,
    });
    assert.equal(quote.purchasedUsd, 1000);
    assert.equal(quote.rate, 3);
    assert.equal(quote.ilsAfter, 650);
    assert.equal(quote.proposedBankIls, 650);
  });

  it("keeps leftover shekels after a partial purchase", () => {
    const quote = psFxPurchaseQuote({
      availableIls: 3650,
      availableUsd: 10,
      ilsAmount: 3000,
      rate: 3,
    });
    assert.equal(quote.ilsAfter, 650);
    assert.equal(quote.usdAfter, 1010);
    const saved = projectWeek(
      week({ week: "AH-1", fx: [psFx(3000, 3, "ps-1")] }),
      { ...emptyBooks(), PS_ILS: 3650, PS_USD: 10 },
    );
    assert.equal(saved.books.PS_ILS.closing, 650);
    assert.equal(saved.books.PS_USD.closing, 1010);
  });

  it("allows buying the entire shekel balance and proposes no bank transfer", () => {
    const quote = psFxPurchaseQuote({
      availableIls: 3000,
      availableUsd: 0,
      ilsAmount: 3000,
      rate: 3,
    });
    assert.equal(quote.purchasedUsd, 1000);
    assert.equal(quote.ilsAfter, 0);
    assert.equal(quote.proposedBankIls, 0);
  });

  it("allows a purchase above the available shekel balance and proposes no bank transfer", () => {
    const quote = psFxPurchaseQuote({
      availableIls: 400,
      availableUsd: 0,
      ilsAmount: 1000,
      rate: 3,
    });
    assert.equal(quote.purchasedUsd, 333.33);
    assert.equal(quote.ilsAfter, -600);
    assert.equal(quote.proposedBankIls, 0);
    const saved = projectWeek(
      week({ week: "AH-1", fx: [psFx(1000, 3, "ps-over")] }),
      { ...emptyBooks(), PS_ILS: 400 },
    );
    assert.equal(saved.books.PS_ILS.closing, -600);
    assert.equal(saved.books.PS_USD.closing, 333.33);
  });

  it("allows a purchase when the PS drawer is already negative", () => {
    const quote = psFxPurchaseQuote({
      availableIls: -1950,
      availableUsd: 2970.6,
      ilsAmount: 1000,
      rate: 3,
    });
    assert.equal(quote.purchasedUsd, 333.33);
    assert.equal(quote.ilsAfter, -2950);
    assert.equal(quote.proposedBankIls, 0);
    const saved = projectWeek(
      week({ week: "AH-1", fx: [psFx(1000, 3, "ps-neg")] }),
      { ...emptyBooks(), PS_ILS: -1950, PS_USD: 2970.6 },
    );
    assert.equal(saved.books.PS_ILS.closing, -2950);
    assert.equal(saved.books.PS_USD.closing, 3303.93);
  });

  it("proposes the positive leftover shekels for the bank transfer", () => {
    assert.equal(proposedPsBankTransferIls(0, 650), 650);
    assert.equal(proposedPsBankTransferIls(0, -2950), 0);
    assert.equal(proposedPsBankTransferIls(650, 200), 850);
  });

  it("adds purchased dollars to the PS Turkey transfer without counting them twice", () => {
    const plan = planWorkScreen({
      psAvailable: { usd: 200, ils: 3650 },
      ilAvailable: { usd: 0, ils: 0 },
      ps: { ...emptyWorkSideDraft(), fromUsd: 50, fxIls: 3000, fxRate: 3, commissionUsd: 10 },
      il: emptyWorkSideDraft(),
    });
    assert.equal(plan.ps.purchasedUsd, 1000);
    assert.equal(plan.ps.turkeyUsd, 1040);
    assert.equal(plan.ps.usdAfter, 150);
    assert.equal(plan.turkeyPs, 1040);
  });

  it("keeps several PS purchases in the same week and assigns them once to Turkey", () => {
    const facts = week({
      week: "AH-1",
      fx: [psFx(3000, 3, "ps-a"), psFx(1500, 3, "ps-b")],
    });
    const work = buildWeekWorkState(facts, 3.6);
    assert.equal(work.ps.fxUsd, 1500);
    assert.equal(work.ps.pendingTurkeyUsd, 1500);
    const afterTransfer = buildWeekWorkState(
      week({
        week: "AH-1",
        fx: [
          { ...psFx(3000, 3, "ps-a"), turkeyTransferId: "tr-1" },
          { ...psFx(1500, 3, "ps-b"), turkeyTransferId: "tr-1" },
        ],
        turkey: [
          {
            id: "tr-1",
            type: "TRANSFER_TO_TURKEY",
            currency: "USD",
            amount: 1500,
            reference: "PS",
            metadata: { assignedFxUsd: 1500, assignedCommissionUsd: 0, fromUsd: 0 },
          },
        ],
      }),
      3.6,
    );
    assert.equal(afterTransfer.ps.savedTurkeyUsd, 1500);
    assert.equal(afterTransfer.ps.pendingTurkeyUsd, 0);
    assert.equal(afterTransfer.ps.assignedFxUsd, 1500);
  });

  it("does not treat a saved FX purchase as a completed Turkey transfer", () => {
    const work = buildWeekWorkState(week({ week: "AH-1", fx: [psFx(3000, 3, "ps-1")] }), 3.6);
    assert.equal(work.ps.fxUsd, 1000);
    assert.equal(work.ps.pendingTurkeyUsd, 1000);
    assert.equal(work.ps.savedTurkeyUsd, 0);
  });

  it("restores saved balances after a reload and keeps IL separate", () => {
    const facts = week({
      week: "AH-1",
      intake: { CASH_ILS: 3650 },
      expenses: [{ id: "sent", amount: 3650, currency: "ILS", paymentMethod: "CASH", notes: "SCF|TRANSFER|IL_TO_PS|ILS" }],
      fx: [psFx(3000, 3, "ps-1")],
    });
    const first = projectWeek(facts, emptyBooks());
    const reloaded = projectWeek(facts, emptyBooks());
    assert.equal(reloaded.books.PS_ILS.closing, first.books.PS_ILS.closing);
    assert.equal(reloaded.books.PS_USD.closing, first.books.PS_USD.closing);
    assert.equal(reloaded.books.PS_ILS.closing, 650);
    assert.equal(reloaded.books.PS_USD.closing, 1000);
    assert.equal(reloaded.books.IL_ILS.closing, 0);
    assert.equal(reloaded.books.IL_USD.closing, 0);
  });

  it("keeps country scope required for the PS purchase books", () => {
    const tr = cashWeekFlowWhere(requireExplicitCountryScope("TR"), "AH-1");
    const cn = cashWeekFlowWhere(requireExplicitCountryScope("CN"), "AH-1");
    assert.equal(tr.countryCode_weekCode?.countryCode, "TR");
    assert.notEqual(tr.countryCode_weekCode?.countryCode, cn.countryCode_weekCode?.countryCode);
  });
});
