import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  chainCashFlowWeeks,
  computeCashFlow,
  computeCashFlowRange,
  computeCashFlowWeek,
  emptyCashFlowMovements,
  openingFromBooks,
  purchasedUsdFromFx,
} from "@/lib/flow-control/cash-flow-formulas";
import { emptyBooks, type WeekFacts } from "@/lib/flow-control/simple-cash-flow";

function week(partial: Partial<WeekFacts> & { week: string }): WeekFacts {
  return { intake: {}, expenses: [], fx: [], turkey: [], ...partial };
}

function sent(id: string, currency: "USD" | "ILS", amount: number) {
  return { id, amount, currency, paymentMethod: "CASH", notes: `SCF|TRANSFER|IL_TO_PS|${currency}` };
}

function toBank(id: string, amount: number) {
  return { id, amount, currency: "ILS" as const, paymentMethod: "CASH", notes: "SCF|TRANSFER|PS_TO_IL|ILS" };
}

function commission(id: string, amount: number, side: "PS" | "IL") {
  return {
    id,
    amount,
    currency: side === "PS" ? ("USD" as const) : ("ILS" as const),
    paymentMethod: side === "PS" ? "CASH" : "BANK_TRANSFER",
    notes: "SCF|COMMISSION",
  };
}

function fx(id: string, track: "PS" | "IL", ils: number, rate: number) {
  return {
    id,
    track,
    ilsAmount: ils,
    usdReceived: purchasedUsdFromFx({ ilsAmount: ils, rate, usdReceived: 0 }),
    rate,
    commissionUsd: 0,
    commissionIls: 0,
    remainderBankIls: 0,
  };
}

function turkey(id: string, source: "PS" | "IL", amount: number) {
  return { id, type: "TRANSFER_TO_TURKEY", currency: "USD" as const, amount, reference: source };
}

describe("cash flow formulas", () => {
  it("applies the PS and IL cash formulas on a single week", () => {
    const result = computeCashFlowWeek(
      week({
        week: "AH-155",
        intake: {
          CASH_USD: 80,
          CASH_ILS: 500,
          BANK_TRANSFER_USD: 40,
          BANK_TRANSFER_ILS: 200,
          CREDIT_CARD_ILS: 30,
          CHECK_ILS: 20,
        },
        expenses: [
          sent("s-usd", "USD", 50),
          sent("s-ils", "ILS", 300),
          toBank("bank", 70),
          commission("c-ps", 4, "PS"),
          commission("c-il", 6, "IL"),
        ],
        fx: [fx("ps", "PS", 90, 3), fx("il", "IL", 120, 4)],
        turkey: [turkey("tr-ps", "PS", 10), turkey("tr-il", "IL", 8)],
      }),
      { ...emptyBooks(), PS_USD: 15, PS_ILS: 25, IL_CASH_USD: 5, IL_CASH_ILS: 7, IL_USD: 9, IL_ILS: 11 },
    );

    assert.equal(result.movements.psPurchasedUsd, 30);
    assert.equal(result.movements.ilPurchasedUsd, 30);
    assert.equal(result.closing.PS_ILS, 25 + 300 - 90 - 70);
    assert.equal(result.closing.PS_USD, 15 + 50 + 30 - 4 - 10);
    assert.equal(result.closing.IL_CASH_ILS, 7 + 500 - 300);
    assert.equal(result.closing.IL_CASH_USD, 5 + 80 - 50);
    assert.equal(result.closing.IL_ILS, 11 + 200 + 30 + 20 + 70 - 120 - 6);
    assert.equal(result.closing.IL_USD, 9 + 40 + 30 - 8);
    assert.equal(result.availableUsd.PS, 15 + 50 + 30 - 4);
    assert.equal(result.availableUsd.IL, 9 + 40 + 30);
    assert.equal(result.availableUsd.PS, result.closing.PS_USD + result.movements.psTurkeyUsd);
    assert.equal(result.availableUsd.IL, result.closing.IL_USD + result.movements.ilTurkeyUsd);
  });

  it("calculates each FX purchase from its own rate", () => {
    assert.equal(purchasedUsdFromFx({ ilsAmount: 3000, rate: 3, usdReceived: 1 }), 1000);
    assert.equal(purchasedUsdFromFx({ ilsAmount: 6000, rate: 4, usdReceived: 1 }), 1500);
    assert.equal(purchasedUsdFromFx({ ilsAmount: 0, rate: 3, usdReceived: 12000 }), 12000);
    const result = computeCashFlowWeek(
      week({
        week: "AH-151",
        fx: [fx("a", "PS", 3000, 3), fx("b", "PS", 6000, 4), fx("c", "IL", 4000, 5)],
      }),
      emptyBooks(),
    );
    assert.equal(result.movements.psPurchasedUsd, 2500);
    assert.equal(result.movements.ilPurchasedUsd, 800);
    assert.notEqual(result.movements.psPurchasedUsd, (3000 + 6000) / ((3 + 4) / 2));
  });

  it("keeps negative balances and carries them into the next week", () => {
    const chained = chainCashFlowWeeks([
      week({
        week: "AH-150",
        intake: { CASH_USD: 10, CASH_ILS: 20 },
        expenses: [sent("s-usd", "USD", 15), sent("s-ils", "ILS", 25)],
      }),
      week({ week: "AH-151" }),
    ]);
    assert.equal(chained[0]?.closing.IL_CASH_USD, -5);
    assert.equal(chained[0]?.closing.IL_CASH_ILS, -5);
    assert.equal(chained[1]?.opening.ilCashUsd, -5);
    assert.equal(chained[1]?.opening.ilCashIls, -5);
    assert.equal(chained[1]?.closing.IL_CASH_USD, -5);
  });

  it("computes AH-150 through AH-155 from the first opening and summed movements", () => {
    const weeks = [
      week({ week: "AH-150", intake: { CASH_USD: 100, BANK_TRANSFER_USD: 20 }, expenses: [sent("150-usd", "USD", 40)] }),
      week({ week: "AH-151", intake: { CASH_ILS: 90 }, expenses: [sent("151-ils", "ILS", 30), toBank("151-bank", 10)] }),
      week({ week: "AH-152", fx: [fx("152-ps", "PS", 60, 3), fx("152-il", "IL", 50, 5)] }),
      week({ week: "AH-153", expenses: [commission("153-ps", 2, "PS"), commission("153-il", 3, "IL")] }),
      week({ week: "AH-154", turkey: [turkey("154-ps", "PS", 7), turkey("154-il", "IL", 4)] }),
      week({ week: "AH-155", intake: { BANK_TRANSFER_ILS: 15, CREDIT_CARD_ILS: 5, CHECK_ILS: 4, CASH_USD: 6 } }),
    ];
    const initial = { ...emptyBooks(), PS_USD: 12, PS_ILS: 8, IL_CASH_USD: 3, IL_CASH_ILS: 4, IL_USD: 6, IL_ILS: 9 };
    const chained = chainCashFlowWeeks(weeks, initial);
    const range = computeCashFlowRange(chained);
    const summedClosings = chained.reduce((sum, row) => sum + row.closing.PS_USD, 0);

    assert.equal(range.from, "AH-150");
    assert.equal(range.to, "AH-155");
    assert.deepEqual(range.opening, openingFromBooks(initial));
    assert.equal(range.movements.receivedUsd, 106);
    assert.equal(range.movements.sentUsd, 40);
    assert.equal(range.movements.psPurchasedUsd, 20);
    assert.equal(range.movements.ilPurchasedUsd, 10);
    assert.equal(range.closing.PS_USD, chained[chained.length - 1]?.closing.PS_USD);
    assert.equal(range.closing.PS_ILS, chained[chained.length - 1]?.closing.PS_ILS);
    assert.equal(range.closing.IL_USD, chained[chained.length - 1]?.closing.IL_USD);
    assert.equal(range.closing.IL_ILS, chained[chained.length - 1]?.closing.IL_ILS);
    assert.notEqual(range.closing.PS_USD, summedClosings);
    assert.equal(range.availableUsd.PS, 12 + 40 + 20 - 2);
    assert.equal(range.availableUsd.IL, 6 + 20 + 10);
    assert.equal(range.closing.PS_USD, range.availableUsd.PS - 7);
    assert.equal(range.closing.IL_USD, range.availableUsd.IL - 4);

    const single = computeCashFlowRange([chained[0]!]);
    assert.equal(single.closing.PS_USD, chained[0]?.closing.PS_USD);
    assert.equal(single.availableUsd.PS, chained[0]?.availableUsd.PS);
    assert.deepEqual(
      computeCashFlow("AH-150", single.opening, single.movements).closing,
      chained[0]?.closing,
    );
    assert.equal(emptyCashFlowMovements().psPurchasedUsd, 0);
  });
});
