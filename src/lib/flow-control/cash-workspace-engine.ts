/**
 * תצוגת מסך העבודה של בקרת התזרים.
 * כל הסכומים נגזרים מאותה הקרנת ספרים של simple-cash-flow. אין כאן נוסחת יתרה נפרדת.
 */

import {
  booksFromClosing,
  booksFromOpening,
  computeCashFlowRange,
  computeCashFlowWeek,
  type CashFlowRangeResult,
  type CashFlowResult,
} from "@/lib/flow-control/cash-flow-formulas";
import {
  describeWeekActivity,
  emptyBooks,
  IL_TO_PS_NOTE,
  projectWeek,
  roundMoney,
  TRANSFER_NOTE,
  usdFromIls,
  type BookBalances,
  type SimpleExpense,
  type SimpleTurkey,
  type WeekFacts,
  type WeekProjection,
} from "@/lib/flow-control/simple-cash-flow";

export const WORKSPACE_SENT_USD_NOTE = "SCF|TRANSFER|IL_TO_PS|USD";
export const WORKSPACE_SENT_ILS_NOTE = "SCF|TRANSFER|IL_TO_PS|ILS";
export const WORKSPACE_TO_BANK_ILS_NOTE = "SCF|TRANSFER|PS_TO_IL|ILS";
export const WORKSPACE_PS_COMMISSION_NOTE = "SCF|COMMISSION";
export const WORKSPACE_IL_COMMISSION_NOTE = "SCF|COMMISSION";

export type CashWorkspaceDraft = {
  sentUsd: number;
  sentIls: number;
  toBankIls: number;
  psCommissionUsd: number;
  ilCommissionIls: number;
  psTurkeyUsd: number;
  ilTurkeyUsd: number;
};

export type CashWorkspacePs = {
  cashUsd: number;
  cashIls: number;
  openingPsUsd: number;
  openingPsIls: number;
  cashIlUsd: number;
  cashIlIls: number;
  openingIlUsd: number;
  openingIlIls: number;
  receivedUsd: number;
  receivedIls: number;
  sentUsd: number;
  sentIls: number;
  purchaseIls: number;
  toBankIls: number;
  purchasedUsd: number;
  commissionUsd: number;
  availableUsd: number;
  turkeyUsd: number;
};

export type CashWorkspaceIl = {
  bankUsd: number;
  bankIls: number;
  openingUsd: number;
  openingIls: number;
  transferIls: number;
  creditIls: number;
  checksIls: number;
  transferUsd: number;
  purchaseIls: number;
  purchasedUsd: number;
  availableUsd: number;
  commissionIls: number;
  turkeyUsd: number;
};

export type CashWorkspaceWeek = {
  week: string;
  ps: CashWorkspacePs;
  il: CashWorkspaceIl;
  turkeyTotalUsd: number;
};

export function emptyCashWorkspaceDraft(): CashWorkspaceDraft {
  return {
    sentUsd: 0,
    sentIls: 0,
    toBankIls: 0,
    psCommissionUsd: 0,
    ilCommissionIls: 0,
    psTurkeyUsd: 0,
    ilTurkeyUsd: 0,
  };
}

export function purchasedUsdFromRate(ilsAmount: number, rate: number): number {
  return usdFromIls(ilsAmount, rate) ?? 0;
}

function expenseSum(facts: WeekFacts, match: (row: SimpleExpense) => boolean): number {
  const seen = new Set<string>();
  let sum = 0;
  for (const row of facts.expenses) {
    if (!row.id || seen.has(row.id) || !match(row)) continue;
    seen.add(row.id);
    sum += row.amount;
  }
  return roundMoney(sum);
}

export function draftFromFacts(facts: WeekFacts): CashWorkspaceDraft {
  const activity = describeWeekActivity(facts);
  return {
    sentUsd: activity.ilToPsUsd,
    sentIls: activity.ilToPsIls,
    toBankIls: expenseSum(facts, (row) => (row.notes ?? "").trim() === WORKSPACE_TO_BANK_ILS_NOTE),
    psCommissionUsd: activity.psCommissionUsd,
    ilCommissionIls: activity.ilCommissionIls,
    psTurkeyUsd: activity.turkeyOutUsd.PS,
    ilTurkeyUsd: activity.turkeyOutUsd.IL,
  };
}

function replaceWorkspaceExpenses(facts: WeekFacts, draft: CashWorkspaceDraft): SimpleExpense[] {
  const kept = facts.expenses.filter((row) => {
    const notes = (row.notes ?? "").trim();
    if (IL_TO_PS_NOTE.test(notes)) return false;
    if (notes === WORKSPACE_TO_BANK_ILS_NOTE) return false;
    if (notes === WORKSPACE_PS_COMMISSION_NOTE && row.paymentMethod.trim().toUpperCase() === "CASH" && row.currency === "USD") {
      return false;
    }
    if (
      notes === WORKSPACE_IL_COMMISSION_NOTE &&
      row.paymentMethod.trim().toUpperCase() !== "CASH" &&
      row.currency !== "USD"
    ) {
      return false;
    }
    return true;
  });
  const next = [...kept];
  if (draft.sentUsd) {
    next.push({
      id: "draft-sent-usd",
      amount: draft.sentUsd,
      currency: "USD",
      paymentMethod: "CASH",
      notes: WORKSPACE_SENT_USD_NOTE,
    });
  }
  if (draft.sentIls) {
    next.push({
      id: "draft-sent-ils",
      amount: draft.sentIls,
      currency: "ILS",
      paymentMethod: "CASH",
      notes: WORKSPACE_SENT_ILS_NOTE,
    });
  }
  if (draft.toBankIls) {
    next.push({
      id: "draft-to-bank",
      amount: draft.toBankIls,
      currency: "ILS",
      paymentMethod: "CASH",
      notes: WORKSPACE_TO_BANK_ILS_NOTE,
    });
  }
  if (draft.psCommissionUsd) {
    next.push({
      id: "draft-ps-commission",
      amount: draft.psCommissionUsd,
      currency: "USD",
      paymentMethod: "CASH",
      notes: WORKSPACE_PS_COMMISSION_NOTE,
    });
  }
  if (draft.ilCommissionIls) {
    next.push({
      id: "draft-il-commission",
      amount: draft.ilCommissionIls,
      currency: "ILS",
      paymentMethod: "BANK_TRANSFER",
      notes: WORKSPACE_IL_COMMISSION_NOTE,
    });
  }
  return next;
}

function replaceWorkspaceTurkey(facts: WeekFacts, draft: CashWorkspaceDraft): SimpleTurkey[] {
  const kept = facts.turkey.filter((row) => {
    const type = row.type.trim().toUpperCase();
    if (type !== "TRANSFER_TO_TURKEY" && type !== "TRANSFER_REVERSAL") return true;
    const source = (row.reference ?? "").trim().toUpperCase();
    return source !== "PS" && source !== "IL" && !source.startsWith("PS") && !source.startsWith("IL");
  });
  const next = [...kept];
  if (draft.psTurkeyUsd) {
    next.push({
      id: "draft-turkey-ps",
      type: "TRANSFER_TO_TURKEY",
      currency: "USD",
      amount: draft.psTurkeyUsd,
      reference: "PS",
    });
  }
  if (draft.ilTurkeyUsd) {
    next.push({
      id: "draft-turkey-il",
      type: "TRANSFER_TO_TURKEY",
      currency: "USD",
      amount: draft.ilTurkeyUsd,
      reference: "IL",
    });
  }
  return next;
}

export function factsWithWorkspaceDraft(facts: WeekFacts, draft: CashWorkspaceDraft): WeekFacts {
  return {
    ...facts,
    expenses: replaceWorkspaceExpenses(facts, draft),
    turkey: replaceWorkspaceTurkey(facts, draft),
  };
}

export function cashWorkspaceFromRange(range: CashFlowRangeResult): CashWorkspaceWeek {
  return cashWorkspaceFromCalc({
    week: range.from === range.to ? range.from : `${range.from}–${range.to}`,
    opening: range.opening,
    movements: range.movements,
    closing: range.closing,
    availableUsd: range.availableUsd,
  });
}

export function cashWorkspaceFromWeeks(weeks: CashFlowResult[]): CashWorkspaceWeek {
  return cashWorkspaceFromRange(computeCashFlowRange(weeks));
}

export function cashWorkspaceFromCalc(calc: CashFlowResult): CashWorkspaceWeek {
  return {
    week: calc.week,
    ps: {
      cashUsd: calc.closing.PS_USD,
      cashIls: calc.closing.PS_ILS,
      openingPsUsd: calc.opening.psUsd,
      openingPsIls: calc.opening.psIls,
      cashIlUsd: calc.closing.IL_CASH_USD,
      cashIlIls: calc.closing.IL_CASH_ILS,
      openingIlUsd: calc.opening.ilCashUsd,
      openingIlIls: calc.opening.ilCashIls,
      receivedUsd: calc.movements.receivedUsd,
      receivedIls: calc.movements.receivedIls,
      sentUsd: calc.movements.sentUsd,
      sentIls: calc.movements.sentIls,
      purchaseIls: calc.movements.psPurchaseIls,
      toBankIls: calc.movements.toBankIls,
      purchasedUsd: calc.movements.psPurchasedUsd,
      commissionUsd: calc.movements.psCommissionUsd,
      availableUsd: calc.availableUsd.PS,
      turkeyUsd: calc.movements.psTurkeyUsd,
    },
    il: {
      bankUsd: calc.closing.IL_USD,
      bankIls: calc.closing.IL_ILS,
      openingUsd: calc.opening.ilBankUsd,
      openingIls: calc.opening.ilBankIls,
      transferIls: calc.movements.transferIls,
      creditIls: calc.movements.creditIls,
      checksIls: calc.movements.checksIls,
      transferUsd: calc.movements.transferUsd,
      purchaseIls: calc.movements.ilPurchaseIls,
      purchasedUsd: calc.movements.ilPurchasedUsd,
      availableUsd: calc.availableUsd.IL,
      commissionIls: calc.movements.ilCommissionIls,
      turkeyUsd: calc.movements.ilTurkeyUsd,
    },
    turkeyTotalUsd: roundMoney(calc.movements.psTurkeyUsd + calc.movements.ilTurkeyUsd),
  };
}

export function buildCashWorkspaceWeek(
  facts: WeekFacts,
  projection: WeekProjection,
): CashWorkspaceWeek {
  return cashWorkspaceFromCalc(computeCashFlowWeek(facts, {
    PS_USD: projection.books.PS_USD.opening,
    PS_ILS: projection.books.PS_ILS.opening,
    IL_CASH_USD: projection.books.IL_CASH_USD.opening,
    IL_CASH_ILS: projection.books.IL_CASH_ILS.opening,
    IL_USD: projection.books.IL_USD.opening,
    IL_ILS: projection.books.IL_ILS.opening,
  }));
}

export function previewCashWorkspaceWeek(
  facts: WeekFacts,
  opening: BookBalances,
  draft: CashWorkspaceDraft,
  ordersUsd = 0,
): { facts: WeekFacts; projection: WeekProjection; workspace: CashWorkspaceWeek; calc: CashFlowResult } {
  const previewFacts = factsWithWorkspaceDraft(facts, draft);
  const projection = projectWeek(previewFacts, opening, ordersUsd);
  const calc = computeCashFlowWeek(previewFacts, opening);
  return {
    facts: previewFacts,
    projection,
    calc,
    workspace: cashWorkspaceFromCalc(calc),
  };
}

export function previewCashWorkspacePair(input: {
  previous: { facts: WeekFacts; opening: BookBalances; draft: CashWorkspaceDraft; ordersUsd?: number } | null;
  current: { facts: WeekFacts; opening: BookBalances; draft: CashWorkspaceDraft; ordersUsd?: number };
}): {
  previous: ReturnType<typeof previewCashWorkspaceWeek> | null;
  current: ReturnType<typeof previewCashWorkspaceWeek>;
} {
  const previous = input.previous
    ? previewCashWorkspaceWeek(input.previous.facts, input.previous.opening, input.previous.draft, input.previous.ordersUsd ?? 0)
    : null;
  const currentOpening = previous ? booksFromClosing(previous.calc.closing) : input.current.opening;
  return {
    previous,
    current: previewCashWorkspaceWeek(
      input.current.facts,
      currentOpening,
      input.current.draft,
      input.current.ordersUsd ?? 0,
    ),
  };
}

export function openingFromProjection(projection: WeekProjection | undefined): BookBalances {
  if (!projection) return emptyBooks();
  return booksFromOpening({
    psUsd: projection.books.PS_USD.closing,
    psIls: projection.books.PS_ILS.closing,
    ilCashUsd: projection.books.IL_CASH_USD.closing,
    ilCashIls: projection.books.IL_CASH_ILS.closing,
    ilBankUsd: projection.books.IL_USD.closing,
    ilBankIls: projection.books.IL_ILS.closing,
  });
}

export function isInternalCashTransfer(notes: string | null | undefined): boolean {
  const value = (notes ?? "").trim();
  return IL_TO_PS_NOTE.test(value) || TRANSFER_NOTE.test(value);
}

export function savedWorkspaceAmount(facts: WeekFacts, notes: string): number {
  return expenseSum(facts, (row) => (row.notes ?? "").trim() === notes);
}
