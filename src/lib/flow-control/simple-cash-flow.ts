/**
 * חישוב בקרת תזרים פשוטה.
 * לא כותב למסד ולא משנה FIFO, חוב, זכות, קליטה או הוצאות.
 * סגירה = פתיחה + נכנס − יוצא, בנפרד לכל ספר.
 * דולר שנרכש = שקלים / שער. עמלה נרשמת בנפרד מההמרה.
 */

export const BOOK_IDS = ["PS_USD", "PS_ILS", "IL_CASH_USD", "IL_CASH_ILS", "IL_USD", "IL_ILS"] as const;
export type BookId = (typeof BOOK_IDS)[number];

export type BookBalances = Record<BookId, number>;

export type BookRollup = {
  opening: number;
  incoming: number;
  outgoing: number;
  closing: number;
};

export type SimpleExpense = {
  id: string;
  amount: number;
  currency: "USD" | "ILS";
  paymentMethod: string;
  notes: string | null;
};

export type SimpleFx = {
  id: string;
  track: "PS" | "IL";
  ilsAmount: number;
  usdReceived: number;
  rate: number;
  commissionUsd: number;
  commissionIls: number;
  /** יתרה שעברה לבנק אחרי הרכישה. אינה חלק מסכום ההמרה. */
  remainderBankIls: number;
  note?: string | null;
  turkeyTransferId?: string | null;
  allocationTracked?: boolean;
  usdToCash?: number;
};

export type SimpleTurkey = {
  id: string;
  type: string;
  currency: "USD" | "ILS";
  amount: number;
  reference: string | null;
  metadata?: {
    assignedFxIds?: string[];
    assignedFxUsd?: number;
    assignedCommissionUsd?: number;
    fromUsd?: number;
    commissionDeducted?: boolean;
    reversedMovementId?: string;
  } | null;
};

export type WeekFacts = {
  week: string;
  intake: Record<string, number | undefined>;
  expenses: SimpleExpense[];
  fx: SimpleFx[];
  turkey: SimpleTurkey[];
};

export type ReceiptCards = {
  ordersUsd: number;
  receivedUsd: number;
  receivedCashIls: number;
  credit: { ils: number; usd: number };
  transfer: { ils: number; usd: number };
  checks: { ils: number; usd: number };
};

export type WeekProjection = {
  receipts: ReceiptCards;
  books: Record<BookId, BookRollup>;
  fxPurchasedUsd: { PS: number; IL: number };
  turkeyMoved: { book: BookId; amount: number }[];
  turkeyUnsourced: number;
};

export const TRANSFER_NOTE = /^SCF\|TRANSFER\|PS_TO_IL\|(USD|ILS)$/;
export const IL_TO_PS_NOTE = /^SCF\|TRANSFER\|IL_TO_PS\|(USD|ILS)$/;

export function roundMoney(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

export function emptyBooks(): BookBalances {
  return { PS_USD: 0, PS_ILS: 0, IL_CASH_USD: 0, IL_CASH_ILS: 0, IL_USD: 0, IL_ILS: 0 };
}

export function closingBooks(books: Record<BookId, BookRollup>): BookBalances {
  const out = emptyBooks();
  for (const id of BOOK_IDS) out[id] = roundMoney(books[id]?.closing ?? 0);
  return out;
}

export function openingBooks(books: Record<BookId, BookRollup>): BookBalances {
  const out = emptyBooks();
  for (const id of BOOK_IDS) out[id] = roundMoney(books[id]?.opening ?? 0);
  return out;
}

/** סכום דולר = סכום שקל / שער. בלי שער חיובי אין המרה. */
export function usdFromIls(ils: number, rate: number): number | null {
  if (!Number.isFinite(ils) || !Number.isFinite(rate) || rate <= 0) return null;
  return roundMoney(ils / rate);
}

export type IlBookBridge = {
  opening: number;
  incoming: number;
  fx: number;
  turkey: number;
  otherOut: number;
  closing: number;
};

/** גשר יתרות IL מתוך אותה הקרנה. רכישה יוצאת בשקלים ונכנסת בדולרים. העברה לטורקיה בדולר אינה נוגעת בשקלים. */
export function ilBookBridges(
  books: Record<BookId, BookRollup>,
  activity: WeekActivityView,
  cashFxUsd: number,
  cashTurkeyUsd?: number,
): { ils: IlBookBridge; usd: IlBookBridge } {
  const bought = roundMoney(cashFxUsd);
  const fxIls = roundMoney(activity.fxIl.ils);
  const turkey = roundMoney(cashTurkeyUsd ?? activity.turkeyOutUsd.IL);
  return {
    ils: {
      opening: books.IL_ILS.opening,
      incoming: books.IL_ILS.incoming,
      fx: fxIls,
      turkey: 0,
      otherOut: roundMoney(books.IL_ILS.outgoing - fxIls),
      closing: books.IL_ILS.closing,
    },
    usd: {
      opening: books.IL_USD.opening,
      incoming: roundMoney(books.IL_USD.incoming - bought),
      fx: bought,
      turkey,
      otherOut: roundMoney(books.IL_USD.outgoing - turkey),
      closing: books.IL_USD.closing,
    },
  };
}

export type IlFxWeekSummary = {
  purchasedUsd: number;
  paidIls: number;
  rate: number | null;
  turkeyUsd: number;
  availableUsd: number;
  availableIls: number;
};

/** סיכום רכישות IL השבוע. היתרה היא יתרת הספר, לא שארית של רכישה אחת. */
export function ilFxWeekSummary(input: {
  purchasedUsd: number;
  paidIls: number;
  turkeyUsd: number;
  availableUsd: number;
  availableIls: number;
}): IlFxWeekSummary {
  const purchasedUsd = roundMoney(input.purchasedUsd);
  const paidIls = roundMoney(input.paidIls);
  return {
    purchasedUsd,
    paidIls,
    rate: ilFxRate(purchasedUsd, paidIls),
    turkeyUsd: roundMoney(input.turkeyUsd),
    availableUsd: roundMoney(input.availableUsd),
    availableIls: roundMoney(input.availableIls),
  };
}

/** שער IL = שקלים ששולמו / דולרים שנרכשו. אין חלוקה באפס. */
export function ilFxRate(purchasedUsd: number, amountIls: number): number | null {
  if (!Number.isFinite(purchasedUsd) || !Number.isFinite(amountIls) || purchasedUsd <= 0 || amountIls <= 0) return null;
  const rate = amountIls / purchasedUsd;
  return Number.isFinite(rate) && rate > 0 ? rate : null;
}

/** תצוגת חלון רכישת מט״ח: שער, יתרת שקל ויתרת דולר אחרי הרכישה. רכישת IL מוסיפה את כל הדולר לקופה. */
export function cashFlowFxPurchasePreview(input: {
  availableIls: number;
  availableUsd: number;
  ilsAmount: number;
  usdReceived: number;
  creditUsdToCash?: boolean;
}): { rate: number | null; ilsAfter: number; usdAfter: number } {
  const ilsAmount = Number.isFinite(input.ilsAmount) && input.ilsAmount > 0 ? input.ilsAmount : 0;
  const usdReceived = Number.isFinite(input.usdReceived) && input.usdReceived > 0 ? input.usdReceived : 0;
  const creditCash = input.creditUsdToCash !== false;
  return {
    rate: ilFxRate(usdReceived, ilsAmount),
    ilsAfter: roundMoney(input.availableIls - ilsAmount),
    usdAfter: roundMoney(input.availableUsd + (creditCash ? usdReceived : 0)),
  };
}

export function ilFxUsdEnteredCash(facts: WeekFacts): number {
  return roundMoney(
    uniqueById(facts.fx)
      .filter((row) => row.track === "IL")
      .reduce((sum, row) => sum + ilFxUsdInCash(row), 0),
  );
}

export function ilTurkeyCashOutUsd(facts: WeekFacts): number {
  return roundMoney(
    uniqueById(facts.turkey).reduce((sum, move) => sum - ilTurkeyCashDelta(move, facts.fx), 0),
  );
}

/** רכישת מט״ח PS: דולר = שקלים / שער. יתרה שלילית נשמרת. העברה לבנק מוצעת רק מיתרה חיובית. */
export function psFxPurchaseQuote(input: {
  availableIls: number;
  availableUsd: number;
  ilsAmount: number;
  rate: number;
}): {
  rate: number | null;
  purchasedUsd: number;
  ilsAfter: number;
  usdAfter: number;
  proposedBankIls: number;
} {
  const ilsAmount = Number.isFinite(input.ilsAmount) && input.ilsAmount > 0 ? input.ilsAmount : 0;
  const rate = Number.isFinite(input.rate) && input.rate > 0 ? Math.round(input.rate * 10000) / 10000 : 0;
  const purchasedUsd = rate > 0 && ilsAmount > 0 ? roundMoney(ilsAmount / rate) : 0;
  const ilsAfter = roundMoney(input.availableIls - ilsAmount);
  return {
    rate: rate > 0 ? rate : null,
    purchasedUsd,
    ilsAfter,
    usdAfter: roundMoney(input.availableUsd + purchasedUsd),
    proposedBankIls: ilsAfter > 0.005 ? ilsAfter : 0,
  };
}

/** סכום ההעברה לבנק אחרי רכישה: יתרה שלילית לא מוסיפה העברה, והעברה שכבר נשמרה לא נמחקת. */
export function proposedPsBankTransferIls(savedBankIls: number, ilsAfterPurchase: number): number {
  const saved = Number.isFinite(savedBankIls) && savedBankIls > 0 ? roundMoney(savedBankIls) : 0;
  const leftover = Number.isFinite(ilsAfterPurchase) && ilsAfterPurchase > 0.005 ? roundMoney(ilsAfterPurchase) : 0;
  return roundMoney(saved + leftover);
}

export type TurkeySettlement = {
  ordersUsd: number;
  psUsd: number;
  ilUsd: number;
  transfersUsd: number;
  balanceUsd: number;
};

export function turkeyTransferUsd(move: SimpleTurkey): { source: "PS" | "IL"; amount: number } | null {
  const type = move.type.trim().toUpperCase();
  const sign = type === "TRANSFER_TO_TURKEY" ? 1 : type === "TRANSFER_REVERSAL" ? -1 : 0;
  if (sign === 0 || move.currency !== "USD") return null;
  const source = turkeyBookSource(move.reference);
  if (!source) return null;
  return { source, amount: roundMoney(Math.abs(move.amount) * sign) };
}

export function turkeySettlement(ordersUsd: number, psUsd: number, ilUsd: number): TurkeySettlement {
  const orders = roundMoney(ordersUsd);
  const ps = roundMoney(psUsd);
  const il = roundMoney(ilUsd);
  const transfers = roundMoney(ps + il);
  return { ordersUsd: orders, psUsd: ps, ilUsd: il, transfersUsd: transfers, balanceUsd: roundMoney(orders - transfers) };
}

/** יתרה לטורקיה נשענת על העברות שנשמרו. סכום ממתין שטרם נשמר אינו נספר כהועבר. */
export function turkeySettlementWithWeekDraft(
  settlement: TurkeySettlement,
  _savedWeek: { PS: number; IL: number },
  _draftWeek: { PS: number; IL: number },
): TurkeySettlement {
  return turkeySettlement(settlement.ordersUsd, settlement.psUsd, settlement.ilUsd);
}

export function turkeyRemainingLabel(balanceUsd: number): string {
  const tone = turkeySettlementTone(balanceUsd);
  if (tone === "credit") return `יתרת זכות ${formatUsd(-balanceUsd)}`;
  if (tone === "done") return formatUsd(0);
  return formatUsd(balanceUsd);
}

function formatUsd(n: number): string {
  const formatted = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(roundMoney(n));
  return `$${formatted}`;
}

export function emptyTurkeySettlement(): TurkeySettlement {
  return turkeySettlement(0, 0, 0);
}

/** יתרה מצטברת עד סוף כל שבוע. יתרה שלילית היא יתרת זכות מול טורקיה. */
export function accumulateTurkeySettlement(
  weeks: string[],
  ordersByWeek: Record<string, number>,
  turkeyByWeek: Map<string, SimpleTurkey[]>,
): Map<string, TurkeySettlement> {
  const sorted = [...weeks].sort((a, b) => weekSortKey(a) - weekSortKey(b));
  let orders = 0;
  let ps = 0;
  let il = 0;
  const out = new Map<string, TurkeySettlement>();
  const seenWeeks = new Set<string>();
  for (const week of sorted) {
    if (seenWeeks.has(week)) continue;
    seenWeeks.add(week);
    orders = roundMoney(orders + (ordersByWeek[week] ?? 0));
    const seenMoves = new Set<string>();
    for (const move of turkeyByWeek.get(week) ?? []) {
      if (!move.id || seenMoves.has(move.id)) continue;
      seenMoves.add(move.id);
      const part = turkeyTransferUsd(move);
      if (!part) continue;
      if (part.source === "PS") ps = roundMoney(ps + part.amount);
      else il = roundMoney(il + part.amount);
    }
    out.set(week, turkeySettlement(orders, ps, il));
  }
  return out;
}

export function turkeySettlementTone(balanceUsd: number): "due" | "done" | "credit" {
  const balance = roundMoney(balanceUsd);
  if (balance < 0) return "credit";
  if (balance === 0) return "done";
  return "due";
}

export function turkeyBookSource(reference: string | null | undefined): "PS" | "IL" | null {
  const ref = (reference ?? "").trim().toUpperCase();
  if (ref === "PS" || ref.startsWith("PS:") || ref.startsWith("PS ")) return "PS";
  if (ref === "IL" || ref.startsWith("IL:") || ref.startsWith("IL ")) return "IL";
  return null;
}

function channel(intake: Record<string, number | undefined>, key: string): number {
  const v = intake[key];
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

function uniqueById<T extends { id: string }>(rows: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const row of rows) {
    if (!row.id || seen.has(row.id)) continue;
    seen.add(row.id);
    out.push(row);
  }
  return out;
}

export function receiptCards(
  ordersUsd: number,
  intake: Record<string, number | undefined>,
): ReceiptCards {
  const credit = { ils: channel(intake, "CREDIT_CARD_ILS"), usd: 0 };
  const transfer = { ils: channel(intake, "BANK_TRANSFER_ILS"), usd: channel(intake, "BANK_TRANSFER_USD") };
  const checks = { ils: channel(intake, "CHECK_ILS"), usd: 0 };
  const receivedUsd = roundMoney(channel(intake, "CASH_USD"));
  return {
    ordersUsd: roundMoney(ordersUsd),
    receivedUsd,
    receivedCashIls: roundMoney(channel(intake, "CASH_ILS")),
    credit,
    transfer,
    checks,
  };
}

function bookFor(method: string, currency: "USD" | "ILS"): BookId {
  const cash = method.trim().toUpperCase() === "CASH";
  if (currency === "USD") return cash ? "IL_CASH_USD" : "IL_USD";
  return cash ? "IL_CASH_ILS" : "IL_ILS";
}

function cashExpenseBook(expense: SimpleExpense): BookId {
  const notes = (expense.notes ?? "").trim();
  const cash = expense.paymentMethod.trim().toUpperCase() === "CASH";
  if (COMMISSION_NOTE.test(notes) && cash && expense.currency === "USD") return "PS_USD";
  if (notes === "SCF|PS_CASH_OUT") return expense.currency === "USD" ? "PS_USD" : "PS_ILS";
  return bookFor(expense.paymentMethod, currencyOf(expense.currency));
}

function currencyOf(raw: string): "USD" | "ILS" {
  return raw.trim().toUpperCase() === "USD" ? "USD" : "ILS";
}

export function fxUsdAmount(fx: Pick<SimpleFx, "usdReceived" | "ilsAmount" | "rate">): number {
  if (Number.isFinite(fx.ilsAmount) && fx.ilsAmount > 0 && Number.isFinite(fx.rate) && fx.rate > 0) {
    return usdFromIls(fx.ilsAmount, fx.rate) ?? 0;
  }
  return Number.isFinite(fx.usdReceived) && fx.usdReceived > 0 ? roundMoney(fx.usdReceived) : 0;
}

/** דולר מרכישת IL שנכנס לקופת הדולר. כל רכישת IL נכנסת במלואה. */
export function ilFxUsdInCash(fx: SimpleFx): number {
  return fxUsdAmount(fx);
}

/** כל מט״ח IL ששויך להעברה כבר נמצא בקופת הדולר. */
export function ilAssignedFxAlreadyInCash(purchases: SimpleFx[], assignedFxUsd: number): number {
  const purchased = roundMoney(
    purchases.filter((fx) => fx.track === "IL").reduce((sum, fx) => sum + fxUsdAmount(fx), 0),
  );
  return roundMoney(Math.min(purchased, Math.max(0, assignedFxUsd)));
}

export function ilTurkeyCashDelta(move: SimpleTurkey, purchases: SimpleFx[]): number {
  const type = move.type.trim().toUpperCase();
  const direction = type === "TRANSFER_TO_TURKEY" ? -1 : type === "TRANSFER_REVERSAL" ? 1 : 0;
  if (direction === 0) return 0;
  const amount = roundMoney(Math.abs(move.amount));
  const source = turkeyBookSource(move.reference);
  if (source !== "IL" || move.currency === "ILS") return roundMoney(amount * direction);
  const fromUsd = move.metadata?.fromUsd;
  const assignedFxUsd = move.metadata?.assignedFxUsd;
  if (move.metadata?.commissionDeducted !== true || fromUsd == null || assignedFxUsd == null) {
    return roundMoney(amount * direction);
  }
  const cashFx = ilAssignedFxAlreadyInCash(purchases, assignedFxUsd);
  const cashOut = roundMoney(Math.max(0, fromUsd) + cashFx);
  return cashOut === 0 ? 0 : roundMoney(cashOut * direction);
}

function applyDelta(rollups: Record<BookId, BookRollup>, book: BookId, delta: number) {
  if (!Number.isFinite(delta) || delta === 0) return;
  const row = rollups[book];
  if (delta > 0) row.incoming = roundMoney(row.incoming + delta);
  else row.outgoing = roundMoney(row.outgoing + -delta);
  row.closing = roundMoney(row.opening + row.incoming - row.outgoing);
}

function freshRollups(opening: BookBalances): Record<BookId, BookRollup> {
  const books = {} as Record<BookId, BookRollup>;
  for (const id of BOOK_IDS) {
    const open = roundMoney(opening[id] ?? 0);
    books[id] = { opening: open, incoming: 0, outgoing: 0, closing: open };
  }
  return books;
}

export function projectWeek(
  facts: WeekFacts,
  opening: BookBalances,
  ordersUsd = 0,
): WeekProjection {
  const books = freshRollups(opening);
  const intake = facts.intake;
  applyDelta(books, "IL_CASH_USD", channel(intake, "CASH_USD"));
  applyDelta(books, "IL_CASH_ILS", channel(intake, "CASH_ILS"));
  applyDelta(
    books,
    "IL_USD",
    channel(intake, "BANK_TRANSFER_USD") +
      channel(intake, "OTHER_USD"),
  );
  applyDelta(
    books,
    "IL_ILS",
    channel(intake, "BANK_TRANSFER_ILS") +
      channel(intake, "CREDIT_CARD_ILS") +
      channel(intake, "CHECK_ILS") +
      channel(intake, "OTHER_ILS"),
  );

  for (const expense of uniqueById(facts.expenses)) {
    const notes = (expense.notes ?? "").trim();
    const sent = IL_TO_PS_NOTE.exec(notes);
    if (sent) {
      const cur = sent[1] === "USD" ? "USD" : "ILS";
      const ilCash: BookId = cur === "USD" ? "IL_CASH_USD" : "IL_CASH_ILS";
      const ps: BookId = cur === "USD" ? "PS_USD" : "PS_ILS";
      applyDelta(books, ilCash, -expense.amount);
      applyDelta(books, ps, expense.amount);
      continue;
    }
    const transfer = TRANSFER_NOTE.exec(notes);
    if (transfer) {
      const cur = transfer[1] === "USD" ? "USD" : "ILS";
      const ps = cur === "USD" ? "PS_USD" : "PS_ILS";
      const il = cur === "USD" ? "IL_USD" : "IL_ILS";
      applyDelta(books, ps, -expense.amount);
      applyDelta(books, il, expense.amount);
      continue;
    }
    if (notes === "SCF|COMMISSION|TURKEY") continue;
    applyDelta(books, cashExpenseBook(expense), -expense.amount);
  }

  const fxPurchasedUsd = { PS: 0, IL: 0 };
  for (const fx of uniqueById(facts.fx)) {
    const track = fx.track === "IL" ? "IL" : "PS";
    const ilsBook: BookId = track === "PS" ? "PS_ILS" : "IL_ILS";
    const usdBook: BookId = track === "PS" ? "PS_USD" : "IL_USD";
    const usd = fxUsdAmount(fx);
    applyDelta(books, ilsBook, -fx.ilsAmount);
    applyDelta(books, usdBook, track === "IL" ? ilFxUsdInCash(fx) : usd);
    fxPurchasedUsd[track] = roundMoney(fxPurchasedUsd[track] + usd);
    if (fx.commissionIls) applyDelta(books, ilsBook, -fx.commissionIls);
    if (fx.commissionUsd) applyDelta(books, usdBook, -fx.commissionUsd);
    if (track === "PS" && fx.remainderBankIls > 0) {
      applyDelta(books, "PS_ILS", -fx.remainderBankIls);
      applyDelta(books, "IL_ILS", fx.remainderBankIls);
    }
  }

  const turkeyMoved: { book: BookId; amount: number }[] = [];
  let turkeyUnsourced = 0;
  for (const move of uniqueById(facts.turkey)) {
    const type = move.type.trim().toUpperCase();
    const direction = type === "TRANSFER_TO_TURKEY" ? -1 : type === "TRANSFER_REVERSAL" ? 1 : 0;
    if (direction === 0) continue;
    const source = turkeyBookSource(move.reference);
    if (!source) {
      turkeyUnsourced += 1;
      continue;
    }
    const book: BookId =
      source === "PS"
        ? move.currency === "ILS"
          ? "PS_ILS"
          : "PS_USD"
        : move.currency === "ILS"
          ? "IL_ILS"
          : "IL_USD";
    const amount = book === "IL_USD" ? ilTurkeyCashDelta(move, facts.fx) : roundMoney(Math.abs(move.amount) * direction);
    applyDelta(books, book, amount);
    turkeyMoved.push({ book, amount });
  }

  return {
    receipts: receiptCards(ordersUsd, intake),
    books,
    fxPurchasedUsd,
    turkeyMoved,
    turkeyUnsourced,
  };
}

export function projectWeeks(
  weeks: WeekFacts[],
  initial: BookBalances = emptyBooks(),
  ordersUsdByWeek: Record<string, number> = {},
): Record<string, WeekProjection> {
  const sorted = [...weeks].sort((a, b) => weekSortKey(a.week) - weekSortKey(b.week));
  let opening = { ...initial };
  const out: Record<string, WeekProjection> = {};
  const seen = new Set<string>();
  for (const week of sorted) {
    if (seen.has(week.week)) continue;
    seen.add(week.week);
    const projected = projectWeek(week, opening, ordersUsdByWeek[week.week] ?? 0);
    out[week.week] = projected;
    opening = closingBooks(projected.books);
  }
  return out;
}

export function weekSortKey(code: string): number {
  const m = /AH-(\d+)/i.exec(code.trim());
  return m ? Number(m[1]) : 0;
}

export type FxCell = { ils: number; usd: number; rate: number | null };

export type WeekActivityView = {
  psUsdOut: number;
  psIlsOut: number;
  psCommissionUsd: number;
  psCommissionIls: number;
  ilCommissionUsd: number;
  ilCommissionIls: number;
  fxPs: FxCell;
  fxIl: FxCell;
  turkeyOutUsd: { PS: number; IL: number };
  turkeyOutIls: { PS: number; IL: number };
  bankIls: number;
  psToIlUsd: number;
  ilToPsUsd: number;
  ilToPsIls: number;
};

export type PeriodSummary = {
  weekCount: number;
  emptyWeekCount: number;
  ordersUsd: number;
  receivedUsd: number;
  receivedCashIls: number;
  transferUsd: number;
  transferIls: number;
  creditUsd: number;
  creditIls: number;
  checksUsd: number;
  checksIls: number;
  fxPurchasedUsd: { PS: number; IL: number };
  fxIls: { PS: number; IL: number };
  turkeyOutUsd: { PS: number; IL: number };
  turkeyOutIls: { PS: number; IL: number };
  psToIlUsd: number;
  fxDifferenceIls: number;
  closingWeek: string;
  closing: BookBalances;
};

export const COMMISSION_NOTE = /^SCF\|COMMISSION(?:\|TURKEY)?$/;

export function methodTotals(cards: Pick<ReceiptCards, "credit" | "transfer" | "checks">): { ils: number; usd: number } {
  return {
    ils: roundMoney(cards.credit.ils + cards.transfer.ils + cards.checks.ils),
    usd: roundMoney(cards.credit.usd + cards.transfer.usd + cards.checks.usd),
  };
}

/** תקבולי בנק IL בשקלים: העברה + אשראי + צ'קים. מזומן ₪ נכנס לקופת IL. */
export function ilBankIlsReceipts(cards: Pick<ReceiptCards, "credit" | "transfer" | "checks">): number {
  return methodTotals(cards).ils;
}

export type IlIlsBankBreakdown = {
  bankIls: number;
  creditIls: number;
  checksIls: number;
  psToIlIls: number;
  totalIls: number;
};

/** פירוט שקל IL בבנק: תקבולי בנק + העברות מ-PS. העברה מ-PS אינה תקבול חדש, ומזומן PS אינו נכלל. */
export function ilIlsBankBreakdown(
  cards: Pick<ReceiptCards, "credit" | "transfer" | "checks">,
  psToIlIls: number,
): IlIlsBankBreakdown {
  const bankIls = roundMoney(cards.transfer.ils);
  const creditIls = roundMoney(cards.credit.ils);
  const checksIls = roundMoney(cards.checks.ils);
  const transferredIls = roundMoney(psToIlIls);
  return {
    bankIls,
    creditIls,
    checksIls,
    psToIlIls: transferredIls,
    totalIls: roundMoney(bankIls + creditIls + checksIls + transferredIls),
  };
}

export function psUsdTransferUsd(activity: Pick<WeekActivityView, "psToIlUsd" | "turkeyOutUsd">): number {
  return roundMoney(activity.psToIlUsd + activity.turkeyOutUsd.PS);
}

/** עמלה חדשה: PS בדולר ו-IL בשקל. סכום חיובי הוא עמלה ששולמה ומקטינה את הספר. */
export function commissionMovement(paymentMethod: string, amount: number): { currency: "USD" | "ILS"; amount: number } {
  const ps = paymentMethod.trim().toUpperCase() === "CASH";
  return { currency: ps ? "USD" : "ILS", amount: Math.abs(amount) };
}

/** יציאה מותרת רק עד היתרה הקיימת של אותו ספר. */
export function movementWithinBalance(available: number, amount: number): boolean {
  if (!Number.isFinite(amount) || amount <= 0) return false;
  return amount <= roundMoney(available) + 0.001;
}

export function movementCharge(input: {
  amount: number;
  currency: "USD" | "ILS";
  paymentMethod: string;
  notes: string;
}): { book: BookId; amount: number } | null {
  if (!Number.isFinite(input.amount) || input.amount === 0) return null;
  const transfer = TRANSFER_NOTE.exec(input.notes.trim());
  const sent = IL_TO_PS_NOTE.exec(input.notes.trim());
  if (sent) {
    const currency = sent[1] === "USD" ? "USD" : "ILS";
    return { book: currency === "USD" ? "IL_CASH_USD" : "IL_CASH_ILS", amount: Math.abs(input.amount) };
  }
  if (transfer) {
    const currency = transfer[1] === "USD" ? "USD" : "ILS";
    return { book: currency === "USD" ? "PS_USD" : "PS_ILS", amount: Math.abs(input.amount) };
  }
  if (input.notes.trim() === "SCF|COMMISSION|TURKEY") return null;
  if (COMMISSION_NOTE.test(input.notes.trim())) {
    const fixed = commissionMovement(input.paymentMethod, input.amount);
    return { book: fixed.currency === "USD" ? "PS_USD" : "IL_ILS", amount: fixed.amount };
  }
  if (input.amount < 0) return null;
  if (input.notes.trim() === "SCF|PS_CASH_OUT") {
    return { book: input.currency === "USD" ? "PS_USD" : "PS_ILS", amount: input.amount };
  }
  const cash = input.paymentMethod.trim().toUpperCase() === "CASH";
  const book: BookId =
    input.currency === "USD" ? (cash ? "IL_CASH_USD" : "IL_USD") : cash ? "IL_CASH_ILS" : "IL_ILS";
  return { book, amount: input.amount };
}

/** רכישת מט״ח מותרת גם כשסכום הרכישה גדול מיתרת השקלים. הסכום חייב להיות חיובי. */
export function fxPurchaseWithinBalance(_availableIls: number, ilsAmount: number): boolean {
  return Number.isFinite(ilsAmount) && ilsAmount > 0;
}

export function movementRevision(facts: WeekFacts, ordersUsd = 0): string {
  const parts: string[] = [`o:${roundMoney(ordersUsd)}`];
  const intake = Object.entries(facts.intake)
    .filter((entry) => typeof entry[1] === "number" && entry[1] !== 0)
    .sort((a, b) => a[0].localeCompare(b[0]));
  for (const [key, value] of intake) parts.push(`i:${key}:${value}`);
  for (const row of uniqueById(facts.expenses)) {
    parts.push(`e:${row.id}:${row.amount}:${row.currency}:${row.paymentMethod}:${row.notes ?? ""}`);
  }
  for (const row of uniqueById(facts.fx)) {
    parts.push(
      `f:${row.id}:${row.track}:${row.ilsAmount}:${row.usdReceived}:${row.rate}:${row.commissionUsd}:${row.commissionIls}:${row.remainderBankIls}`,
    );
  }
  for (const row of uniqueById(facts.turkey)) {
    parts.push(`t:${row.id}:${row.type}:${row.currency}:${row.amount}:${row.reference ?? ""}`);
  }
  parts.sort();
  return parts.join("|");
}

export function weekHasActivity(facts: WeekFacts, ordersUsd = 0): boolean {
  if (roundMoney(ordersUsd) !== 0) return true;
  if (Object.values(facts.intake).some((value) => typeof value === "number" && value !== 0)) return true;
  return facts.expenses.length > 0 || facts.fx.length > 0 || facts.turkey.length > 0;
}

function emptyFx(): FxCell {
  return { ils: 0, usd: 0, rate: null };
}

function fxCell(rows: SimpleFx[]): FxCell {
  if (rows.length === 0) return emptyFx();
  const ils = roundMoney(rows.reduce((sum, row) => sum + row.ilsAmount, 0));
  const usd = roundMoney(rows.reduce((sum, row) => sum + fxUsdAmount(row), 0));
  const rates = [...new Set(rows.map((row) => row.rate).filter((rate) => rate > 0))];
  return { ils, usd, rate: rates.length === 1 ? rates[0]! : null };
}

export function describeWeekActivity(facts: WeekFacts): WeekActivityView {
  const activity: WeekActivityView = {
    psUsdOut: 0,
    psIlsOut: 0,
    psCommissionUsd: 0,
    psCommissionIls: 0,
    ilCommissionUsd: 0,
    ilCommissionIls: 0,
    fxPs: emptyFx(),
    fxIl: emptyFx(),
    turkeyOutUsd: { PS: 0, IL: 0 },
    turkeyOutIls: { PS: 0, IL: 0 },
    bankIls: 0,
    psToIlUsd: 0,
    ilToPsUsd: 0,
    ilToPsIls: 0,
  };
  for (const expense of uniqueById(facts.expenses)) {
    const sent = IL_TO_PS_NOTE.exec((expense.notes ?? "").trim());
    if (sent) {
      if (sent[1] === "USD") activity.ilToPsUsd = roundMoney(activity.ilToPsUsd + expense.amount);
      else activity.ilToPsIls = roundMoney(activity.ilToPsIls + expense.amount);
      continue;
    }
    const internal = TRANSFER_NOTE.exec((expense.notes ?? "").trim());
    if (internal) {
      if (internal[1] === "USD") activity.psToIlUsd = roundMoney(activity.psToIlUsd + expense.amount);
      else activity.bankIls = roundMoney(activity.bankIls + expense.amount);
      continue;
    }
    const commission = COMMISSION_NOTE.test((expense.notes ?? "").trim());
    const ps = expense.paymentMethod.trim().toUpperCase() === "CASH";
    if (commission) {
      if (ps && expense.currency === "USD") activity.psCommissionUsd = roundMoney(activity.psCommissionUsd + expense.amount);
      else if (ps) activity.psCommissionIls = roundMoney(activity.psCommissionIls + expense.amount);
      else if (expense.currency === "USD") activity.ilCommissionUsd = roundMoney(activity.ilCommissionUsd + expense.amount);
      else activity.ilCommissionIls = roundMoney(activity.ilCommissionIls + expense.amount);
      continue;
    }
    if ((expense.notes ?? "").trim() !== "SCF|PS_CASH_OUT") continue;
    if (expense.currency === "USD") activity.psUsdOut = roundMoney(activity.psUsdOut + expense.amount);
    else activity.psIlsOut = roundMoney(activity.psIlsOut + expense.amount);
  }
  const fx = uniqueById(facts.fx);
  activity.fxPs = fxCell(fx.filter((row) => row.track !== "IL"));
  activity.fxIl = fxCell(fx.filter((row) => row.track === "IL"));
  for (const row of fx) {
    const ps = row.track !== "IL";
    if (row.commissionUsd) {
      if (ps) activity.psCommissionUsd = roundMoney(activity.psCommissionUsd + row.commissionUsd);
      else activity.ilCommissionUsd = roundMoney(activity.ilCommissionUsd + row.commissionUsd);
    }
    if (row.commissionIls) {
      if (ps) activity.psCommissionIls = roundMoney(activity.psCommissionIls + row.commissionIls);
      else activity.ilCommissionIls = roundMoney(activity.ilCommissionIls + row.commissionIls);
    }
    if (ps && row.remainderBankIls > 0) activity.bankIls = roundMoney(activity.bankIls + row.remainderBankIls);
  }
  for (const move of uniqueById(facts.turkey)) {
    const type = move.type.trim().toUpperCase();
    const outbound = type === "TRANSFER_TO_TURKEY" ? 1 : type === "TRANSFER_REVERSAL" ? -1 : 0;
    if (outbound === 0) continue;
    const source = turkeyBookSource(move.reference);
    if (!source) continue;
    const amount = roundMoney(Math.abs(move.amount) * outbound);
    if (move.currency === "ILS") {
      activity.turkeyOutIls[source] = roundMoney(activity.turkeyOutIls[source] + amount);
    } else {
      activity.turkeyOutUsd[source] = roundMoney(activity.turkeyOutUsd[source] + amount);
    }
  }
  return activity;
}

export function summarizeCashFlowWeeks(
  weeks: Array<{
    week: string;
    empty: boolean;
    ordersUsd: number;
    receipts: ReceiptCards;
    books: Record<BookId, BookRollup>;
    fxPurchasedUsd: { PS: number; IL: number };
    activity: WeekActivityView;
    fxDifferenceIls?: number;
  }>,
): PeriodSummary {
  const summary: PeriodSummary = {
    weekCount: weeks.length,
    emptyWeekCount: weeks.filter((week) => week.empty).length,
    ordersUsd: 0,
    receivedUsd: 0,
    receivedCashIls: 0,
    transferUsd: 0,
    transferIls: 0,
    creditUsd: 0,
    creditIls: 0,
    checksUsd: 0,
    checksIls: 0,
    fxPurchasedUsd: { PS: 0, IL: 0 },
    fxIls: { PS: 0, IL: 0 },
    turkeyOutUsd: { PS: 0, IL: 0 },
    turkeyOutIls: { PS: 0, IL: 0 },
    psToIlUsd: 0,
    fxDifferenceIls: 0,
    closingWeek: weeks[weeks.length - 1]?.week ?? "",
    closing: emptyBooks(),
  };
  for (const week of weeks) {
    summary.ordersUsd = roundMoney(summary.ordersUsd + week.ordersUsd);
    summary.receivedUsd = roundMoney(summary.receivedUsd + week.receipts.receivedUsd);
    summary.receivedCashIls = roundMoney(summary.receivedCashIls + week.receipts.receivedCashIls);
    summary.transferUsd = roundMoney(summary.transferUsd + week.receipts.transfer.usd);
    summary.transferIls = roundMoney(summary.transferIls + week.receipts.transfer.ils);
    summary.creditUsd = roundMoney(summary.creditUsd + week.receipts.credit.usd);
    summary.creditIls = roundMoney(summary.creditIls + week.receipts.credit.ils);
    summary.checksUsd = roundMoney(summary.checksUsd + week.receipts.checks.usd);
    summary.checksIls = roundMoney(summary.checksIls + week.receipts.checks.ils);
    summary.fxPurchasedUsd.PS = roundMoney(summary.fxPurchasedUsd.PS + week.fxPurchasedUsd.PS);
    summary.fxPurchasedUsd.IL = roundMoney(summary.fxPurchasedUsd.IL + week.fxPurchasedUsd.IL);
    summary.fxIls.PS = roundMoney(summary.fxIls.PS + week.activity.fxPs.ils);
    summary.fxIls.IL = roundMoney(summary.fxIls.IL + week.activity.fxIl.ils);
    summary.turkeyOutUsd.PS = roundMoney(summary.turkeyOutUsd.PS + week.activity.turkeyOutUsd.PS);
    summary.turkeyOutUsd.IL = roundMoney(summary.turkeyOutUsd.IL + week.activity.turkeyOutUsd.IL);
    summary.turkeyOutIls.PS = roundMoney(summary.turkeyOutIls.PS + week.activity.turkeyOutIls.PS);
    summary.turkeyOutIls.IL = roundMoney(summary.turkeyOutIls.IL + week.activity.turkeyOutIls.IL);
    summary.psToIlUsd = roundMoney(summary.psToIlUsd + week.activity.psToIlUsd);
    summary.fxDifferenceIls = roundMoney(summary.fxDifferenceIls + (week.fxDifferenceIls ?? 0));
  }
  const last = weeks[weeks.length - 1];
  if (last) {
    summary.closing = closingBooks(last.books);
  }
  return summary;
}
