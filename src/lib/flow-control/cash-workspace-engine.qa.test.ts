import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildCashWorkspaceWeek,
  cashWorkspaceFromWeeks,
  previewCashWorkspaceWeek,
  purchasedUsdFromRate,
} from "@/lib/flow-control/cash-workspace-engine";
import { chainCashFlowWeeks } from "@/lib/flow-control/cash-flow-formulas";
import {
  emptyBooks,
  projectWeek,
  projectWeeks,
  roundMoney,
  type WeekFacts,
} from "@/lib/flow-control/simple-cash-flow";

function week(partial: Partial<WeekFacts> & { week: string }): WeekFacts {
  return { intake: {}, expenses: [], fx: [], turkey: [], ...partial };
}

function sent(id: string, currency: "USD" | "ILS", amount: number) {
  return {
    id,
    amount,
    currency,
    paymentMethod: "CASH",
    notes: `SCF|TRANSFER|IL_TO_PS|${currency}`,
  };
}

function toBank(id: string, amount: number) {
  return {
    id,
    amount,
    currency: "ILS" as const,
    paymentMethod: "CASH",
    notes: "SCF|TRANSFER|PS_TO_IL|ILS",
  };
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
    usdReceived: purchasedUsdFromRate(ils, rate),
    rate,
    commissionUsd: 0,
    commissionIls: 0,
    remainderBankIls: 0,
  };
}

function turkey(id: string, source: "PS" | "IL", amount: number) {
  return { id, type: "TRANSFER_TO_TURKEY", currency: "USD" as const, amount, reference: source };
}

function view(facts: WeekFacts, opening = emptyBooks()) {
  const projection = projectWeek(facts, opening);
  return { projection, workspace: buildCashWorkspaceWeek(facts, projection) };
}

describe("cash workspace financial engine", () => {
  it("lands cash receipts in IL cash drawers and keeps bank methods in the bank", () => {
    const { projection } = view(
      week({
        week: "AH-1",
        intake: { CASH_USD: 80, CASH_ILS: 200, BANK_TRANSFER_ILS: 50, CREDIT_CARD_ILS: 10, CHECK_ILS: 5, BANK_TRANSFER_USD: 12 },
      }),
    );
    assert.equal(projection.books.IL_CASH_USD.closing, 80);
    assert.equal(projection.books.IL_CASH_ILS.closing, 200);
    assert.equal(projection.books.PS_USD.closing, 0);
    assert.equal(projection.books.PS_ILS.closing, 0);
    assert.equal(projection.books.IL_USD.closing, 12);
    assert.equal(projection.books.IL_ILS.closing, 65);
  });

  it("moves sent cash from IL drawers to PS once", () => {
    const { projection, workspace } = view(
      week({
        week: "AH-1",
        intake: { CASH_USD: 80, CASH_ILS: 200 },
        expenses: [sent("s-usd", "USD", 30), sent("s-ils", "ILS", 50)],
      }),
    );
    assert.equal(projection.books.IL_CASH_USD.closing, 50);
    assert.equal(projection.books.PS_USD.closing, 30);
    assert.equal(projection.books.IL_CASH_ILS.closing, 150);
    assert.equal(projection.books.PS_ILS.closing, 50);
    assert.equal(workspace.ps.sentUsd, 30);
    assert.equal(workspace.ps.receivedUsd, 80);
  });

  it("buys PS FX at the entered rate and does not count the conversion twice", () => {
    assert.equal(purchasedUsdFromRate(12000, 3), 4000);
    const { projection, workspace } = view(
      week({
        week: "AH-1",
        intake: { CASH_ILS: 12000 },
        expenses: [sent("s-ils", "ILS", 12000)],
        fx: [fx("fx-ps", "PS", 12000, 3)],
      }),
    );
    assert.equal(projection.books.PS_ILS.closing, 0);
    assert.equal(projection.books.PS_USD.closing, 4000);
    assert.equal(workspace.ps.purchasedUsd, 4000);
    assert.equal(workspace.ps.availableUsd, 4000);
  });

  it("keeps PS and IL FX purchases independent and supports several rates", () => {
    const { projection, workspace } = view(
      week({
        week: "AH-1",
        intake: { CASH_ILS: 9000, BANK_TRANSFER_ILS: 40000 },
        expenses: [sent("s-ils", "ILS", 9000)],
        fx: [fx("ps-1", "PS", 3000, 3), fx("ps-2", "PS", 6000, 4), fx("il-1", "IL", 40000, 3)],
      }),
    );
    assert.equal(workspace.ps.purchasedUsd, 2500);
    assert.equal(workspace.il.purchasedUsd, 13333.33);
    assert.equal(projection.books.PS_USD.closing, 2500);
    assert.equal(projection.books.IL_USD.closing, 13333.33);
    assert.equal(projection.books.PS_ILS.closing, 0);
    assert.equal(projection.books.IL_ILS.closing, 0);
    assert.equal(projection.books.IL_CASH_ILS.closing, 0);
  });

  it("moves shekels from PS cash to the IL bank as one two-sided transfer", () => {
    const { projection } = view(
      week({
        week: "AH-1",
        intake: { CASH_ILS: 6000 },
        expenses: [sent("s-ils", "ILS", 6000), toBank("bank", 6000)],
      }),
    );
    assert.equal(projection.books.PS_ILS.closing, 0);
    assert.equal(projection.books.IL_ILS.closing, 6000);
    assert.equal(projection.books.IL_CASH_ILS.closing, 0);
  });

  it("deducts Turkey transfers only from the source dollar book", () => {
    const { projection, workspace } = view(
      week({
        week: "AH-1",
        intake: { CASH_USD: 100, BANK_TRANSFER_USD: 40 },
        expenses: [sent("s-usd", "USD", 100)],
        turkey: [turkey("tr-ps", "PS", 25), turkey("tr-il", "IL", 10)],
      }),
    );
    assert.equal(projection.books.PS_USD.closing, 75);
    assert.equal(projection.books.IL_USD.closing, 30);
    assert.equal(projection.books.IL_CASH_USD.closing, 0);
    assert.equal(workspace.turkeyTotalUsd, 35);
  });

  it("deducts PS commission from PS dollars and IL commission from bank shekels", () => {
    const { projection, workspace } = view(
      week({
        week: "AH-1",
        intake: { CASH_USD: 50, BANK_TRANSFER_ILS: 100 },
        expenses: [sent("s-usd", "USD", 50), commission("c-ps", 4, "PS"), commission("c-il", 7, "IL")],
      }),
    );
    assert.equal(projection.books.PS_USD.closing, 46);
    assert.equal(workspace.ps.availableUsd, 46);
    assert.equal(projection.books.IL_ILS.closing, 93);
    assert.equal(workspace.il.availableUsd, 0);
  });

  it("carries six closing balances into the next opening, including negatives", () => {
    const facts = [
      week({
        week: "AH-1",
        intake: { CASH_USD: 10, CASH_ILS: 20, BANK_TRANSFER_USD: 5, BANK_TRANSFER_ILS: 8 },
        expenses: [sent("s1u", "USD", 15), sent("s1i", "ILS", 25)],
      }),
      week({ week: "AH-2" }),
      week({ week: "AH-3", intake: { CASH_USD: 1 } }),
    ];
    const chained = projectWeeks(facts);
    assert.equal(chained["AH-1"]?.books.PS_USD.closing, 15);
    assert.equal(chained["AH-1"]?.books.IL_CASH_USD.closing, -5);
    assert.equal(chained["AH-2"]?.books.PS_USD.opening, 15);
    assert.equal(chained["AH-2"]?.books.PS_ILS.opening, 25);
    assert.equal(chained["AH-2"]?.books.IL_CASH_USD.opening, -5);
    assert.equal(chained["AH-2"]?.books.IL_CASH_ILS.opening, -5);
    assert.equal(chained["AH-2"]?.books.IL_USD.opening, 5);
    assert.equal(chained["AH-2"]?.books.IL_ILS.opening, 8);
    assert.equal(chained["AH-3"]?.books.IL_CASH_USD.opening, -5);
    assert.equal(chained["AH-3"]?.books.IL_CASH_USD.closing, -4);
  });

  it("does not mix shekels and dollars and ignores a duplicated FX id", () => {
    const purchase = fx("once", "PS", 90, 3);
    const { projection } = view(
      week({
        week: "AH-1",
        intake: { CASH_USD: 10, CASH_ILS: 90 },
        expenses: [sent("s-ils", "ILS", 90)],
        fx: [purchase, { ...purchase }],
      }),
    );
    assert.equal(projection.books.PS_USD.closing, 30);
    assert.equal(projection.books.PS_ILS.closing, 0);
    assert.equal(projection.books.IL_CASH_USD.closing, 10);
    assert.equal(projection.fxPurchasedUsd.PS, 30);
  });

  it("recomputes later weeks after an authorized change in a previous week", () => {
    const first = week({
      week: "AH-1",
      intake: { CASH_USD: 40 },
      expenses: [sent("s", "USD", 40)],
    });
    const second = week({ week: "AH-2" });
    const before = projectWeeks([first, second]);
    const after = projectWeeks([
      week({
        week: "AH-1",
        intake: { CASH_USD: 40 },
        expenses: [sent("s", "USD", 10)],
      }),
      second,
    ]);
    assert.equal(before["AH-2"]?.books.PS_USD.opening, 40);
    assert.equal(after["AH-1"]?.books.PS_USD.closing, 10);
    assert.equal(after["AH-2"]?.books.PS_USD.opening, 10);
    assert.equal(after["AH-2"]?.books.IL_CASH_USD.opening, 30);
  });

  it("matches the corrected Excel closings for AH-155 and AH-156", () => {
    const ah155 = week({
      week: "AH-155",
      intake: {
        CASH_USD: 2000,
        CASH_ILS: 3000,
        BANK_TRANSFER_ILS: 10900,
        BANK_TRANSFER_USD: 0,
      },
      expenses: [
        sent("155-usd", "USD", 1000),
        sent("155-ils", "ILS", 2000),
        toBank("155-bank", 1000),
        commission("155-ps-fee", 100, "PS"),
      ],
      fx: [fx("155-ps", "PS", 0, 3), fx("155-il", "IL", 1000, 3)].filter((row) => row.ilsAmount > 0),
      turkey: [turkey("155-tr-ps", "PS", 12000)],
    });
    const ah155Purchased = 12000;
    ah155.fx = [
      {
        id: "155-ps",
        track: "PS",
        ilsAmount: 0,
        usdReceived: ah155Purchased,
        rate: 3,
        commissionUsd: 0,
        commissionIls: 0,
        remainderBankIls: 0,
      },
      fx("155-il", "IL", 1000, 3),
    ];
    const first = view(ah155);
    assert.equal(first.workspace.ps.cashUsd, 900);
    assert.equal(first.workspace.ps.cashIls, 1000);
    assert.equal(first.workspace.ps.cashIlUsd, 1000);
    assert.equal(first.workspace.ps.cashIlIls, 1000);
    assert.equal(first.workspace.ps.availableUsd, 12900);
    assert.equal(first.projection.books.IL_USD.closing, 333.33);
    assert.equal(first.projection.books.IL_ILS.closing, 10900);

    const ah156 = week({
      week: "AH-156",
      intake: { CASH_USD: 500, CASH_ILS: 6500 },
      expenses: [sent("156-ils", "ILS", 5000), toBank("156-bank", 7500)],
      fx: [
        {
          id: "156-ps",
          track: "PS",
          ilsAmount: 0,
          usdReceived: 24016.67,
          rate: 3,
          commissionUsd: 0,
          commissionIls: 0,
          remainderBankIls: 0,
        },
      ],
      turkey: [turkey("156-tr-ps", "PS", 24900)],
    });
    const chained = projectWeeks([ah155, ah156]);
    const second = buildCashWorkspaceWeek(ah156, chained["AH-156"]!);
    assert.equal(chained["AH-156"]?.books.PS_USD.opening, 900);
    assert.equal(chained["AH-156"]?.books.IL_ILS.opening, 10900);
    assert.notEqual(chained["AH-156"]?.books.IL_ILS.opening, 11000);
    assert.equal(second.ps.cashUsd, 16.67);
    assert.equal(second.ps.cashIls, -1500);
    assert.equal(second.ps.cashIlUsd, 1500);
    assert.equal(second.ps.cashIlIls, 2500);
    assert.equal(second.ps.availableUsd, 24916.67);
  });

  it("previews unsaved workspace amounts from the same engine", () => {
    const facts = week({ week: "AH-1", intake: { CASH_USD: 20 } });
    const preview = previewCashWorkspaceWeek(
      facts,
      emptyBooks(),
      {
        sentUsd: 5,
        sentIls: 0,
        toBankIls: 0,
        psCommissionUsd: 1,
        ilCommissionIls: 0,
        psTurkeyUsd: 2,
        ilTurkeyUsd: 0,
      },
    );
    assert.equal(preview.workspace.ps.cashIlUsd, 15);
    assert.equal(preview.workspace.ps.availableUsd, 4);
    assert.equal(preview.workspace.ps.cashUsd, 2);
    assert.equal(preview.calc.closing.PS_USD, preview.workspace.ps.cashUsd);
    assert.equal(preview.workspace.ps.availableUsd, preview.calc.availableUsd.PS);
  });

  it("shows one range view from the first opening, summed movements, and last closing", () => {
    const weeks = chainCashFlowWeeks([
      week({ week: "AH-150", intake: { CASH_USD: 40, CASH_ILS: 10 } }),
      week({
        week: "AH-151",
        intake: { CASH_USD: 15, BANK_TRANSFER_USD: 8 },
        expenses: [sent("151-usd", "USD", 5)],
      }),
    ]);
    const view = cashWorkspaceFromWeeks(weeks);
    assert.equal(view.ps.openingIlUsd, weeks[0]?.opening.ilCashUsd);
    assert.equal(view.ps.cashIlUsd, weeks[1]?.closing.IL_CASH_USD);
    assert.equal(view.ps.receivedUsd, 55);
    assert.equal(view.ps.sentUsd, 5);
    assert.equal(view.il.transferUsd, 8);
    assert.notEqual(view.ps.cashIlUsd, (weeks[0]?.closing.IL_CASH_USD ?? 0) + (weeks[1]?.closing.IL_CASH_USD ?? 0));
    assert.equal(view.il.availableUsd, weeks[0]!.opening.ilBankUsd + 8);
  });
});
