import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  describeWeekActivity,
  emptyBooks,
  fxPurchaseWithinBalance,
  movementRevision,
  projectWeek,
  projectWeeks,
  summarizeCashFlowWeeks,
  usdFromIls,
  weekHasActivity,
  weekSortKey,
  type WeekFacts,
} from "@/lib/flow-control/simple-cash-flow";

function week(partial: Partial<WeekFacts> & { week: string }): WeekFacts {
  return {
    intake: {},
    expenses: [],
    fx: [],
    turkey: [],
    ...partial,
  };
}

function close(facts: WeekFacts, ordersUsd = 0) {
  return projectWeek(facts, emptyBooks(), ordersUsd);
}

describe("simple cash flow", () => {
  it("1. USD cash lands in PS dollars", () => {
    const result = close(week({ week: "AH-1", intake: { CASH_USD: 100 } }));
    assert.equal(result.receipts.receivedUsd, 100);
    assert.equal(result.books.PS_USD.closing, 100);
    assert.equal(result.books.IL_USD.closing, 0);
  });

  it("2. ILS cash lands in PS shekels", () => {
    const result = close(week({ week: "AH-1", intake: { CASH_ILS: 250 } }));
    assert.equal(result.receipts.receivedCashIls, 250);
    assert.equal(result.books.PS_ILS.closing, 250);
    assert.equal(result.books.IL_ILS.closing, 0);
  });

  it("3. bank payment lands in IL shekels", () => {
    const result = close(week({ week: "AH-1", intake: { BANK_TRANSFER_ILS: 800 } }));
    assert.equal(result.receipts.transfer.ils, 800);
    assert.equal(result.books.IL_ILS.closing, 800);
    assert.equal(result.books.PS_ILS.closing, 0);
  });

  it("4. credit payment lands in IL", () => {
    const result = close(week({ week: "AH-1", intake: { CREDIT_CARD_ILS: 90, CREDIT_CARD_USD: 15 } }));
    assert.equal(result.receipts.credit.ils, 90);
    assert.equal(result.receipts.credit.usd, 15);
    assert.equal(result.books.IL_ILS.closing, 90);
    assert.equal(result.books.IL_USD.closing, 15);
  });

  it("5. check payment lands in IL", () => {
    const result = close(week({ week: "AH-1", intake: { CHECK_ILS: 40, CHECK_USD: 12 } }));
    assert.equal(result.receipts.checks.ils, 40);
    assert.equal(result.receipts.checks.usd, 12);
    assert.equal(result.books.IL_ILS.closing, 40);
    assert.equal(result.books.IL_USD.closing, 12);
  });

  it("6. PS FX converts shekels to dollars once", () => {
    const result = close(
      week({
        week: "AH-1",
        fx: [
          {
            id: "fx-ps",
            track: "PS",
            ilsAmount: 300,
            usdReceived: 100,
            rate: 3,
            commissionUsd: 0,
            commissionIls: 0,
            remainderBankIls: 0,
          },
        ],
      }),
    );
    assert.equal(usdFromIls(300, 3), 100);
    assert.equal(result.fxPurchasedUsd.PS, 100);
    assert.equal(result.books.PS_ILS.closing, -300);
    assert.equal(result.books.PS_USD.closing, 100);
    assert.equal(result.books.IL_USD.closing, 0);
  });

  it("7. IL FX converts bank shekels to IL dollars", () => {
    const result = close(
      week({
        week: "AH-1",
        fx: [
          {
            id: "fx-il",
            track: "IL",
            ilsAmount: 210,
            usdReceived: 70,
            rate: 3,
            commissionUsd: 0,
            commissionIls: 0,
            remainderBankIls: 0,
          },
        ],
      }),
    );
    assert.equal(result.fxPurchasedUsd.IL, 70);
    assert.equal(result.books.IL_ILS.closing, -210);
    assert.equal(result.books.IL_USD.closing, 70);
    assert.equal(result.books.PS_USD.closing, 0);
  });

  it("8. PS to IL transfer moves shekels and is not new income", () => {
    const before = close(week({ week: "AH-1", intake: { CASH_ILS: 500 } }));
    const after = close(
      week({
        week: "AH-1",
        intake: { CASH_ILS: 500 },
        expenses: [
          {
            id: "move-1",
            amount: 200,
            currency: "ILS",
            paymentMethod: "CASH",
            notes: "SCF|TRANSFER|PS_TO_IL|ILS",
          },
        ],
      }),
    );
    assert.equal(after.books.PS_ILS.closing, 300);
    assert.equal(after.books.IL_ILS.closing, 200);
    assert.equal(
      after.books.PS_ILS.closing + after.books.IL_ILS.closing,
      before.books.PS_ILS.closing,
    );
    assert.equal(after.receipts.receivedCashIls, 500);
  });

  it("9. Turkey transfer from PS reduces PS dollars once", () => {
    const result = close(
      week({
        week: "AH-1",
        intake: { CASH_USD: 80 },
        turkey: [{ id: "tr-ps", type: "TRANSFER_TO_TURKEY", currency: "USD", amount: 30, reference: "PS" }],
      }),
    );
    assert.equal(result.books.PS_USD.closing, 50);
    assert.equal(result.turkeyMoved.length, 1);
  });

  it("10. Turkey transfer from IL reduces IL dollars once", () => {
    const result = close(
      week({
        week: "AH-1",
        intake: { BANK_TRANSFER_USD: 80 },
        turkey: [{ id: "tr-il", type: "TRANSFER_TO_TURKEY", currency: "USD", amount: 25, reference: "IL" }],
      }),
    );
    assert.equal(result.books.IL_USD.closing, 55);
    assert.equal(result.books.PS_USD.closing, 0);
  });

  it("11. commission received increases the book once", () => {
    const result = close(
      week({
        week: "AH-1",
        expenses: [
          { id: "com-in", amount: -10, currency: "USD", paymentMethod: "CASH", notes: "SCF|COMMISSION" },
        ],
      }),
    );
    assert.equal(result.books.PS_USD.incoming, 10);
    assert.equal(result.books.PS_USD.closing, 10);
  });

  it("12. commission paid decreases the book once", () => {
    const result = close(
      week({
        week: "AH-1",
        intake: { BANK_TRANSFER_ILS: 100 },
        expenses: [
          {
            id: "com-out",
            amount: 7,
            currency: "ILS",
            paymentMethod: "BANK_TRANSFER",
            notes: "SCF|COMMISSION",
          },
        ],
      }),
    );
    assert.equal(result.books.IL_ILS.closing, 93);
    assert.equal(result.books.PS_ILS.closing, 0);
  });

  it("13. next week opens on the previous close", () => {
    const chain = projectWeeks([
      week({ week: "AH-2", intake: {} }),
      week({ week: "AH-1", intake: { CASH_USD: 40 } }),
    ]);
    assert.equal(chain["AH-1"]?.books.PS_USD.closing, 40);
    assert.equal(chain["AH-2"]?.books.PS_USD.opening, 40);
    assert.equal(chain["AH-2"]?.books.PS_USD.closing, 40);
  });

  it("14. a cancelled payment is absent from intake and from the books", () => {
    const result = close(
      week({
        week: "AH-1",
        intake: { CASH_USD: 100 },
      }),
      180,
    );
    assert.equal(result.receipts.ordersUsd, 180);
    assert.equal(result.receipts.receivedUsd, 100);
    assert.equal(result.books.PS_USD.closing, 100);
    assert.notEqual(result.receipts.ordersUsd, result.receipts.receivedUsd);
  });

  it("15. the same FX id is applied once", () => {
    const fx = {
      id: "fx-once",
      track: "PS" as const,
      ilsAmount: 90,
      usdReceived: 30,
      rate: 3,
      commissionUsd: 0,
      commissionIls: 0,
      remainderBankIls: 0,
    };
    const result = close(week({ week: "AH-1", fx: [fx, { ...fx }] }));
    assert.equal(result.books.PS_USD.closing, 30);
    assert.equal(result.books.PS_ILS.closing, -90);
    assert.equal(result.fxPurchasedUsd.PS, 30);
  });

  it("splits a payment by channel without adding the header again", () => {
    const result = close(
      week({ week: "AH-1", intake: { CASH_USD: 60, BANK_TRANSFER_USD: 40 } }),
    );
    assert.equal(result.receipts.receivedUsd, 100);
    assert.equal(result.books.PS_USD.closing, 60);
    assert.equal(result.books.IL_USD.closing, 40);
  });

  it("does not treat order debt or included commission as a receipt", () => {
    const result = close(week({ week: "AH-1", intake: { CASH_USD: 40 } }), 100);
    assert.equal(result.receipts.ordersUsd, 100);
    assert.equal(result.receipts.receivedUsd, 40);
    assert.equal(result.books.PS_USD.closing, 40);
  });

  it("keeps FX commission outside the conversion", () => {
    const result = close(
      week({
        week: "AH-1",
        fx: [
          {
            id: "fx-fee",
            track: "PS",
            ilsAmount: 300,
            usdReceived: 100,
            rate: 3,
            commissionUsd: 2,
            commissionIls: 0,
            remainderBankIls: 0,
          },
        ],
      }),
    );
    assert.equal(result.books.PS_USD.closing, 98);
    assert.equal(result.books.PS_ILS.closing, -300);
  });

  it("does not assign a Turkey transfer that has no source book", () => {
    const result = close(
      week({
        week: "AH-1",
        intake: { CASH_USD: 20 },
        turkey: [
          { id: "tr-none", type: "TRANSFER_TO_TURKEY", currency: "USD", amount: 20, reference: null },
        ],
      }),
    );
    assert.equal(result.books.PS_USD.closing, 20);
    assert.equal(result.turkeyUnsourced, 1);
    assert.equal(result.turkeyMoved.length, 0);
  });

  it("refuses a conversion without a positive rate", () => {
    assert.equal(usdFromIls(100, 0), null);
    assert.equal(usdFromIls(100, -2), null);
  });
});

describe("cash flow week range", () => {
  const facts: WeekFacts[] = [
    week({ week: "AH-117", intake: { CASH_USD: 10, CASH_ILS: 300 } }),
    week({ week: "AH-118" }),
    week({
      week: "AH-119",
      intake: { CASH_USD: 5 },
      fx: [
        {
          id: "fx-ps-119",
          track: "PS",
          ilsAmount: 150,
          usdReceived: 50,
          rate: 3,
          commissionUsd: 0,
          commissionIls: 0,
          remainderBankIls: 0,
        },
      ],
    }),
  ];

  function rows() {
    const projected = projectWeeks(facts);
    return facts.map((fact) => {
      const current = projected[fact.week]!;
      return {
        week: fact.week,
        empty: !weekHasActivity(fact),
        ordersUsd: 0,
        receipts: current.receipts,
        books: current.books,
        fxPurchasedUsd: current.fxPurchasedUsd,
        activity: describeWeekActivity(fact),
      };
    });
  }

  it("keeps every week in chronological order, including an empty week", () => {
    const codes = ["AH-117", "AH-118", "AH-119", "AH-130"];
    const sorted = [...codes].sort((a, b) => weekSortKey(a) - weekSortKey(b));
    assert.deepEqual(sorted, codes);
    assert.equal(weekSortKey("AH-130") > weekSortKey("AH-117"), true);
    assert.equal(weekSortKey("AH-130") < weekSortKey("AH-117"), false);
    const view = rows();
    assert.deepEqual(
      view.map((row) => row.week),
      ["AH-117", "AH-118", "AH-119"],
    );
    assert.equal(view[1]?.empty, true);
    assert.equal(view[1]?.books.PS_USD.closing, 10);
    assert.equal(view[1]?.receipts.receivedUsd, 0);
  });

  it("sums period activity and keeps only the last closing balance", () => {
    const summary = summarizeCashFlowWeeks(rows());
    assert.equal(summary.receivedUsd, 15);
    assert.equal(summary.receivedCashIls, 300);
    assert.equal(summary.fxPurchasedUsd.PS, 50);
    assert.equal(summary.fxIls.PS, 150);
    assert.equal(summary.emptyWeekCount, 1);
    assert.equal(summary.closingWeek, "AH-119");
    assert.equal(summary.closing.PS_USD, 65);
    assert.equal(summary.closing.PS_ILS, 150);
    assert.equal(summary.closing.IL_USD, 0);
    assert.equal(summary.closing.IL_ILS, 0);
    const summedClosings = rows().reduce((sum, row) => sum + row.books.PS_USD.closing, 0);
    assert.notEqual(summary.closing.PS_USD, summedClosings);
  });

  it("matches the classic activity figures to the same projection", () => {
    const view = rows();
    const last = view[2]!;
    assert.equal(last.activity.fxPs.usd, last.fxPurchasedUsd.PS);
    assert.equal(last.activity.fxPs.ils, 150);
    assert.equal(last.activity.fxPs.rate, 3);
    assert.equal(last.receipts.receivedUsd, 5);
    assert.equal(last.books.PS_USD.closing, 65);
    assert.equal(last.books.IL_USD.closing, 0);
    assert.equal(last.books.IL_ILS.closing, 0);
  });

  it("changes the revision when a movement is added", () => {
    const before = movementRevision(facts[0]!, 0);
    const after = movementRevision(
      week({
        week: "AH-117",
        intake: { CASH_USD: 10, CASH_ILS: 300 },
        fx: [
          {
            id: "later",
            track: "IL",
            ilsAmount: 30,
            usdReceived: 10,
            rate: 3,
            commissionUsd: 0,
            commissionIls: 0,
            remainderBankIls: 0,
          },
        ],
      }),
      0,
    );
    assert.notEqual(before, after);
  });

  it("keeps a PS purchase on the PS books and an IL purchase on the IL books", () => {
    const ps = close(
      week({
        week: "AH-120",
        intake: { CASH_ILS: 400 },
        fx: [
          {
            id: "ps",
            track: "PS",
            ilsAmount: 100,
            usdReceived: 25,
            rate: 4,
            commissionUsd: 0,
            commissionIls: 0,
            remainderBankIls: 20,
          },
        ],
      }),
    );
    assert.equal(ps.books.PS_ILS.closing, 280);
    assert.equal(ps.books.PS_USD.closing, 25);
    assert.equal(ps.books.IL_USD.closing, 0);
    assert.equal(ps.books.IL_ILS.closing, 20);
    const il = close(
      week({
        week: "AH-120",
        intake: { BANK_TRANSFER_ILS: 400 },
        fx: [
          {
            id: "il",
            track: "IL",
            ilsAmount: 100,
            usdReceived: 25,
            rate: 4,
            commissionUsd: 0,
            commissionIls: 0,
            remainderBankIls: 0,
          },
        ],
      }),
    );
    assert.equal(il.books.IL_ILS.closing, 300);
    assert.equal(il.books.IL_USD.closing, 25);
    assert.equal(il.books.PS_ILS.closing, 0);
    assert.equal(il.books.PS_USD.closing, 0);
  });

  it("blocks a purchase above the shekel balance of that book", () => {
    assert.equal(fxPurchaseWithinBalance(150, 150), true);
    assert.equal(fxPurchaseWithinBalance(150, 150.02), false);
    assert.equal(fxPurchaseWithinBalance(0, 1), false);
    assert.equal(fxPurchaseWithinBalance(10, 0), false);
  });
});
