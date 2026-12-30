/**
 * פירוט בקרת תזרים.
 * השורות נגזרות מאותן פונקציות של הכרטיס. אין כאן נוסחת יתרה חדשה.
 */
import type { CashDailyMethodId } from "@/lib/cash-control-daily";
import {
  captureKeysWithMethodAllocations,
  getFlowPaymentContributions,
  shouldContributePaymentToFlowIntake,
  type FlowPaymentVatFields,
} from "@/lib/flow-control/flow-calculation-service";
import {
  COMMISSION_NOTE,
  IL_TO_PS_NOTE,
  TRANSFER_NOTE,
  ilFxUsdInCash,
  ilTurkeyCashDelta,
  projectWeek,
  roundMoney,
  turkeyBookSource,
  usdFromIls,
  type BookId,
  type SimpleExpense,
  type SimpleFx,
  type SimpleTurkey,
  type WeekFacts,
} from "@/lib/flow-control/simple-cash-flow";

export const DRILL_MOTION_MS = 220;

export function drillCloseDelay(reducedMotion: boolean): number {
  return reducedMotion ? 0 : DRILL_MOTION_MS;
}

export type DrillKind =
  | "orders"
  | "receivedUsd"
  | "receivedIls"
  | "credit"
  | "transfer"
  | "checks"
  | "ilBankIls"
  | "methods"
  | "psUsdTransfer"
  | "ilPart"
  | "turkeySettlement"
  | "book"
  | "fx"
  | "turkey"
  | "commission"
  | "cashOut"
  | "bank"
  | "fxDifference";

export type DrillRequest = {
  kind: DrillKind;
  weeks: string[];
  bookId?: BookId;
  track?: "PS" | "IL";
  currency?: "USD" | "ILS";
  expected?: number;
  expectedIls?: number;
  opening?: number;
  part?: IlBalancePart;
};

export type IlBalancePart = "ilsIn" | "ilsFx" | "ilsOut" | "usdBuy" | "usdIn" | "usdTurkey" | "usdOut";

export type DrillOrder = {
  id: string;
  week: string;
  date: string;
  orderNumber: string;
  customerCode: string;
  customerName: string;
  amount: number;
  status: string;
};

export type DrillPaymentSource = FlowPaymentVatFields & {
  week: string;
  dateLabel: string;
  customerName: string;
  orderNumber: string;
  orderId: string | null;
};

export type DrillPaymentPart = {
  id: string;
  paymentId: string;
  week: string;
  date: string;
  paymentCode: string;
  customerName: string;
  orderNumber: string;
  orderId: string | null;
  column: CashDailyMethodId;
  methodLabel: string;
  amount: number;
  currency: "USD" | "ILS";
  receiver: "PS" | "IL";
};

export type DrillMove = {
  id: string;
  week: string;
  label: string;
  detail: string;
  effect: number;
  currency: "USD" | "ILS";
  when: string;
  user: string;
};

export type DrillColumn = { key: string; label: string; numeric?: boolean };

export type DrillRow = {
  id: string;
  cells: Record<string, string>;
  orderId?: string;
  paymentId?: string;
  filterKey?: string;
  amountValue?: number;
};

export type DrillMethodFilter = {
  id: string;
  label: string;
  value: string;
  amount: number;
};

export type DrillResult = {
  title: string;
  weekLabel: string;
  headline: string;
  columns: DrillColumn[];
  rows: DrillRow[];
  totalRows: number;
  footerTotal: string;
  cardTotal: string;
  gapLabel: string | null;
  summary: { label: string; value: string }[];
  methodFilters?: DrillMethodFilter[];
  edit: "PS" | "IL" | null;
};

const METHOD_LABEL: Record<string, string> = {
  CASH_USD: "מזומן דולר",
  CASH_ILS: "מזומן שקל",
  BANK_TRANSFER_USD: "העברה בנקאית דולר",
  BANK_TRANSFER_ILS: "העברה בנקאית שקל",
  CREDIT_CARD_USD: "אשראי דולר",
  CREDIT_CARD_ILS: "אשראי שקל",
  CHECK_USD: "צ'ק דולר",
  CHECK_ILS: "צ'ק שקל",
  OTHER_USD: "אחר דולר",
  OTHER_ILS: "אחר שקל",
};

const RECEIVED_USD: CashDailyMethodId[] = ["CASH_USD"];
const RECEIVED_ILS: CashDailyMethodId[] = ["CASH_ILS"];
const CREDIT: CashDailyMethodId[] = ["CREDIT_CARD_ILS"];
const TRANSFER: CashDailyMethodId[] = ["BANK_TRANSFER_USD", "BANK_TRANSFER_ILS"];
const CHECKS: CashDailyMethodId[] = ["CHECK_ILS"];
const IL_BANK_ILS: CashDailyMethodId[] = ["BANK_TRANSFER_ILS", "CREDIT_CARD_ILS", "CHECK_ILS"];

export const IL_BANK_ILS_FILTER = {
  transfer: "transfer",
  credit: "credit",
  checks: "checks",
  all: "all",
} as const;

export function ilBankIlsFilterKey(column: string): "transfer" | "credit" | "checks" | null {
  if (column === "BANK_TRANSFER_ILS") return "transfer";
  if (column === "CREDIT_CARD_ILS") return "credit";
  if (column === "CHECK_ILS") return "checks";
  return null;
}

export function formatDrillMoney(n: number, currency: "USD" | "ILS"): string {
  const formatted = new Intl.NumberFormat("he-IL", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(roundMoney(n));
  return currency === "USD" ? `$${formatted}` : `₪${formatted}`;
}

export function drillWeekLabel(weeks: string[]): string {
  if (weeks.length === 0) return "";
  if (weeks.length === 1) return weeks[0]!;
  return `${weeks[0]} עד ${weeks[weeks.length - 1]}`;
}

export function moneyGap(card: number, rows: number): number | null {
  const gap = roundMoney(card - rows);
  return gap === 0 ? null : gap;
}

function channelAmount(intake: Record<string, number | undefined>, key: string): number {
  const value = intake[key];
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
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

function currencyOfColumn(column: string): "USD" | "ILS" {
  return column.endsWith("_USD") ? "USD" : "ILS";
}

function receiverOf(column: string): "PS" | "IL" {
  return column.startsWith("CASH_") ? "PS" : "IL";
}

export function paymentDrillParts(rows: DrillPaymentSource[]): DrillPaymentPart[] {
  const eligible = rows.filter((row) =>
    shouldContributePaymentToFlowIntake(row, captureKeysWithMethodAllocations(rows)),
  );
  const parts: DrillPaymentPart[] = [];
  for (const row of eligible) {
    const contributions = getFlowPaymentContributions(row);
    contributions.forEach((part, index) => {
      if (!part.amount) return;
      parts.push({
        id: `${row.id ?? row.paymentCode ?? "pay"}:${part.column}:${index}`,
        paymentId: row.id ?? "",
        week: row.week,
        date: row.dateLabel,
        paymentCode: (row.paymentCode ?? "").trim() || "—",
        customerName: row.customerName || "—",
        orderNumber: row.orderNumber || "—",
        orderId: row.orderId,
        column: part.column,
        methodLabel: METHOD_LABEL[part.column] ?? part.column,
        amount: roundMoney(part.amount),
        currency: currencyOfColumn(part.column),
        receiver: receiverOf(part.column),
      });
    });
  }
  return parts;
}

export function sumParts(parts: DrillPaymentPart[], currency?: "USD" | "ILS"): number {
  return roundMoney(
    parts.reduce((sum, part) => (currency && part.currency !== currency ? sum : sum + part.amount), 0),
  );
}

function columnsFor(kind: DrillKind, multiWeek: boolean): DrillColumn[] {
  const week: DrillColumn[] = multiWeek ? [{ key: "week", label: "שבוע" }] : [];
  if (kind === "orders") {
    return [
      ...week,
      { key: "date", label: "תאריך" },
      { key: "order", label: "הזמנה" },
      { key: "code", label: "קוד" },
      { key: "customer", label: "לקוח" },
      { key: "status", label: "סטטוס" },
      { key: "amount", label: "סכום", numeric: true },
    ];
  }
  if (kind === "psUsdTransfer") {
    return [
      { key: "when", label: "תאריך" },
      { key: "week", label: "שבוע" },
      { key: "user", label: "מקור" },
      { key: "label", label: "סוג פעולה" },
      { key: "id", label: "מזהה" },
      { key: "detail", label: "יעד" },
      { key: "amount", label: "סכום", numeric: true },
    ];
  }
  if (kind === "fxDifference") {
    return [
      { key: "date", label: "תאריך" },
      { key: "week", label: "שבוע" },
      { key: "financialWeek", label: "שבוע פיננסי" },
      { key: "code", label: "קוד לקוח" },
      { key: "order", label: "הזמנה" },
      { key: "payment", label: "תשלום" },
      { key: "orderRate", label: "שער הזמנה", numeric: true },
      { key: "paymentRate", label: "שער תשלום", numeric: true },
      { key: "paid", label: "שולם בשקלים", numeric: true },
      { key: "amount", label: "הפרש ₪", numeric: true },
      { key: "usd", label: "שווי $", numeric: true },
    ];
  }
  if (kind === "receivedUsd" || kind === "receivedIls" || kind === "credit" || kind === "transfer" || kind === "checks" || kind === "ilBankIls" || kind === "methods") {
    return [
      { key: "date", label: "תאריך" },
      { key: "week", label: "שבוע" },
      { key: "customer", label: "לקוח" },
      { key: "payment", label: "תשלום" },
      { key: "method", label: "סוג פעולה" },
      { key: "amount", label: "סכום", numeric: true },
      { key: "receiver", label: "יעד" },
    ];
  }
  return [
    ...week,
    { key: "when", label: "תאריך" },
    { key: "label", label: "תנועה" },
    { key: "detail", label: "פירוט" },
    { key: "user", label: "משתמש" },
    { key: "amount", label: "השפעה", numeric: true },
  ];
}

function gapText(gap: number | null, currency: "USD" | "ILS"): string | null {
  if (gap == null) return null;
  return `פער מול הכרטיס: ${formatDrillMoney(gap, currency)}`;
}

function orderRows(orders: DrillOrder[]): DrillRow[] {
  return orders.map((order) => ({
    id: order.id,
    orderId: order.id,
    cells: {
      week: order.week,
      date: order.date,
      order: order.orderNumber || "—",
      code: order.customerCode || "—",
      customer: order.customerName || "—",
      status: order.status || "—",
      amount: formatDrillMoney(order.amount, "USD"),
    },
  }));
}

function paymentRows(parts: DrillPaymentPart[]): DrillRow[] {
  return parts.map((part) => ({
    id: part.id,
    paymentId: part.paymentId || undefined,
    orderId: part.orderId ?? undefined,
    filterKey: ilBankIlsFilterKey(part.column) ?? undefined,
    amountValue: part.amount,
    cells: {
      week: part.week,
      date: part.date,
      payment: part.paymentCode,
      customer: part.customerName,
      order: part.orderNumber,
      method: part.methodLabel,
      receiver: part.receiver,
      amount: formatDrillMoney(part.amount, part.currency),
    },
  }));
}

function moveRows(moves: DrillMove[]): DrillRow[] {
  return moves.map((move) => ({
    id: move.id,
    cells: {
      week: move.week,
      when: move.when || "—",
      label: move.label,
      detail: move.detail || "—",
      user: move.user || "—",
      amount: `${move.effect > 0 ? "+" : ""}${formatDrillMoney(move.effect, move.currency)}`,
    },
  }));
}

export function orderDrillTotal(orders: DrillOrder[]): number {
  return roundMoney(orders.reduce((sum, order) => sum + order.amount, 0));
}

function kindColumns(kind: DrillKind): CashDailyMethodId[] {
  if (kind === "receivedUsd") return RECEIVED_USD;
  if (kind === "receivedIls") return RECEIVED_ILS;
  if (kind === "credit") return CREDIT;
  if (kind === "transfer") return TRANSFER;
  if (kind === "ilBankIls") return IL_BANK_ILS;
  if (kind === "methods") return [...CREDIT, ...TRANSFER, ...CHECKS];
  return CHECKS;
}

export function partsForKind(parts: DrillPaymentPart[], request: DrillRequest): DrillPaymentPart[] {
  const columns = new Set(kindColumns(request.kind));
  return parts.filter((part) => columns.has(part.column) && (!request.currency || part.currency === request.currency));
}

function bookOf(method: string, currency: "USD" | "ILS"): BookId {
  const cash = method.trim().toUpperCase() === "CASH";
  if (currency === "USD") return cash ? "IL_CASH_USD" : "IL_USD";
  return cash ? "IL_CASH_ILS" : "IL_ILS";
}

function expenseBook(expense: SimpleExpense): BookId {
  const notes = (expense.notes ?? "").trim();
  const cash = expense.paymentMethod.trim().toUpperCase() === "CASH";
  if (COMMISSION_NOTE.test(notes) && cash && expense.currency === "USD") return "PS_USD";
  if (notes === "SCF|PS_CASH_OUT") return expense.currency === "USD" ? "PS_USD" : "PS_ILS";
  return bookOf(expense.paymentMethod, expense.currency === "USD" ? "USD" : "ILS");
}

function fxUsd(row: SimpleFx): number {
  return row.usdReceived > 0 ? row.usdReceived : (usdFromIls(row.ilsAmount, row.rate) ?? 0);
}

export type StampedExpense = SimpleExpense & { week: string; when?: string; user?: string };
export type StampedFx = SimpleFx & { week: string; when?: string; user?: string };
export type StampedTurkey = SimpleTurkey & { week: string; when?: string; user?: string; notes?: string | null };

function pushMove(lines: DrillMove[], move: DrillMove) {
  if (!move.effect) return;
  lines.push({ ...move, effect: roundMoney(move.effect) });
}

export function explainBook(facts: WeekFacts, bookId: BookId, week: string): DrillMove[] {
  const lines: DrillMove[] = [];
  const intake = facts.intake;
  const channels: Array<[BookId, string]> = [
    ["IL_CASH_USD", "CASH_USD"],
    ["IL_CASH_ILS", "CASH_ILS"],
    ["IL_USD", "BANK_TRANSFER_USD"],
    ["IL_USD", "OTHER_USD"],
    ["IL_ILS", "BANK_TRANSFER_ILS"],
    ["IL_ILS", "CREDIT_CARD_ILS"],
    ["IL_ILS", "CHECK_ILS"],
    ["IL_ILS", "OTHER_ILS"],
  ];
  for (const [book, key] of channels) {
    if (book !== bookId) continue;
    pushMove(lines, {
      id: `${week}:in:${key}`,
      week,
      label: METHOD_LABEL[key] ?? key,
      detail: bookId.startsWith("IL_CASH") ? "תקבול לקופת IL" : "תקבול למאגר IL. צ'ק אינו מזומן PS",
      effect: channelAmount(intake, key),
      currency: bookId.endsWith("USD") ? "USD" : "ILS",
      when: "",
      user: "",
    });
  }

  for (const expense of uniqueById(facts.expenses)) {
    const notes = (expense.notes ?? "").trim();
    const sent = IL_TO_PS_NOTE.exec(notes);
    const currency = expense.currency === "USD" ? "USD" : "ILS";
    if (sent) {
      const cur = sent[1] === "USD" ? "USD" : "ILS";
      const ilCash: BookId = cur === "USD" ? "IL_CASH_USD" : "IL_CASH_ILS";
      const ps: BookId = cur === "USD" ? "PS_USD" : "PS_ILS";
      const target = bookId === ilCash ? -expense.amount : bookId === ps ? expense.amount : 0;
      pushMove(lines, {
        id: `${week}:s:${expense.id}`,
        week,
        label: "העברה מקופת IL ל-PS",
        detail: expense.notes ?? "",
        effect: target,
        currency: cur,
        when: "",
        user: "",
      });
      continue;
    }
    const transfer = TRANSFER_NOTE.exec(notes);
    if (transfer) {
      const cur = transfer[1] === "USD" ? "USD" : "ILS";
      const ps: BookId = cur === "USD" ? "PS_USD" : "PS_ILS";
      const il: BookId = cur === "USD" ? "IL_USD" : "IL_ILS";
      const target = bookId === ps ? -expense.amount : bookId === il ? expense.amount : 0;
      pushMove(lines, {
        id: `${week}:x:${expense.id}`,
        week,
        label: "העברה מ-PS ל-IL",
        detail: expense.notes ?? "",
        effect: target,
        currency: cur,
        when: "",
        user: "",
      });
      continue;
    }
    if (notes === "SCF|COMMISSION|TURKEY") continue;
    if (expenseBook(expense) !== bookId) continue;
    const commission = COMMISSION_NOTE.test((expense.notes ?? "").trim());
    pushMove(lines, {
      id: `${week}:e:${expense.id}`,
      week,
      label: commission ? (bookId === "IL_ILS" ? "עמלת בנק" : "עמלה") : "תנועה ידנית",
      detail: expense.notes ?? expense.paymentMethod,
      effect: -expense.amount,
      currency,
      when: "",
      user: "",
    });
  }

  for (const fx of uniqueById(facts.fx)) {
    const track = fx.track === "IL" ? "IL" : "PS";
    const ilsBook: BookId = track === "PS" ? "PS_ILS" : "IL_ILS";
    const usdBook: BookId = track === "PS" ? "PS_USD" : "IL_USD";
    const usd = bookId === "IL_USD" ? ilFxUsdInCash(fx) : fxUsd(fx);
    if (bookId === ilsBook) {
      pushMove(lines, {
        id: `${week}:fx-ils:${fx.id}`,
        week,
        label: "רכישת מט״ח",
        detail: `שער ${fx.rate}`,
        effect: -fx.ilsAmount,
        currency: "ILS",
        when: "",
        user: "",
      });
    }
    if (bookId === usdBook && usd !== 0) {
      pushMove(lines, {
        id: `${week}:fx-usd:${fx.id}`,
        week,
        label: bookId === "IL_USD" ? "רכישת מט״ח" : "מט״ח שהועבר לקופה",
        detail: `שער ${fx.rate}`,
        effect: usd,
        currency: "USD",
        when: "",
        user: "",
      });
    }
    if (fx.commissionIls && bookId === ilsBook) {
      pushMove(lines, {
        id: `${week}:fx-com-ils:${fx.id}`,
        week,
        label: "עמלת המרה",
        detail: track,
        effect: -fx.commissionIls,
        currency: "ILS",
        when: "",
        user: "",
      });
    }
    if (fx.commissionUsd && bookId === usdBook) {
      pushMove(lines, {
        id: `${week}:fx-com-usd:${fx.id}`,
        week,
        label: "עמלת המרה",
        detail: track,
        effect: -fx.commissionUsd,
        currency: "USD",
        when: "",
        user: "",
      });
    }
    if (track === "PS" && fx.remainderBankIls > 0) {
      const effect = bookId === "PS_ILS" ? -fx.remainderBankIls : bookId === "IL_ILS" ? fx.remainderBankIls : 0;
      pushMove(lines, {
        id: `${week}:fx-bank:${fx.id}`,
        week,
        label: "יתרה לבנק",
        detail: "אינה חלק מסכום ההמרה",
        effect,
        currency: "ILS",
        when: "",
        user: "",
      });
    }
  }

  for (const move of uniqueById(facts.turkey)) {
    const type = move.type.trim().toUpperCase();
    const direction = type === "TRANSFER_TO_TURKEY" ? -1 : type === "TRANSFER_REVERSAL" ? 1 : 0;
    if (direction === 0) continue;
    const source = turkeyBookSource(move.reference);
    if (!source) continue;
    const book: BookId =
      source === "PS"
        ? move.currency === "ILS"
          ? "PS_ILS"
          : "PS_USD"
        : move.currency === "ILS"
          ? "IL_ILS"
          : "IL_USD";
    if (book !== bookId) continue;
    const effect = book === "IL_USD" ? ilTurkeyCashDelta(move, facts.fx) : Math.abs(move.amount) * direction;
    pushMove(lines, {
      id: `${week}:tr:${move.id}`,
      week,
      label: direction < 0 ? "העברה לטורקיה" : "ביטול העברה לטורקיה",
      detail: move.reference ?? source,
      effect,
      currency: move.currency,
      when: "",
      user: "",
    });
  }
  return lines;
}

export function bookClosingGap(facts: WeekFacts, opening: number, bookId: BookId): number | null {
  const books = { PS_USD: 0, PS_ILS: 0, IL_CASH_USD: 0, IL_CASH_ILS: 0, IL_USD: 0, IL_ILS: 0 };
  books[bookId] = opening;
  const projected = projectWeek(facts, books, 0).books[bookId].closing;
  const explained = roundMoney(opening + explainBook(facts, bookId, facts.week).reduce((sum, row) => sum + row.effect, 0));
  return moneyGap(projected, explained);
}

export function explainFx(rows: StampedFx[], track: "PS" | "IL"): DrillMove[] {
  return uniqueById(rows)
    .filter((row) => (track === "IL" ? row.track === "IL" : row.track !== "IL"))
    .map((row) => ({
      id: row.id,
      week: row.week,
      label: "רכישת מט״ח",
      detail: `${formatDrillMoney(row.ilsAmount, "ILS")} ÷ ${row.rate} = ${formatDrillMoney(fxUsd(row), "USD")}`,
      effect: roundMoney(fxUsd(row)),
      currency: "USD" as const,
      when: row.when ?? "",
      user: row.user ?? "",
    }));
}

export function explainTurkey(rows: StampedTurkey[], track: "PS" | "IL", currency: "USD" | "ILS"): DrillMove[] {
  const lines: DrillMove[] = [];
  for (const move of uniqueById(rows)) {
    const type = move.type.trim().toUpperCase();
    const outbound = type === "TRANSFER_TO_TURKEY" ? 1 : type === "TRANSFER_REVERSAL" ? -1 : 0;
    if (outbound === 0) continue;
    const source = turkeyBookSource(move.reference);
    if (source !== track || move.currency !== currency) continue;
    lines.push({
      id: move.id,
      week: move.week,
      label: outbound > 0 ? "העברה לטורקיה" : "ביטול העברה",
      detail: move.notes || move.reference || "",
      effect: roundMoney(Math.abs(move.amount) * outbound),
      currency,
      when: move.when ?? "",
      user: move.user ?? "",
    });
  }
  return lines;
}

export function countUnsourcedTurkey(rows: StampedTurkey[]): number {
  let count = 0;
  for (const move of uniqueById(rows)) {
    const type = move.type.trim().toUpperCase();
    if (type !== "TRANSFER_TO_TURKEY" && type !== "TRANSFER_REVERSAL") continue;
    if (!turkeyBookSource(move.reference)) count += 1;
  }
  return count;
}

export function movesForIlPart(facts: WeekFacts, part: IlBalancePart): DrillMove[] {
  const book: BookId = part.startsWith("ils") ? "IL_ILS" : "IL_USD";
  return explainBook(facts, book, facts.week).filter((move) => ilPartOf(move, book) === part);
}

function ilPartOf(move: DrillMove, book: BookId): IlBalancePart | null {
  if (move.id.includes(":fx-ils:")) return "ilsFx";
  if (move.id.includes(":fx-usd:")) return "usdBuy";
  if (move.id.includes(":tr:") && book === "IL_USD") return "usdTurkey";
  if (move.effect > 0) return book === "IL_ILS" ? "ilsIn" : "usdIn";
  if (move.effect < 0) return book === "IL_ILS" ? "ilsOut" : "usdOut";
  return null;
}

export function explainPsUsdTransfers(expenses: StampedExpense[], turkey: StampedTurkey[]): DrillMove[] {
  const lines: DrillMove[] = [];
  for (const expense of uniqueById(expenses)) {
    const internal = TRANSFER_NOTE.exec((expense.notes ?? "").trim());
    if (!internal || internal[1] !== "USD") continue;
    lines.push({
      id: expense.id,
      week: expense.week,
      label: "העברה פנימית",
      detail: "IL",
      effect: roundMoney(expense.amount),
      currency: "USD",
      when: expense.when ?? "",
      user: "PS",
    });
  }
  for (const move of uniqueById(turkey)) {
    const type = move.type.trim().toUpperCase();
    const outbound = type === "TRANSFER_TO_TURKEY" ? 1 : type === "TRANSFER_REVERSAL" ? -1 : 0;
    if (outbound === 0 || move.currency !== "USD" || turkeyBookSource(move.reference) !== "PS") continue;
    lines.push({
      id: move.id,
      week: move.week,
      label: outbound > 0 ? "העברה לטורקיה" : "ביטול העברה לטורקיה",
      detail: "טורקיה",
      effect: roundMoney(Math.abs(move.amount) * outbound),
      currency: "USD",
      when: move.when ?? "",
      user: "PS",
    });
  }
  return lines;
}

export function explainCashOut(rows: StampedExpense[], currency: "USD" | "ILS"): DrillMove[] {
  const lines: DrillMove[] = [];
  for (const expense of uniqueById(rows)) {
    if (TRANSFER_NOTE.test((expense.notes ?? "").trim())) continue;
    if (COMMISSION_NOTE.test((expense.notes ?? "").trim())) continue;
    if (expense.paymentMethod.trim().toUpperCase() !== "CASH") continue;
    if (expense.currency !== currency) continue;
    lines.push({
      id: expense.id,
      week: expense.week,
      label: "יציאה מקופת PS",
      detail: expense.notes ?? "",
      effect: roundMoney(expense.amount),
      currency,
      when: expense.when ?? "",
      user: expense.user ?? "",
    });
  }
  return lines;
}

export function explainCommission(
  expenses: StampedExpense[],
  fx: StampedFx[],
  track: "PS" | "IL",
  currency: "USD" | "ILS",
): DrillMove[] {
  const lines: DrillMove[] = [];
  for (const expense of uniqueById(expenses)) {
    if (!COMMISSION_NOTE.test((expense.notes ?? "").trim())) continue;
    const ps = expense.paymentMethod.trim().toUpperCase() === "CASH";
    if ((track === "PS") !== ps || expense.currency !== currency) continue;
    lines.push({
      id: expense.id,
      week: expense.week,
      label: "עמלה",
      detail: expense.notes ?? "",
      effect: roundMoney(expense.amount),
      currency,
      when: expense.when ?? "",
      user: expense.user ?? "",
    });
  }
  for (const row of uniqueById(fx)) {
    const ps = row.track !== "IL";
    if ((track === "PS") !== ps) continue;
    const amount = currency === "USD" ? row.commissionUsd : row.commissionIls;
    if (!amount) continue;
    lines.push({
      id: `${row.id}:${currency}`,
      week: row.week,
      label: "עמלת המרה",
      detail: `שער ${row.rate}`,
      effect: roundMoney(amount),
      currency,
      when: row.when ?? "",
      user: row.user ?? "",
    });
  }
  return lines;
}

export function explainBank(rows: StampedFx[], expenses: StampedExpense[] = []): DrillMove[] {
  const fromFx = uniqueById(rows)
    .filter((row) => row.track !== "IL" && row.remainderBankIls > 0)
    .map((row) => ({
      id: row.id,
      week: row.week,
      label: "העברה לבנק",
      detail: "יתרה אחרי רכישת מט״ח PS",
      effect: roundMoney(row.remainderBankIls),
      currency: "ILS" as const,
      when: row.when ?? "",
      user: row.user ?? "",
    }));
  const fromTransfer = uniqueById(expenses)
    .filter((row) => (row.notes ?? "").trim() === "SCF|TRANSFER|PS_TO_IL|ILS")
    .map((row) => ({
      id: row.id,
      week: row.week,
      label: "העברה לבנק",
      detail: "העברה פנימית מ-PS ל-IL",
      effect: roundMoney(row.amount),
      currency: "ILS" as const,
      when: row.when ?? "",
      user: row.user ?? "",
    }));
  return [...fromFx, ...fromTransfer];
}

function factsCurrency(bookId: BookId): "USD" | "ILS" {
  return bookId.endsWith("USD") ? "USD" : "ILS";
}

export function buildCashflowDrill(input: {
  request: DrillRequest;
  orders: DrillOrder[];
  parts: DrillPaymentPart[];
  facts: WeekFacts[];
  expenses: StampedExpense[];
  fx: StampedFx[];
  turkey: StampedTurkey[];
}): DrillResult {
  const request = input.request;
  const weeks = request.weeks;
  const multi = weeks.length > 1;
  const weekLabel = drillWeekLabel(weeks);
  const columns = columnsFor(request.kind, multi);
  const edit: "PS" | "IL" | null =
    request.kind === "fx" || request.kind === "turkey" || request.kind === "commission" || request.kind === "cashOut" || request.kind === "bank"
      ? request.track === "IL"
        ? "IL"
        : "PS"
      : null;

  if (request.kind === "fxDifference") {
    const card = request.expectedIls ?? 0;
    return {
      title: "הפרשי שער מט״ח",
      weekLabel,
      headline: formatDrillMoney(card, "ILS"),
      columns,
      rows: [],
      totalRows: 0,
      footerTotal: formatDrillMoney(0, "ILS"),
      cardTotal: formatDrillMoney(card, "ILS"),
      gapLabel: null,
      summary: [{ label: "טווח", value: weekLabel }],
      edit: null,
    };
  }

  if (request.kind === "orders") {
    const total = orderDrillTotal(input.orders);
    const card = request.expected ?? total;
    const gap = moneyGap(card, total);
    return {
      title: "פירוט הזמנות",
      weekLabel,
      headline: formatDrillMoney(card, "USD"),
      columns,
      rows: orderRows(input.orders),
      totalRows: input.orders.length,
      footerTotal: formatDrillMoney(total, "USD"),
      cardTotal: formatDrillMoney(card, "USD"),
      gapLabel: gapText(gap, "USD"),
      summary: [
        { label: "הזמנות", value: String(input.orders.length) },
        { label: "טווח", value: weekLabel },
      ],
      edit: null,
    };
  }

  if (
    request.kind === "receivedUsd" ||
    request.kind === "receivedIls" ||
    request.kind === "credit" ||
    request.kind === "transfer" ||
    request.kind === "checks" ||
    request.kind === "ilBankIls" ||
    request.kind === "methods"
  ) {
    const selected = partsForKind(input.parts, request.kind === "ilBankIls" ? { ...request, currency: "ILS" } : request);
    const currency = request.kind === "ilBankIls" ? "ILS" : (request.currency ?? (request.kind === "receivedIls" ? "ILS" : "USD"));
    const mixed = !request.currency && (request.kind === "credit" || request.kind === "transfer" || request.kind === "checks" || request.kind === "methods");
    const usd = sumParts(selected, "USD");
    const ils = sumParts(selected, "ILS");
    const cardUsd = request.expected ?? usd;
    const cardIls = request.expectedIls ?? ils;
    const titles: Record<string, string> = {
      receivedUsd: "התקבל בדולר",
      receivedIls: "התקבל בשקלים",
      credit: "אשראי",
      transfer: "העברה בנקאית",
      checks: "צ'קים",
      ilBankIls: "התקבל בבנק IL — שקלים",
      methods: "אשראי / העברה / צ'קים",
    };
    const headline = mixed
      ? `${formatDrillMoney(cardIls, "ILS")} · ${formatDrillMoney(cardUsd, "USD")}`
      : formatDrillMoney(currency === "ILS" ? cardIls : cardUsd, currency);
    const footer = mixed
      ? `${formatDrillMoney(ils, "ILS")} · ${formatDrillMoney(usd, "USD")}`
      : formatDrillMoney(currency === "ILS" ? ils : usd, currency);
    const gapUsd = moneyGap(cardUsd, usd);
    const gapIls = moneyGap(cardIls, ils);
    const gapLabel = [gapText(gapIls, "ILS"), gapText(gapUsd, "USD")].filter(Boolean).join(" · ") || null;
    const transferIls = sumParts(selected.filter((part) => part.column === "BANK_TRANSFER_ILS"), "ILS");
    const creditIls = sumParts(selected.filter((part) => part.column === "CREDIT_CARD_ILS"), "ILS");
    const checksIls = sumParts(selected.filter((part) => part.column === "CHECK_ILS"), "ILS");
    return {
      title: titles[request.kind] ?? "פירוט",
      weekLabel,
      headline,
      columns,
      rows: paymentRows(selected),
      totalRows: selected.length,
      footerTotal: footer,
      cardTotal: headline,
      gapLabel: mixed ? gapLabel : gapText(currency === "ILS" ? gapIls : gapUsd, currency),
      summary: [
        { label: "רשומות", value: String(selected.length) },
        { label: "טווח", value: weekLabel },
      ],
      methodFilters:
        request.kind === "ilBankIls"
          ? [
              { id: IL_BANK_ILS_FILTER.transfer, label: "העברות בנקאיות", value: formatDrillMoney(transferIls, "ILS"), amount: transferIls },
              { id: IL_BANK_ILS_FILTER.credit, label: "אשראי", value: formatDrillMoney(creditIls, "ILS"), amount: creditIls },
              { id: IL_BANK_ILS_FILTER.checks, label: "צ'קים", value: formatDrillMoney(checksIls, "ILS"), amount: checksIls },
              { id: IL_BANK_ILS_FILTER.all, label: "סה״כ התקבל בבנק IL", value: formatDrillMoney(ils, "ILS"), amount: ils },
            ]
          : undefined,
      edit: null,
    };
  }

  if (request.kind === "book" && request.bookId && weeks.length !== 1) {
    return {
      title: "יתרה",
      weekLabel,
      headline: "—",
      columns,
      rows: [],
      totalRows: 0,
      footerTotal: "—",
      cardTotal: "—",
      gapLabel: "יתרת סגירה מוצגת לשבוע אחד. אין חיבור של סגירות משבועות שונים.",
      summary: [],
      edit: null,
    };
  }

  if (request.kind === "book" && request.bookId && weeks.length === 1) {
    const bookId = request.bookId;
    const fact = input.facts.find((row) => row.week === weeks[0]) ?? input.facts[0];
    const opening = request.opening ?? 0;
    const currency = factsCurrency(bookId);
    const moves = fact ? explainBook(fact, bookId, fact.week) : [];
    const explained = roundMoney(opening + moves.reduce((sum, row) => sum + row.effect, 0));
    const card = request.expected ?? explained;
    const gap = fact ? bookClosingGap(fact, opening, bookId) : moneyGap(card, explained);
    const cardGap = moneyGap(card, explained);
    const names: Record<BookId, string> = {
      PS_USD: "קופת PS בדולר",
      PS_ILS: "קופת PS בשקל",
      IL_CASH_USD: "קופת IL בדולר",
      IL_CASH_ILS: "קופת IL בשקל",
      IL_USD: "יתרת דולר זמינה",
      IL_ILS: "יתרת שקל זמינה",
    };
    return {
      title: names[bookId],
      weekLabel,
      headline: formatDrillMoney(card, currency),
      columns,
      rows: moveRows(moves),
      totalRows: moves.length,
      footerTotal: formatDrillMoney(explained, currency),
      cardTotal: formatDrillMoney(card, currency),
      gapLabel: gapText(gap ?? cardGap, currency),
      summary: [
        { label: "פתיחה", value: formatDrillMoney(opening, currency) },
        { label: "סגירה מחושבת", value: formatDrillMoney(explained, currency) },
      ],
      edit: null,
    };
  }

  if (request.kind === "ilPart" && request.part) {
    const part = request.part;
    const moves = input.facts.filter((row) => weeks.includes(row.week)).flatMap((row) => movesForIlPart(row, part));
    const outflow = part === "ilsFx" || part === "ilsOut" || part === "usdTurkey" || part === "usdOut";
    const total = roundMoney(moves.reduce((sum, row) => sum + (outflow ? Math.abs(row.effect) : row.effect), 0));
    const currency = part.startsWith("ils") ? "ILS" : "USD";
    const card = currency === "ILS" ? (request.expectedIls ?? total) : (request.expected ?? total);
    const titles: Record<IlBalancePart, string> = {
      ilsIn: "שקלים נכנסים ל־IL",
      ilsFx: "שקלים ששימשו לרכישה",
      ilsOut: "שקלים שיצאו",
      usdBuy: "דולרים שנרכשו",
      usdIn: "דולרים נכנסים ל־IL",
      usdTurkey: "דולרים שהועברו לטורקיה",
      usdOut: "דולרים שיצאו",
    };
    return {
      title: titles[part],
      weekLabel,
      headline: formatDrillMoney(card, currency),
      columns,
      rows: moveRows(moves),
      totalRows: moves.length,
      footerTotal: formatDrillMoney(total, currency),
      cardTotal: formatDrillMoney(card, currency),
      gapLabel: gapText(moneyGap(card, total), currency),
      summary: [
        { label: "רשומות", value: String(moves.length) },
        { label: "טווח", value: weekLabel },
      ],
      edit: null,
    };
  }

  if (request.kind === "psUsdTransfer") {
    const moves = explainPsUsdTransfers(input.expenses, input.turkey);
    const total = roundMoney(moves.reduce((sum, row) => sum + row.effect, 0));
    const card = request.expected ?? total;
    return {
      title: "העברות דולר מ־PS",
      weekLabel,
      headline: formatDrillMoney(card, "USD"),
      columns,
      rows: moves.map((move) => ({
        id: move.id,
        cells: {
          when: move.when || "—",
          week: move.week,
          user: move.user || "PS",
          label: move.label,
          id: move.id,
          detail: move.detail || "—",
          amount: formatDrillMoney(move.effect, "USD"),
        },
      })),
      totalRows: moves.length,
      footerTotal: formatDrillMoney(total, "USD"),
      cardTotal: formatDrillMoney(card, "USD"),
      gapLabel: gapText(moneyGap(card, total), "USD"),
      summary: [
        { label: "רשומות", value: String(moves.length) },
        { label: "טווח", value: weekLabel },
      ],
      edit: null,
    };
  }

  const track = request.track === "IL" ? "IL" : "PS";
  const currency = request.currency === "ILS" ? "ILS" : "USD";
  let moves: DrillMove[] = [];
  let title = "פירוט";
  if (request.kind === "fx") {
    title = track === "IL" ? "רכישת מט״ח IL" : "רכישת מט״ח PS";
    moves = explainFx(input.fx, track);
  } else if (request.kind === "turkey") {
    title = `העברות לטורקיה ${track}`;
    moves = explainTurkey(input.turkey, track, currency);
  } else if (request.kind === "commission") {
    title = `עמלות ${track}`;
    moves = explainCommission(input.expenses, input.fx, track, currency);
  } else if (request.kind === "cashOut") {
    title = currency === "ILS" ? "יציאת שקל מקופת PS" : "יציאת דולר מקופת PS";
    moves = explainCashOut(input.expenses, currency);
  } else if (request.kind === "bank") {
    title = "העברה לבנק";
    moves = explainBank(input.fx, input.expenses);
  }
  const shownCurrency = request.kind === "bank" ? "ILS" : currency;
  const total = roundMoney(moves.reduce((sum, row) => sum + row.effect, 0));
  const card = request.expected ?? total;
  const gap = moneyGap(card, total);
  const unsourced = request.kind === "turkey" ? countUnsourcedTurkey(input.turkey) : 0;
  const summary = [
    { label: "רשומות", value: String(moves.length) },
    { label: "טווח", value: weekLabel },
  ];
  if (unsourced > 0) summary.push({ label: "בלי מקור PS/IL", value: String(unsourced) });
  return {
    title,
    weekLabel,
    headline: formatDrillMoney(card, shownCurrency),
    columns,
    rows: moveRows(moves),
    totalRows: moves.length,
    footerTotal: formatDrillMoney(total, shownCurrency),
    cardTotal: formatDrillMoney(card, shownCurrency),
    gapLabel: gapText(gap, shownCurrency),
    summary,
    edit,
  };
}
