/**
 * נוסחאות בקרת התזרים — מקור חישוב אחד לשבוע ולטווח.
 * יתרה = פתיחה + תנועות. אין סיכום יתרות של שבועות שונים.
 * כל רכישת מט״ח מחושבת לפי השער שלה בנפרד.
 */

import {
  describeWeekActivity,
  emptyBooks,
  receiptCards,
  roundMoney,
  usdFromIls,
  weekSortKey,
  type BookBalances,
  type BookId,
  type BookRollup,
  type SimpleFx,
  type WeekFacts,
} from "@/lib/flow-control/simple-cash-flow";

export type CashFlowOpening = {
  psUsd: number;
  psIls: number;
  ilCashUsd: number;
  ilCashIls: number;
  ilBankUsd: number;
  ilBankIls: number;
};

export type CashFlowMovements = {
  receivedUsd: number;
  receivedIls: number;
  transferUsd: number;
  transferIls: number;
  creditIls: number;
  checksIls: number;
  sentUsd: number;
  sentIls: number;
  psPurchaseIls: number;
  toBankIls: number;
  psPurchasedUsd: number;
  psCommissionUsd: number;
  psTurkeyUsd: number;
  ilPurchaseIls: number;
  ilPurchasedUsd: number;
  ilCommissionIls: number;
  ilTurkeyUsd: number;
};

export type CashFlowClosing = {
  PS_USD: number;
  PS_ILS: number;
  IL_CASH_USD: number;
  IL_CASH_ILS: number;
  IL_USD: number;
  IL_ILS: number;
};

export type CashFlowResult = {
  week: string;
  opening: CashFlowOpening;
  movements: CashFlowMovements;
  closing: CashFlowClosing;
  availableUsd: { PS: number; IL: number };
};

export type CashFlowRangeResult = {
  from: string;
  to: string;
  opening: CashFlowOpening;
  movements: CashFlowMovements;
  closing: CashFlowClosing;
  availableUsd: { PS: number; IL: number };
  weeks: CashFlowResult[];
};

export function emptyCashFlowMovements(): CashFlowMovements {
  return {
    receivedUsd: 0,
    receivedIls: 0,
    transferUsd: 0,
    transferIls: 0,
    creditIls: 0,
    checksIls: 0,
    sentUsd: 0,
    sentIls: 0,
    psPurchaseIls: 0,
    toBankIls: 0,
    psPurchasedUsd: 0,
    psCommissionUsd: 0,
    psTurkeyUsd: 0,
    ilPurchaseIls: 0,
    ilPurchasedUsd: 0,
    ilCommissionIls: 0,
    ilTurkeyUsd: 0,
  };
}

export function openingFromBooks(books: BookBalances): CashFlowOpening {
  return {
    psUsd: roundMoney(books.PS_USD),
    psIls: roundMoney(books.PS_ILS),
    ilCashUsd: roundMoney(books.IL_CASH_USD),
    ilCashIls: roundMoney(books.IL_CASH_ILS),
    ilBankUsd: roundMoney(books.IL_USD),
    ilBankIls: roundMoney(books.IL_ILS),
  };
}

export function openingFromRollup(books: Record<BookId, BookRollup>): CashFlowOpening {
  const balances = emptyBooks();
  for (const id of Object.keys(balances) as BookId[]) {
    balances[id] = roundMoney(books[id]?.opening ?? 0);
  }
  return openingFromBooks(balances);
}

export function booksFromOpening(opening: CashFlowOpening): BookBalances {
  return {
    PS_USD: roundMoney(opening.psUsd),
    PS_ILS: roundMoney(opening.psIls),
    IL_CASH_USD: roundMoney(opening.ilCashUsd),
    IL_CASH_ILS: roundMoney(opening.ilCashIls),
    IL_USD: roundMoney(opening.ilBankUsd),
    IL_ILS: roundMoney(opening.ilBankIls),
  };
}

export function booksFromClosing(closing: CashFlowClosing): BookBalances {
  return {
    PS_USD: roundMoney(closing.PS_USD),
    PS_ILS: roundMoney(closing.PS_ILS),
    IL_CASH_USD: roundMoney(closing.IL_CASH_USD),
    IL_CASH_ILS: roundMoney(closing.IL_CASH_ILS),
    IL_USD: roundMoney(closing.IL_USD),
    IL_ILS: roundMoney(closing.IL_ILS),
  };
}

/** נרכש = שקל לרכישה ÷ שער הרכישה של אותה רכישה. */
export function purchasedUsdFromFx(fx: Pick<SimpleFx, "ilsAmount" | "rate" | "usdReceived">): number {
  if (Number.isFinite(fx.ilsAmount) && fx.ilsAmount > 0 && Number.isFinite(fx.rate) && fx.rate > 0) {
    return usdFromIls(fx.ilsAmount, fx.rate) ?? 0;
  }
  return Number.isFinite(fx.usdReceived) && fx.usdReceived > 0 ? roundMoney(fx.usdReceived) : 0;
}

function uniqueFx(rows: SimpleFx[]): SimpleFx[] {
  const seen = new Set<string>();
  const out: SimpleFx[] = [];
  for (const row of rows) {
    if (!row.id || seen.has(row.id)) continue;
    seen.add(row.id);
    out.push(row);
  }
  return out;
}

export function purchasedUsdByTrack(rows: SimpleFx[], track: "PS" | "IL"): number {
  return roundMoney(
    uniqueFx(rows)
      .filter((row) => (row.track === "IL" ? "IL" : "PS") === track)
      .reduce((sum, row) => sum + purchasedUsdFromFx(row), 0),
  );
}

export function movementsFromFacts(facts: WeekFacts): CashFlowMovements {
  const receipts = receiptCards(0, facts.intake);
  const activity = describeWeekActivity(facts);
  return {
    receivedUsd: receipts.receivedUsd,
    receivedIls: receipts.receivedCashIls,
    transferUsd: receipts.transfer.usd,
    transferIls: receipts.transfer.ils,
    creditIls: receipts.credit.ils,
    checksIls: receipts.checks.ils,
    sentUsd: activity.ilToPsUsd,
    sentIls: activity.ilToPsIls,
    psPurchaseIls: activity.fxPs.ils,
    toBankIls: activity.bankIls,
    psPurchasedUsd: purchasedUsdByTrack(facts.fx, "PS"),
    psCommissionUsd: activity.psCommissionUsd,
    psTurkeyUsd: activity.turkeyOutUsd.PS,
    ilPurchaseIls: activity.fxIl.ils,
    ilPurchasedUsd: purchasedUsdByTrack(facts.fx, "IL"),
    ilCommissionIls: activity.ilCommissionIls,
    ilTurkeyUsd: activity.turkeyOutUsd.IL,
  };
}

export function addCashFlowMovements(left: CashFlowMovements, right: CashFlowMovements): CashFlowMovements {
  const out = emptyCashFlowMovements();
  for (const key of Object.keys(out) as (keyof CashFlowMovements)[]) {
    out[key] = roundMoney(left[key] + right[key]);
  }
  return out;
}

export function computeCashFlow(
  week: string,
  opening: CashFlowOpening,
  movements: CashFlowMovements,
): CashFlowResult {
  const open = openingFromBooks(booksFromOpening(opening));
  const move = { ...emptyCashFlowMovements(), ...movements };
  for (const key of Object.keys(move) as (keyof CashFlowMovements)[]) {
    move[key] = roundMoney(move[key]);
  }

  const psCashIls = roundMoney(open.psIls + move.sentIls - move.psPurchaseIls - move.toBankIls);
  const psAvailableUsd = roundMoney(open.psUsd + move.sentUsd + move.psPurchasedUsd - move.psCommissionUsd);
  const psCashUsd = roundMoney(psAvailableUsd - move.psTurkeyUsd);
  const ilCashIls = roundMoney(open.ilCashIls + move.receivedIls - move.sentIls);
  const ilCashUsd = roundMoney(open.ilCashUsd + move.receivedUsd - move.sentUsd);
  const ilBankIls = roundMoney(
    open.ilBankIls + move.transferIls + move.creditIls + move.checksIls + move.toBankIls - move.ilPurchaseIls - move.ilCommissionIls,
  );
  const ilAvailableUsd = roundMoney(open.ilBankUsd + move.transferUsd + move.ilPurchasedUsd);
  const ilBankUsd = roundMoney(ilAvailableUsd - move.ilTurkeyUsd);

  return {
    week,
    opening: open,
    movements: move,
    closing: {
      PS_USD: psCashUsd,
      PS_ILS: psCashIls,
      IL_CASH_USD: ilCashUsd,
      IL_CASH_ILS: ilCashIls,
      IL_USD: ilBankUsd,
      IL_ILS: ilBankIls,
    },
    availableUsd: { PS: psAvailableUsd, IL: ilAvailableUsd },
  };
}

export function computeCashFlowWeek(facts: WeekFacts, opening: BookBalances): CashFlowResult {
  return computeCashFlow(facts.week, openingFromBooks(opening), movementsFromFacts(facts));
}

export function computeCashFlowWeeks(
  weeks: Array<{ facts: WeekFacts; opening: BookBalances }>,
): CashFlowResult[] {
  return weeks.map((row) => computeCashFlowWeek(row.facts, row.opening));
}

export function chainCashFlowWeeks(
  weeks: WeekFacts[],
  initial: BookBalances = emptyBooks(),
): CashFlowResult[] {
  const sorted = [...weeks].sort((a, b) => weekSortKey(a.week) - weekSortKey(b.week));
  const seen = new Set<string>();
  let opening = { ...initial };
  const out: CashFlowResult[] = [];
  for (const facts of sorted) {
    if (seen.has(facts.week)) continue;
    seen.add(facts.week);
    const result = computeCashFlowWeek(facts, opening);
    out.push(result);
    opening = booksFromClosing(result.closing);
  }
  return out;
}

/** טווח: פתיחה מתחילת השבוע הראשון, תנועות מצטברות, סגירה בסוף השבוע האחרון. */
export function computeCashFlowRange(weeks: CashFlowResult[]): CashFlowRangeResult {
  const ordered = [...weeks].sort((a, b) => weekSortKey(a.week) - weekSortKey(b.week));
  const first = ordered[0];
  const last = ordered[ordered.length - 1];
  const opening = first?.opening ?? openingFromBooks(emptyBooks());
  const movements = ordered.reduce((sum, week) => addCashFlowMovements(sum, week.movements), emptyCashFlowMovements());
  const computed = computeCashFlow(last?.week ?? "", opening, movements);
  return {
    from: first?.week ?? "",
    to: last?.week ?? "",
    opening: computed.opening,
    movements: computed.movements,
    closing: computed.closing,
    availableUsd: computed.availableUsd,
    weeks: ordered,
  };
}

export function rollupFromCashFlow(result: CashFlowResult): Record<BookId, BookRollup> {
  const opening = booksFromOpening(result.opening);
  const closing = booksFromClosing(result.closing);
  const books = {} as Record<BookId, BookRollup>;
  for (const id of Object.keys(opening) as BookId[]) {
    const open = opening[id];
    const close = closing[id];
    const delta = roundMoney(close - open);
    books[id] = {
      opening: open,
      incoming: delta > 0 ? delta : 0,
      outgoing: delta < 0 ? roundMoney(-delta) : 0,
      closing: close,
    };
  }
  return books;
}
