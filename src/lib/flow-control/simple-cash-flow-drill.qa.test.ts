import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { activePaidPaymentWhere, PAYMENT_RECORD_STATUS_CANCELLED } from "@/lib/payment-record-status-shared";
import {
  bookClosingGap,
  buildCashflowDrill,
  countUnsourcedTurkey,
  DRILL_MOTION_MS,
  drillCloseDelay,
  explainBank,
  explainBook,
  explainCashOut,
  explainPsUsdTransfers,
  explainCommission,
  explainFx,
  movesForIlPart,
  explainTurkey,
  orderDrillTotal,
  partsForKind,
  paymentDrillParts,
  ilBankIlsFilterKey,
  type DrillOrder,
  type DrillPaymentSource,
  type StampedExpense,
  type StampedFx,
  type StampedTurkey,
} from "@/lib/flow-control/simple-cash-flow-drill";
import {
  describeWeekActivity,
  emptyBooks,
  projectWeek,
  projectWeeks,
  type WeekFacts,
} from "@/lib/flow-control/simple-cash-flow";

function money(n: number) {
  return { toString: () => String(n) };
}

function pay(partial: Partial<DrillPaymentSource> & Pick<DrillPaymentSource, "id" | "paymentCode">): DrillPaymentSource {
  return {
    week: "AH-117",
    dateLabel: "10/05/2026",
    customerName: "לקוח",
    orderNumber: "500",
    orderId: "order-1",
    amountIls: null,
    amountUsd: null,
    paymentMethod: null,
    usdPaymentMethod: null,
    ilsPaymentMethod: null,
    ...partial,
  };
}

function week(partial: Partial<WeekFacts> & { week: string }): WeekFacts {
  return { intake: {}, expenses: [], fx: [], turkey: [], ...partial };
}

describe("cash flow drill", () => {
  it("keeps the open and close motion inside 180–250ms and drops it for reduced motion", () => {
    assert.ok(DRILL_MOTION_MS >= 180 && DRILL_MOTION_MS <= 250);
    assert.equal(drillCloseDelay(false), DRILL_MOTION_MS);
    assert.equal(drillCloseDelay(true), 0);
  });

  it("excludes cancelled payments from the drill query filter", () => {
    assert.equal(activePaidPaymentWhere.isPaid, true);
    assert.deepEqual(activePaidPaymentWhere.status, { not: PAYMENT_RECORD_STATUS_CANCELLED });
  });

  it("splits one payment into its allocations and skips the sibling row", () => {
    const parts = paymentDrillParts([
      pay({
        id: "alloc",
        paymentCode: "P-9",
        paymentNumber: 9,
        methodAllocations: [
          { method: "CASH", currency: "USD", sourceAmount: money(40) },
          { method: "BANK_TRANSFER", currency: "USD", sourceAmount: money(60) },
        ],
      }),
      pay({
        id: "sibling",
        paymentCode: null,
        paymentNumber: 9,
        amountUsd: money(100),
        usdPaymentMethod: "CASH",
        paymentMethod: "CASH",
      }),
    ]);
    assert.equal(parts.length, 2);
    assert.deepEqual(parts.map((part) => part.amount), [40, 60]);
    assert.equal(parts.filter((part) => part.paymentId === "sibling").length, 0);
    const received = partsForKind(parts, { kind: "receivedUsd", weeks: ["AH-117"] });
    assert.equal(received.reduce((sum, part) => sum + part.amount, 0), 40);
    const cash = received.filter((part) => part.column === "CASH_USD");
    const transfers = partsForKind(parts, { kind: "transfer", weeks: ["AH-117"], currency: "USD" });
    assert.equal(cash.length, 1);
    assert.equal(transfers.length, 1);
    assert.equal(transfers[0]?.receiver, "IL");
    assert.equal(cash[0]?.receiver, "PS");
  });

  it("lists IL bank shekel receipts by method and skips cash, dollars and sibling rows", () => {
    const parts = paymentDrillParts([
      pay({
        id: "combo",
        paymentCode: "P-11",
        paymentNumber: 11,
        methodAllocations: [
          { method: "BANK_TRANSFER", currency: "ILS", sourceAmount: money(80) },
          { method: "CREDIT_CARD", currency: "ILS", sourceAmount: money(20) },
          { method: "CHECK", currency: "ILS", sourceAmount: money(15) },
          { method: "CASH", currency: "ILS", sourceAmount: money(40) },
          { method: "BANK_TRANSFER", currency: "USD", sourceAmount: money(9) },
        ],
      }),
      pay({
        id: "sibling",
        paymentCode: null,
        paymentNumber: 11,
        amountIls: money(155),
        ilsPaymentMethod: "BANK_TRANSFER",
        paymentMethod: "BANK_TRANSFER",
      }),
    ]);
    const bank = partsForKind(parts, { kind: "ilBankIls", weeks: ["AH-117"], currency: "ILS" });
    assert.equal(bank.reduce((sum, part) => sum + part.amount, 0), 115);
    assert.deepEqual(
      bank.map((part) => part.column).sort(),
      ["BANK_TRANSFER_ILS", "CHECK_ILS", "CREDIT_CARD_ILS"],
    );
    assert.equal(bank.every((part) => part.receiver === "IL"), true);
    assert.equal(parts.filter((part) => part.paymentId === "sibling").length, 0);
    assert.equal(ilBankIlsFilterKey("BANK_TRANSFER_ILS"), "transfer");
    const view = buildCashflowDrill({
      request: { kind: "ilBankIls", weeks: ["AH-117"], currency: "ILS", expectedIls: 115 },
      orders: [],
      parts,
      facts: [],
      expenses: [],
      fx: [],
      turkey: [],
    });
    assert.equal(view.title, "התקבל בבנק IL — שקלים");
    assert.equal(view.gapLabel, null);
    assert.equal(view.methodFilters?.length, 4);
    assert.equal(view.methodFilters?.[0]?.amount, 80);
    assert.equal(view.methodFilters?.[1]?.amount, 20);
    assert.equal(view.methodFilters?.[2]?.amount, 15);
    assert.equal(view.methodFilters?.[3]?.amount, 115);
    assert.equal(view.rows.every((row) => row.filterKey === "transfer" || row.filterKey === "credit" || row.filterKey === "checks"), true);
  });

  it("keeps shekels and dollars apart on credit", () => {
    const parts = paymentDrillParts([
      pay({
        id: "card",
        paymentCode: "P-2",
        amountIls: money(90),
        amountUsd: money(15),
        ilsPaymentMethod: "CREDIT_CARD",
        usdPaymentMethod: "CREDIT_CARD",
        paymentMethod: "CREDIT_CARD",
      }),
    ]);
    const credit = partsForKind(parts, { kind: "credit", weeks: ["AH-117"] });
    const usd = credit.filter((part) => part.currency === "USD").reduce((sum, part) => sum + part.amount, 0);
    const ils = credit.filter((part) => part.currency === "ILS").reduce((sum, part) => sum + part.amount, 0);
    assert.equal(usd, 0);
    assert.equal(ils, 90);
    const shown = buildCashflowDrill({
      request: { kind: "credit", weeks: ["AH-117"], expectedIls: ils },
      orders: [],
      parts,
      facts: [],
      expenses: [],
      fx: [],
      turkey: [],
    });
    assert.match(shown.headline, /₪/);
    assert.equal(shown.gapLabel, null);
  });

  it("matches the order card total and keeps only the requested weeks", () => {
    const orders: DrillOrder[] = [
      { id: "a", week: "AH-117", date: "10/05/2026", orderNumber: "1", customerCode: "10", customerName: "א", amount: 40, status: "פתוחה" },
      { id: "b", week: "AH-118", date: "17/05/2026", orderNumber: "2", customerCode: "11", customerName: "ב", amount: 60, status: "הושלמה" },
    ];
    assert.equal(orderDrillTotal(orders), 100);
    const one = orders.filter((order) => order.week === "AH-117");
    const view = buildCashflowDrill({
      request: { kind: "orders", weeks: ["AH-117"], expected: orderDrillTotal(one) },
      orders: one,
      parts: [],
      facts: [],
      expenses: [],
      fx: [],
      turkey: [],
    });
    assert.equal(view.totalRows, 1);
    assert.equal(view.gapLabel, null);
    assert.equal(view.rows[0]?.orderId, "a");
  });

  it("explains a PS dollar balance with the same closing as the card", () => {
    const facts = week({
      week: "AH-1",
      intake: { CASH_USD: 100, BANK_TRANSFER_USD: 12, CASH_ILS: 50 },
      fx: [
        {
          id: "fx",
          track: "PS",
          ilsAmount: 30,
          usdReceived: 10,
          rate: 3,
          commissionUsd: 1,
          commissionIls: 0,
          remainderBankIls: 5,
        },
      ],
      turkey: [{ id: "tr", type: "TRANSFER_TO_TURKEY", currency: "USD", amount: 20, reference: "PS" }],
      expenses: [{ id: "out", amount: 8, currency: "USD", paymentMethod: "CASH", notes: null }],
    });
    assert.equal(bookClosingGap(facts, 0, "PS_USD"), null);
    assert.equal(bookClosingGap(facts, 7, "PS_ILS"), null);
    assert.equal(bookClosingGap(facts, 0, "IL_USD"), null);
    const ps = explainBook(facts, "PS_USD", facts.week).map((row) => row.label);
    assert.equal(ps.includes("צ'ק דולר"), false);
    assert.equal(explainBook(facts, "IL_USD", facts.week).some((row) => row.label === "העברה בנקאית דולר"), true);
    const projected = projectWeek(facts, emptyBooks(), 80);
    const view = buildCashflowDrill({
      request: { kind: "book", weeks: ["AH-1"], bookId: "PS_USD", opening: 0, expected: projected.books.PS_USD.closing },
      orders: [],
      parts: [],
      facts: [facts],
      expenses: [],
      fx: [],
      turkey: [],
    });
    assert.equal(view.gapLabel, null);
    assert.equal(view.headline, view.footerTotal);
  });

  it("does not add closing balances of different weeks", () => {
    const first = week({ week: "AH-117", intake: { CASH_USD: 10 } });
    const second = week({ week: "AH-118", intake: { CASH_USD: 5 } });
    const projected = projectWeeks([first, second]);
    const summed = projected["AH-117"]!.books.IL_CASH_USD.closing + projected["AH-118"]!.books.IL_CASH_USD.closing;
    assert.notEqual(summed, projected["AH-118"]!.books.IL_CASH_USD.closing);
    const view = buildCashflowDrill({
      request: { kind: "book", weeks: ["AH-117", "AH-118"], bookId: "IL_CASH_USD" },
      orders: [],
      parts: [],
      facts: [first, second],
      expenses: [],
      fx: [],
      turkey: [],
    });
    assert.match(view.gapLabel ?? "", /שבוע אחד/);
  });

  it("keeps PS and IL foreign-exchange purchases apart", () => {
    const facts = week({
      week: "AH-1",
      fx: [
        { id: "ps", track: "PS", ilsAmount: 300, usdReceived: 100, rate: 3, commissionUsd: 0, commissionIls: 0, remainderBankIls: 0 },
        { id: "il", track: "IL", ilsAmount: 90, usdReceived: 30, rate: 3, commissionUsd: 2, commissionIls: 0, remainderBankIls: 0 },
      ],
    });
    const projected = projectWeek(facts, emptyBooks());
    const stamped: StampedFx[] = facts.fx.map((row) => ({ ...row, week: facts.week, user: "מנהל", when: "10/05/2026" }));
    const ps = explainFx(stamped, "PS");
    const il = explainFx(stamped, "IL");
    assert.equal(ps.reduce((sum, row) => sum + row.effect, 0), projected.fxPurchasedUsd.PS);
    assert.equal(il.reduce((sum, row) => sum + row.effect, 0), projected.fxPurchasedUsd.IL);
    assert.equal(ps.some((row) => row.id === "il"), false);
    const view = buildCashflowDrill({
      request: { kind: "fx", weeks: ["AH-1"], track: "PS", expected: projected.fxPurchasedUsd.PS },
      orders: [],
      parts: [],
      facts: [facts],
      expenses: [],
      fx: stamped,
      turkey: [],
    });
    assert.equal(view.gapLabel, null);
    assert.equal(view.edit, "PS");
    assert.equal(view.rows[0]?.cells.user, "מנהל");
  });

  it("sums turkey transfers for one source and leaves unsourced rows out of the amount", () => {
    const turkey: StampedTurkey[] = [
      { id: "a", week: "AH-1", type: "TRANSFER_TO_TURKEY", currency: "USD", amount: 25, reference: "PS", user: "קופאי", when: "10/05/2026" },
      { id: "b", week: "AH-1", type: "TRANSFER_TO_TURKEY", currency: "USD", amount: 99, reference: null },
      { id: "c", week: "AH-1", type: "TRANSFER_TO_TURKEY", currency: "USD", amount: 4, reference: "IL" },
    ];
    const ps = explainTurkey(turkey, "PS", "USD");
    assert.equal(ps.reduce((sum, row) => sum + row.effect, 0), 25);
    assert.equal(countUnsourcedTurkey(turkey), 1);
    const facts = week({ week: "AH-1", turkey });
    assert.equal(describeWeekActivity(facts).turkeyOutUsd.PS, 25);
    assert.equal(describeWeekActivity(facts).turkeyOutUsd.IL, 4);
    assert.equal(projectWeek(facts, emptyBooks()).turkeyUnsourced, 1);
  });

  it("matches manual cash, commission and bank rows to the week activity", () => {
    const expenses: StampedExpense[] = [
      { id: "cash", week: "AH-1", amount: 8, currency: "USD", paymentMethod: "CASH", notes: "SCF|PS_CASH_OUT" },
      { id: "fee", week: "AH-1", amount: 3, currency: "ILS", paymentMethod: "CASH", notes: "SCF|COMMISSION" },
    ];
    const fx: StampedFx[] = [
      {
        id: "fx",
        week: "AH-1",
        track: "PS",
        ilsAmount: 30,
        usdReceived: 10,
        rate: 3,
        commissionUsd: 1,
        commissionIls: 2,
        remainderBankIls: 5,
      },
    ];
    const facts = week({ week: "AH-1", expenses, fx });
    const activity = describeWeekActivity(facts);
    assert.equal(explainCashOut(expenses, "USD").reduce((sum, row) => sum + row.effect, 0), activity.psUsdOut);
    assert.equal(
      explainCommission(expenses, fx, "PS", "ILS").reduce((sum, row) => sum + row.effect, 0),
      activity.psCommissionIls,
    );
    assert.equal(explainBank(fx).reduce((sum, row) => sum + row.effect, 0), activity.bankIls);
    assert.equal(explainCommission(expenses, fx, "IL", "ILS").length, 0);
  });

  it("lists PS dollar transfers by destination and keeps them out of receipts", () => {
    const expenses: StampedExpense[] = [
      { id: "move", week: "AH-1", amount: 20, currency: "USD", paymentMethod: "CASH", notes: "SCF|TRANSFER|PS_TO_IL|USD" },
    ];
    const turkey: StampedTurkey[] = [
      { id: "tr", week: "AH-1", type: "TRANSFER_TO_TURKEY", currency: "USD", amount: 7, reference: "PS" },
      { id: "il-tr", week: "AH-1", type: "TRANSFER_TO_TURKEY", currency: "USD", amount: 4, reference: "IL" },
    ];
    const lines = explainPsUsdTransfers(expenses, turkey);
    assert.deepEqual(lines.map((line) => line.detail).sort(), ["IL", "טורקיה"]);
    assert.equal(lines.reduce((sum, line) => sum + line.effect, 0), 27);
    const facts = week({ week: "AH-1", intake: { BANK_TRANSFER_USD: 100 }, expenses, turkey });
    assert.equal(projectWeek(facts, emptyBooks()).receipts.receivedUsd, 0);
    assert.equal(projectWeek(facts, emptyBooks()).receipts.transfer.usd, 100);
    assert.equal(describeWeekActivity(facts).psToIlUsd, 20);
  });

  it("keeps an IL dollar transfer to Turkey out of the shekel purchase lines", () => {
    const facts = week({
      week: "AH-1",
      fx: [{ id: "buy", track: "IL", ilsAmount: 30000, usdReceived: 10000, rate: 3, commissionUsd: 0, commissionIls: 0, remainderBankIls: 0 }],
      turkey: [{ id: "tr", type: "TRANSFER_TO_TURKEY", currency: "USD", amount: 8000, reference: "IL" }],
    });
    assert.equal(movesForIlPart(facts, "ilsFx").reduce((sum, row) => sum + row.effect, 0), -30000);
    assert.equal(movesForIlPart(facts, "usdBuy").reduce((sum, row) => sum + row.effect, 0), 10000);
    assert.equal(movesForIlPart(facts, "usdTurkey").reduce((sum, row) => sum + Math.abs(row.effect), 0), 8000);
    assert.equal(movesForIlPart(facts, "ilsOut").length, 0);
  });
});
