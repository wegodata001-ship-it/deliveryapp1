import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeFxUsdReceived } from "@/lib/flow-control/flow-calculation-service";
import {
  accumulateTurkeySettlement,
  cashFlowFxPurchasePreview,
  commissionMovement,
  describeWeekActivity,
  emptyBooks,
  fxPurchaseWithinBalance,
  ilBookBridges,
  ilFxRate,
  ilFxWeekSummary,
  ilBankIlsReceipts,
  ilIlsBankBreakdown,
  methodTotals,
  movementCharge,
  movementWithinBalance,
  psUsdTransferUsd,
  movementRevision,
  projectWeek,
  projectWeeks,
  summarizeCashFlowWeeks,
  turkeyRemainingLabel,
  turkeySettlement,
  turkeySettlementTone,
  turkeySettlementWithWeekDraft,
  turkeyTransferUsd,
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

function sentCash(facts: WeekFacts): WeekFacts {
  const expenses = [...facts.expenses];
  const usd = facts.intake.CASH_USD ?? 0;
  const ils = facts.intake.CASH_ILS ?? 0;
  if (usd) {
    expenses.push({
      id: `${facts.week}-sent-usd`,
      amount: usd,
      currency: "USD",
      paymentMethod: "CASH",
      notes: "SCF|TRANSFER|IL_TO_PS|USD",
    });
  }
  if (ils) {
    expenses.push({
      id: `${facts.week}-sent-ils`,
      amount: ils,
      currency: "ILS",
      paymentMethod: "CASH",
      notes: "SCF|TRANSFER|IL_TO_PS|ILS",
    });
  }
  return { ...facts, expenses };
}

describe("simple cash flow", () => {
  it("1. USD cash lands in IL cash dollars", () => {
    const result = close(week({ week: "AH-1", intake: { CASH_USD: 100 } }));
    assert.equal(result.receipts.receivedUsd, 100);
    assert.equal(result.books.IL_CASH_USD.closing, 100);
    assert.equal(result.books.PS_USD.closing, 0);
    assert.equal(result.books.IL_USD.closing, 0);
  });

  it("2. ILS cash lands in IL cash shekels", () => {
    const result = close(week({ week: "AH-1", intake: { CASH_ILS: 250 } }));
    assert.equal(result.receipts.receivedCashIls, 250);
    assert.equal(result.books.IL_CASH_ILS.closing, 250);
    assert.equal(result.books.PS_ILS.closing, 0);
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
    assert.equal(result.receipts.credit.usd, 0);
    assert.equal(result.receipts.receivedUsd, 0);
    assert.equal(result.books.IL_ILS.closing, 90);
    assert.equal(result.books.IL_USD.closing, 0);
  });

  it("5. check payment lands in IL", () => {
    const result = close(week({ week: "AH-1", intake: { CHECK_ILS: 40, CHECK_USD: 12 } }));
    assert.equal(result.receipts.checks.ils, 40);
    assert.equal(result.receipts.checks.usd, 0);
    assert.equal(result.receipts.receivedUsd, 0);
    assert.equal(result.books.IL_ILS.closing, 40);
    assert.equal(result.books.IL_USD.closing, 0);
  });

  it("5b. IL bank shekels include transfer, credit and checks only", () => {
    const result = close(
      week({
        week: "AH-1",
        intake: {
          CASH_ILS: 1450,
          BANK_TRANSFER_ILS: 2380,
          CREDIT_CARD_ILS: 250,
          CHECK_ILS: 200,
          BANK_TRANSFER_USD: 300,
          CASH_USD: 100,
          OTHER_ILS: 40,
        },
      }),
    );
    assert.equal(result.receipts.transfer.ils, 2380);
    assert.equal(result.receipts.credit.ils, 250);
    assert.equal(result.receipts.checks.ils, 200);
    assert.equal(ilBankIlsReceipts(result.receipts), 2830);
    assert.deepEqual(ilIlsBankBreakdown(result.receipts, 0), {
      bankIls: 2380,
      creditIls: 250,
      checksIls: 200,
      psToIlIls: 0,
      totalIls: 2830,
    });
    assert.equal(ilIlsBankBreakdown(result.receipts, 400).totalIls, 3230);
    assert.equal(result.receipts.receivedCashIls, 1450);
    assert.equal(result.receipts.transfer.usd, 300);
    assert.equal(result.books.IL_CASH_ILS.closing, 1450);
    assert.equal(result.books.PS_ILS.closing, 0);
    assert.equal(result.books.IL_ILS.closing, 2870);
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
    const before = close(sentCash(week({ week: "AH-1", intake: { CASH_ILS: 500 } })));
    const after = close(
      sentCash(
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
      ),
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
        expenses: [{ id: "sent", amount: 80, currency: "USD", paymentMethod: "CASH", notes: "SCF|TRANSFER|IL_TO_PS|USD" }],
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
    assert.equal(chain["AH-1"]?.books.IL_CASH_USD.closing, 40);
    assert.equal(chain["AH-2"]?.books.IL_CASH_USD.opening, 40);
    assert.equal(chain["AH-2"]?.books.IL_CASH_USD.closing, 40);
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
    assert.equal(result.books.IL_CASH_USD.closing, 100);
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
    assert.equal(result.receipts.receivedUsd, 60);
    assert.equal(result.receipts.transfer.usd, 40);
    assert.equal(result.books.IL_CASH_USD.closing, 60);
    assert.equal(result.books.IL_USD.closing, 40);
  });

  it("does not treat order debt or included commission as a receipt", () => {
    const result = close(week({ week: "AH-1", intake: { CASH_USD: 40 } }), 100);
    assert.equal(result.receipts.ordersUsd, 100);
    assert.equal(result.receipts.receivedUsd, 40);
    assert.equal(result.books.IL_CASH_USD.closing, 40);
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
    assert.equal(result.books.IL_CASH_USD.closing, 20);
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
    sentCash(week({ week: "AH-117", intake: { CASH_USD: 10, CASH_ILS: 300 } })),
    week({ week: "AH-118" }),
    sentCash(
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
    ),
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
        expenses: [{ id: "sent-ils", amount: 400, currency: "ILS", paymentMethod: "CASH", notes: "SCF|TRANSFER|IL_TO_PS|ILS" }],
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

  it("16. a PS dollar transfer to IL is not customer income", () => {
    const result = close(
      week({
        week: "AH-1",
        intake: { CASH_USD: 80, BANK_TRANSFER_USD: 15, BANK_TRANSFER_ILS: 20 },
        expenses: [
          { id: "sent", amount: 80, currency: "USD", paymentMethod: "CASH", notes: "SCF|TRANSFER|IL_TO_PS|USD" },
          { id: "to-il", amount: 30, currency: "USD", paymentMethod: "CASH", notes: "SCF|TRANSFER|PS_TO_IL|USD" },
        ],
      }),
    );
    assert.equal(result.books.PS_USD.closing, 50);
    assert.equal(result.books.IL_USD.closing, 45);
    assert.equal(result.receipts.receivedUsd, 80);
    assert.equal(result.receipts.transfer.usd, 15);
    assert.equal(describeWeekActivity(week({ week: "AH-1", expenses: [{ id: "to-il", amount: 30, currency: "USD", paymentMethod: "CASH", notes: "SCF|TRANSFER|PS_TO_IL|USD" }] })).psToIlUsd, 30);
    const totals = methodTotals(result.receipts);
    assert.equal(totals.usd, 15);
    assert.equal(totals.ils, 20);
  });

  it("17. a PS dollar transfer to Turkey stays out of customer receipts", () => {
    const facts = week({
      week: "AH-1",
      intake: { CASH_USD: 40 },
      expenses: [{ id: "sent", amount: 40, currency: "USD", paymentMethod: "CASH", notes: "SCF|TRANSFER|IL_TO_PS|USD" }],
      turkey: [{ id: "tr", type: "TRANSFER_TO_TURKEY", currency: "USD", amount: 15, reference: "PS" }],
    });
    const result = close(facts);
    const activity = describeWeekActivity(facts);
    assert.equal(result.books.PS_USD.closing, 25);
    assert.equal(result.receipts.receivedUsd, 40);
    assert.equal(activity.turkeyOutUsd.PS, 15);
    assert.equal(psUsdTransferUsd(activity), 15);
  });

  it("A. turkey transfer leaves 200 dollars from a 1400 opening", () => {
    const result = projectWeek(
      week({
        week: "AH-1",
        turkey: [{ id: "t1", type: "TRANSFER_TO_TURKEY", currency: "USD", amount: 1200, reference: "PS" }],
      }),
      { ...emptyBooks(), PS_USD: 1400 },
    );
    assert.equal(result.books.PS_USD.closing, 200);
    assert.equal(result.receipts.receivedUsd, 0);
  });

  it("B. FX purchase leaves 5000 shekels from a 9500 opening", () => {
    const result = projectWeek(
      week({
        week: "AH-1",
        fx: [
          {
            id: "fx",
            track: "PS",
            ilsAmount: 4500,
            usdReceived: 1000,
            rate: 4.5,
            commissionUsd: 0,
            commissionIls: 0,
            remainderBankIls: 0,
          },
        ],
      }),
      { ...emptyBooks(), PS_ILS: 9500 },
    );
    assert.equal(result.books.PS_ILS.closing, 5000);
    assert.equal(result.books.PS_USD.closing, 1000);
  });

  it("C. a PS shekel transfer to IL leaves 3000 and is not customer income", () => {
    const expense = {
      id: "bank",
      amount: 2000,
      currency: "ILS" as const,
      paymentMethod: "CASH",
      notes: "SCF|TRANSFER|PS_TO_IL|ILS",
    };
    const facts = week({ week: "AH-1", expenses: [expense] });
    const result = projectWeek(facts, { ...emptyBooks(), PS_ILS: 5000 });
    assert.equal(result.books.PS_ILS.closing, 3000);
    assert.equal(result.books.IL_ILS.closing, 2000);
    assert.equal(result.receipts.receivedCashIls, 0);
    assert.equal(describeWeekActivity(facts).psIlsOut, 0);
    assert.equal(movementCharge(expense)?.book, "PS_ILS");
    assert.equal(movementWithinBalance(5000, 2000), true);
    assert.equal(movementWithinBalance(3000, 5000), false);
  });

  it("counts a turkey transfer once even when the same movement is listed twice", () => {
    const move = { id: "t1", type: "TRANSFER_TO_TURKEY" as const, currency: "USD" as const, amount: 1200, reference: "PS" };
    const result = projectWeek(week({ week: "AH-1", turkey: [move, { ...move }] }), { ...emptyBooks(), PS_USD: 1400 });
    assert.equal(result.books.PS_USD.closing, 200);
  });

  it("subtracts cash leaving PS and a turkey transfer as two different movements", () => {
    const result = projectWeek(
      week({
        week: "AH-1",
        expenses: [{ id: "out", amount: 100, currency: "USD", paymentMethod: "CASH", notes: "SCF|PS_CASH_OUT" }],
        turkey: [{ id: "t1", type: "TRANSFER_TO_TURKEY", currency: "USD", amount: 200, reference: "PS" }],
      }),
      { ...emptyBooks(), PS_USD: 1400 },
    );
    assert.equal(result.books.PS_USD.closing, 1100);
  });

  it("IL exchange rate is shekels paid divided by dollars bought", () => {
    assert.equal(ilFxRate(10000, 30000), 3);
    assert.equal(ilFxRate(10000, 30000)!.toFixed(4), "3.0000");
    assert.equal(ilFxRate(20000, 30000), 1.5);
    assert.equal(ilFxRate(10000, 40000), 4);
    assert.equal(ilFxRate(0, 30000), null);
    assert.equal(ilFxRate(10000, 0), null);
    assert.equal(computeFxUsdReceived(30000, ilFxRate(10000, 30000)!), 10000);
  });

  it("purchase rate 2000/700 displays as 2.8571 and keeps the entered 700 dollars", () => {
    const rate = ilFxRate(700, 2000);
    assert.equal(rate!.toFixed(4), "2.8571");
    assert.equal(computeFxUsdReceived(2000, rate!), 700);
    const preview = cashFlowFxPurchasePreview({
      availableIls: 2830,
      availableUsd: 822.09,
      ilsAmount: 2000,
      usdReceived: 700,
    });
    assert.equal(preview.rate!.toFixed(4), "2.8571");
    assert.equal(preview.ilsAfter, 830);
    assert.equal(preview.usdAfter, 1522.09);
    assert.equal(fxPurchaseWithinBalance(2830, 2000), true);
    assert.equal(fxPurchaseWithinBalance(2830, 2830), true);
    assert.equal(fxPurchaseWithinBalance(2830, 2830.03), true);
  });

  it("an IL purchase credits the entered dollars once and spends the entered shekels", () => {
    const fx = {
      id: "il-new",
      track: "IL" as const,
      ilsAmount: 30000,
      usdReceived: 10000,
      rate: ilFxRate(10000, 30000)!,
      commissionUsd: 0,
      commissionIls: 0,
      remainderBankIls: 0,
    };
    const once = projectWeek(week({ week: "AH-1", fx: [fx] }), { ...emptyBooks(), IL_ILS: 40000 });
    assert.equal(once.books.IL_ILS.closing, 10000);
    assert.equal(once.books.IL_USD.closing, 10000);
    assert.equal(once.books.PS_ILS.closing, 0);
    assert.equal(once.fxPurchasedUsd.IL, 10000);
    const repeated = projectWeek(week({ week: "AH-1", fx: [fx, { ...fx }] }), { ...emptyBooks(), IL_ILS: 40000 });
    assert.equal(repeated.books.IL_USD.closing, 10000);
    assert.equal(repeated.books.IL_ILS.closing, 10000);
    assert.equal(fxPurchaseWithinBalance(20000, 30000), true);
    assert.equal(fxPurchaseWithinBalance(30000, 30000), true);
  });

  it("a PS purchase of 700 dollars spends 2000 shekels on PS only", () => {
    const first = {
      id: "ps-1",
      track: "PS" as const,
      ilsAmount: 2000,
      usdReceived: 700,
      rate: ilFxRate(700, 2000)!,
      commissionUsd: 0,
      commissionIls: 0,
      remainderBankIls: 0,
    };
    const opening = { ...emptyBooks(), PS_ILS: 2830, PS_USD: 822.09, IL_ILS: 4280, IL_USD: 4398.87 };
    const once = projectWeek(week({ week: "AH-1", fx: [first] }), opening);
    assert.equal(once.books.PS_ILS.closing, 830);
    assert.equal(once.books.PS_USD.closing, 1522.09);
    assert.equal(once.books.IL_ILS.closing, 4280);
    assert.equal(once.books.IL_USD.closing, 4398.87);
    const second = { ...first, id: "ps-2", ilsAmount: 830, usdReceived: 290.5, rate: ilFxRate(290.5, 830)! };
    const twice = projectWeek(week({ week: "AH-1", fx: [first, second] }), opening);
    assert.equal(twice.books.PS_ILS.closing, 0);
    assert.equal(twice.books.PS_USD.closing, 1812.59);
    assert.equal(twice.fxPurchasedUsd.PS, 990.5);
  });

  it("IL week summary shows the purchase, the weighted rate, and the book balance", () => {
    const one = {
      id: "buy-1",
      track: "IL" as const,
      ilsAmount: 30000,
      usdReceived: 10000,
      rate: 3,
      commissionUsd: 0,
      commissionIls: 0,
      remainderBankIls: 0,
    };
    const saved = week({
      week: "AH-1",
      fx: [one],
      turkey: [{ id: "tr", type: "TRANSFER_TO_TURKEY", currency: "USD", amount: 200, reference: "IL" }],
    });
    const projected = projectWeek(saved, { ...emptyBooks(), IL_ILS: 30000, IL_USD: 500 });
    const activity = describeWeekActivity(saved);
    const summary = ilFxWeekSummary({
      purchasedUsd: projected.fxPurchasedUsd.IL,
      paidIls: activity.fxIl.ils,
      turkeyUsd: activity.turkeyOutUsd.IL,
      availableUsd: projected.books.IL_USD.closing,
      availableIls: projected.books.IL_ILS.closing,
    });
    assert.equal(summary.purchasedUsd, 10000);
    assert.equal(summary.paidIls, 30000);
    assert.equal(summary.rate?.toFixed(4), "3.0000");
    assert.equal(summary.turkeyUsd, 200);
    assert.equal(summary.availableUsd, 10300);
    assert.equal(summary.availableIls, 0);
    assert.equal(projected.receipts.receivedUsd, 0);
    assert.notEqual(summary.availableUsd, summary.purchasedUsd);

    const second = { ...one, id: "buy-2", ilsAmount: 20000, usdReceived: 5000, rate: 4 };
    const both = week({ week: "AH-1", fx: [one, second] });
    const bothActivity = describeWeekActivity(both);
    const weighted = ilFxWeekSummary({
      purchasedUsd: bothActivity.fxIl.usd,
      paidIls: bothActivity.fxIl.ils,
      turkeyUsd: 0,
      availableUsd: 0,
      availableIls: 0,
    });
    assert.equal(weighted.purchasedUsd, 15000);
    assert.equal(weighted.paidIls, 50000);
    assert.equal(weighted.rate?.toFixed(4), "3.3333");

    const duplicated = describeWeekActivity(week({ week: "AH-1", fx: [one, { ...one }] }));
    assert.equal(duplicated.fxIl.usd, 10000);
    assert.equal(duplicated.fxIl.ils, 30000);

    const otherWeek = describeWeekActivity(week({ week: "AH-2", fx: [second] }));
    assert.equal(otherWeek.fxIl.usd, 5000);
    assert.equal(describeWeekActivity(saved).fxIl.usd, activity.fxIl.usd);
  });

  it("an IL purchase spends shekels once and a later dollar transfer to Turkey leaves those shekels", () => {
    const purchase = {
      id: "buy",
      track: "IL" as const,
      ilsAmount: 30000,
      usdReceived: 10000,
      rate: ilFxRate(10000, 30000)!,
      commissionUsd: 0,
      commissionIls: 0,
      remainderBankIls: 0,
    };
    const opening = { ...emptyBooks(), IL_ILS: 50000, IL_USD: 0 };
    const firstFacts = week({ week: "AH-1", fx: [purchase, { ...purchase }] });
    const first = projectWeek(firstFacts, opening);
    assert.equal(first.books.IL_ILS.closing, 20000);
    assert.equal(first.books.IL_USD.closing, 10000);
    assert.equal(first.receipts.receivedUsd, 0);
    const chained = projectWeeks(
      [
        week({ week: "AH-1", fx: [purchase] }),
        week({
          week: "AH-2",
          turkey: [{ id: "tr", type: "TRANSFER_TO_TURKEY", currency: "USD", amount: 8000, reference: "IL" }],
        }),
      ],
      opening,
    );
    assert.equal(chained["AH-2"]?.books.IL_ILS.opening, 20000);
    assert.equal(chained["AH-2"]?.books.IL_ILS.closing, 20000);
    assert.equal(chained["AH-2"]?.books.IL_USD.opening, 10000);
    assert.equal(chained["AH-2"]?.books.IL_USD.closing, 2000);
    const second = week({
      week: "AH-2",
      turkey: [{ id: "tr", type: "TRANSFER_TO_TURKEY", currency: "USD", amount: 8000, reference: "IL" }],
    });
    const bridge = ilBookBridges(chained["AH-2"]!.books, describeWeekActivity(second), chained["AH-2"]!.fxPurchasedUsd.IL);
    assert.equal(bridge.ils.fx, 0);
    assert.equal(bridge.ils.closing, 20000);
    assert.equal(bridge.ils.opening + bridge.ils.incoming - bridge.ils.fx - bridge.ils.otherOut, bridge.ils.closing);
    assert.equal(bridge.usd.fx, 0);
    assert.equal(bridge.usd.turkey, 8000);
    assert.equal(bridge.usd.closing, 2000);
    assert.equal(
      bridge.usd.opening + bridge.usd.incoming + bridge.usd.fx - bridge.usd.turkey - bridge.usd.otherOut,
      bridge.usd.closing,
    );
    assert.equal(fxPurchaseWithinBalance(20000, 30000), true);
    assert.equal(movementWithinBalance(2000, 8000), false);
  });

  it("turkey balance is cumulative orders minus saved PS and IL transfers", () => {
    const ps = { id: "ps", type: "TRANSFER_TO_TURKEY", currency: "USD" as const, amount: 4000, reference: "PS" };
    const il = { id: "il", type: "TRANSFER_TO_TURKEY", currency: "USD" as const, amount: 3000, reference: "IL" };
    const orders = { "AH-1": 10000, "AH-2": 0 };
    const due = accumulateTurkeySettlement(["AH-1", "AH-2"], orders, new Map([["AH-1", [ps, il]]]));
    assert.equal(due.get("AH-1")?.transfersUsd, 7000);
    assert.equal(due.get("AH-1")?.balanceUsd, 3000);
    assert.equal(turkeySettlementTone(3000), "due");
    assert.equal(due.get("AH-2")?.balanceUsd, 3000);

    const done = accumulateTurkeySettlement(["AH-1"], { "AH-1": 10000 }, new Map([["AH-1", [{ ...ps, amount: 7000 }, il]]]));
    assert.equal(done.get("AH-1")?.balanceUsd, 0);
    assert.equal(turkeySettlementTone(0), "done");

    const credit = accumulateTurkeySettlement(["AH-1", "AH-2"], orders, new Map([["AH-1", [{ ...ps, amount: 9000 }, il]]]));
    assert.equal(credit.get("AH-1")?.balanceUsd, -2000);
    assert.equal(credit.get("AH-2")?.balanceUsd, -2000);
    assert.equal(turkeySettlementTone(-2000), "credit");

    const reversed = accumulateTurkeySettlement(
      ["AH-1"],
      { "AH-1": 10000 },
      new Map([["AH-1", [{ ...ps, id: "big", amount: 12000 }, { id: "undo", type: "TRANSFER_REVERSAL", currency: "USD" as const, amount: 2000, reference: "PS" }]]]),
    );
    assert.equal(reversed.get("AH-1")?.transfersUsd, 10000);
    assert.equal(reversed.get("AH-1")?.balanceUsd, 0);

    const once = accumulateTurkeySettlement(["AH-1"], { "AH-1": 10000 }, new Map([["AH-1", [ps, { ...ps }]]]));
    assert.equal(once.get("AH-1")?.psUsd, 4000);
    assert.equal(once.get("AH-1")?.transfersUsd, 4000);

    const excluded = accumulateTurkeySettlement(
      ["AH-1"],
      { "AH-1": 10000 },
      new Map([
        [
          "AH-1",
          [
            ps,
            { id: "fx", type: "FX_PURCHASE", currency: "USD" as const, amount: 5000, reference: "IL" },
            { id: "internal", type: "TRANSFER_TO_TURKEY", currency: "USD" as const, amount: 999, reference: "PS_TO_IL" },
            { id: "count", type: "CASH_COUNT_ALLOCATION", currency: "USD" as const, amount: 11200, reference: "PS" },
            { id: "adjust", type: "CASH_COUNT_ADJUSTMENT", currency: "USD" as const, amount: 40, reference: "IL" },
            { id: "manual", type: "MANUAL_ADJUSTMENT", currency: "USD" as const, amount: 25, reference: "PS" },
            { id: "ils", type: "TRANSFER_TO_TURKEY", currency: "ILS" as const, amount: 80, reference: "PS" },
          ],
        ],
      ]),
    );
    assert.equal(excluded.get("AH-1")?.psUsd, 4000);
    assert.equal(excluded.get("AH-1")?.ilUsd, 0);
    assert.equal(excluded.get("AH-1")?.transfersUsd, 4000);
    assert.equal(excluded.get("AH-1")?.balanceUsd, 6000);
    assert.equal(turkeyTransferUsd({ id: "fx", type: "CASH_COUNT_ALLOCATION", currency: "USD", amount: 100, reference: "PS" }), null);
    assert.equal(turkeyTransferUsd({ id: "ils", type: "TRANSFER_TO_TURKEY", currency: "ILS", amount: 100, reference: "PS" }), null);
    assert.equal(turkeyTransferUsd({ id: "none", type: "TRANSFER_TO_TURKEY", currency: "USD", amount: 100, reference: null }), null);
  });

  it("keeps remaining Turkey due on saved transfers and ignores an unsaved draft", () => {
    const saved = turkeySettlement(4319.54, 0, 0);
    const preview = turkeySettlementWithWeekDraft(saved, { PS: 0, IL: 0 }, { PS: 1203, IL: 50 });
    assert.equal(preview.transfersUsd, 0);
    assert.equal(preview.balanceUsd, 4319.54);
    assert.equal(turkeySettlementTone(preview.balanceUsd), "due");

    const edited = turkeySettlementWithWeekDraft(
      turkeySettlement(1000, 400, 100),
      { PS: 400, IL: 100 },
      { PS: 700, IL: 300 },
    );
    assert.equal(edited.transfersUsd, 500);
    assert.equal(edited.balanceUsd, 500);
    assert.equal(turkeySettlementTone(edited.balanceUsd), "due");

    const credit = turkeySettlementWithWeekDraft(
      turkeySettlement(1000, 800, 400),
      { PS: 800, IL: 400 },
      { PS: 900, IL: 500 },
    );
    assert.equal(credit.transfersUsd, 1200);
    assert.equal(credit.balanceUsd, -200);
    assert.equal(turkeySettlementTone(credit.balanceUsd), "credit");
    assert.equal(turkeyRemainingLabel(-200), "יתרת זכות $200.00");
    assert.equal(turkeyRemainingLabel(0), "$0.00");
  });

  it("a new commission is dollars on PS and shekels on IL", () => {
    assert.deepEqual(commissionMovement("CASH", 12), { currency: "USD", amount: 12 });
    assert.deepEqual(commissionMovement("BANK_TRANSFER", 8), { currency: "ILS", amount: 8 });
    assert.deepEqual(commissionMovement("CASH", -4), { currency: "USD", amount: 4 });
    const facts = week({
      week: "AH-1",
      expenses: [{ id: "ps-fee", amount: 12, currency: "USD", paymentMethod: "CASH", notes: "SCF|COMMISSION" }],
    });
    const paid = close(facts);
    assert.equal(paid.books.PS_USD.closing, -12);
    assert.equal(describeWeekActivity(facts).psCommissionUsd, 12);
  });

  it("does not subtract a Turkey-included commission from the cash book a second time", () => {
    const facts = week({
      week: "AH-1",
      intake: { CASH_USD: 200 },
      expenses: [
        { id: "sent", amount: 200, currency: "USD", paymentMethod: "CASH", notes: "SCF|TRANSFER|IL_TO_PS|USD" },
        { id: "ps-fee", amount: 10, currency: "USD", paymentMethod: "CASH", notes: "SCF|COMMISSION|TURKEY" },
      ],
      turkey: [{ id: "ps-tr", type: "TRANSFER_TO_TURKEY", currency: "USD", amount: 60, reference: "PS" }],
    });
    const paid = close(facts);
    assert.equal(paid.books.PS_USD.closing, 140);
    assert.equal(describeWeekActivity(facts).psCommissionUsd, 10);
    assert.equal(describeWeekActivity(facts).turkeyOutUsd.PS, 60);
  });

  it("allows a purchase above the shekel balance of that book", () => {
    assert.equal(fxPurchaseWithinBalance(150, 150), true);
    assert.equal(fxPurchaseWithinBalance(150, 150.02), true);
    assert.equal(fxPurchaseWithinBalance(0, 1), true);
    assert.equal(fxPurchaseWithinBalance(-1950, 1000), true);
    assert.equal(fxPurchaseWithinBalance(10, 0), false);
  });
});
