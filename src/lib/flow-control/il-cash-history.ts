/**
 * היסטוריית קופת IL.
 * השורות נגזרות מאותו פירוט ספר של בקרת התזרים. אין כאן נוסחת יתרה חדשה.
 */

import { explainBook } from "@/lib/flow-control/simple-cash-flow-drill";
import {
  emptyBooks,
  projectWeeks,
  roundMoney,
  weekSortKey,
  type BookId,
  type WeekFacts,
} from "@/lib/flow-control/simple-cash-flow";
import type { WorkCountryCode } from "@/lib/work-country";
import { getAhWeekRange } from "@/lib/weeks/ah-week";
import { parseAhWeekNumber } from "@/lib/weeks/ah-week-nav";

export type IlCashCurrency = "USD" | "ILS";

export type IlCashHistoryFilters = {
  year?: number | null;
  fromWeek?: string | null;
  toWeek?: string | null;
  fromDate?: string | null;
  toDate?: string | null;
  movementType?: string | null;
  reference?: string | null;
};

export type IlCashHistoryStamp = {
  when?: string;
  user?: string;
};

export type IlCashHistoryRow = {
  id: string;
  when: string;
  week: string;
  type: string;
  source: string;
  incoming: number;
  outgoing: number;
  balance: number;
  reference: string;
  user: string;
};

export type IlCashHistorySummary = {
  opening: number;
  bankUsd: number;
  fxToCash: number;
  bankIls: number;
  creditIls: number;
  checksIls: number;
  cashIls: number;
  otherIls: number;
  fromPs: number;
  incoming: number;
  fxPurchases: number;
  otherOut: number;
  outgoing: number;
  closing: number;
  openingNote: string | null;
};

export type IlCashHistoryResult = {
  countryCode: WorkCountryCode;
  currency: IlCashCurrency;
  summary: IlCashHistorySummary;
  rows: IlCashHistoryRow[];
  movementTypes: string[];
};

function bookId(currency: IlCashCurrency): BookId {
  return currency === "USD" ? "IL_USD" : "IL_ILS";
}

function weekSelected(week: string, filters: IlCashHistoryFilters): boolean {
  const n = parseAhWeekNumber(week);
  const from = filters.fromWeek ? parseAhWeekNumber(filters.fromWeek) : null;
  const to = filters.toWeek ? parseAhWeekNumber(filters.toWeek) : null;
  if (n == null) return false;
  if (from != null && n < from) return false;
  if (to != null && n > to) return false;
  if (filters.year) {
    const range = getAhWeekRange(week);
    if (!range) return false;
    const startYear = Number(range.from.slice(0, 4));
    const endYear = Number(range.to.slice(0, 4));
    if (startYear !== filters.year && endYear !== filters.year) return false;
  }
  return true;
}

function ymdOf(when: string): string {
  return when.slice(0, 10);
}

function dateSelected(when: string, filters: IlCashHistoryFilters): boolean {
  const ymd = ymdOf(when);
  if (filters.fromDate && ymd && ymd < filters.fromDate) return false;
  if (filters.toDate && ymd && ymd > filters.toDate) return false;
  return true;
}

export function ilCashSourceOf(type: string): string {
  if (type.includes("העברה בנקאית")) return "העברות בנקאיות";
  if (type.includes("צ'ק") || type.includes("צ׳ק")) return "צ'קים";
  if (type.includes("אשראי")) return "אשראי";
  if (type.includes("מזומן")) return "מזומן";
  if (type.includes("אחר")) return "אחר";
  if (type.includes("מ-PS")) return "העברות מ-PS";
  if (type.includes("מט״ח שהועבר") || type.includes("רכישת מט״ח")) return "רכישות מט״ח";
  if (type.includes("טורקיה")) return "העברה לטורקיה";
  if (type.includes("עמלת בנק") || type.includes("עמלה")) return "עמלת בנק";
  return "תנועה";
}

function emptySummary(opening: number, openingNote: string | null): IlCashHistorySummary {
  return {
    opening,
    bankUsd: 0,
    fxToCash: 0,
    bankIls: 0,
    creditIls: 0,
    checksIls: 0,
    cashIls: 0,
    otherIls: 0,
    fromPs: 0,
    incoming: 0,
    fxPurchases: 0,
    otherOut: 0,
    outgoing: 0,
    closing: opening,
    openingNote,
  };
}

export function buildIlCashHistory(input: {
  countryCode: WorkCountryCode;
  currency: IlCashCurrency;
  facts: WeekFacts[];
  filters?: IlCashHistoryFilters;
  stamps?: Record<string, IlCashHistoryStamp>;
}): IlCashHistoryResult {
  const filters = input.filters ?? {};
  const facts = [...input.facts].sort((a, b) => weekSortKey(a.week) - weekSortKey(b.week));
  const projected = projectWeeks(facts, emptyBooks());
  const book = bookId(input.currency);
  const selected = facts.filter((row) => weekSelected(row.week, filters));
  const first = selected[0];
  const last = selected.at(-1);
  const prior = first ? facts.filter((row) => weekSortKey(row.week) < weekSortKey(first.week)) : [];
  let opening = first ? roundMoney(projected[first.week]?.books[book].opening ?? 0) : 0;
  const openingNote =
    opening !== 0 && prior.length === 0
      ? "יתרת הפתיחה מגיעה משבועות קודמים. אין פירוט היסטורי מלא לאותם שבועות, והיתרה מוצגת כפי שנשמרה."
      : opening !== 0
        ? "יתרת הפתיחה היא יתרת הסגירה של השבועות שקדמו לתקופה שנבחרה."
        : null;

  const dateBounded = Boolean(filters.fromDate || filters.toDate);
  if (dateBounded && filters.fromDate) {
    opening = 0;
    for (const fact of facts) {
      const range = getAhWeekRange(fact.week);
      for (const move of explainBook(fact, book, fact.week)) {
        const stamp = input.stamps?.[move.id];
        const when = stamp?.when || move.when || range?.from || "";
        if (ymdOf(when) && ymdOf(when) < filters.fromDate) opening = roundMoney(opening + move.effect);
      }
    }
  }

  const summary = emptySummary(opening, openingNote);
  const rows: IlCashHistoryRow[] = [];
  const movementTypes = new Set<string>();
  let balance = opening;

  for (const fact of selected) {
    const range = getAhWeekRange(fact.week);
    for (const move of explainBook(fact, book, fact.week)) {
      const stamp = input.stamps?.[move.id];
      const when = stamp?.when || move.when || range?.from || "";
      if (!dateSelected(when, filters)) continue;
      balance = roundMoney(balance + move.effect);
      const type = move.label;
      const source = ilCashSourceOf(type);
      movementTypes.add(type);
      const incoming = move.effect > 0 ? roundMoney(move.effect) : 0;
      const outgoing = move.effect < 0 ? roundMoney(-move.effect) : 0;
      if (filters.movementType && filters.movementType !== "ALL" && type !== filters.movementType && source !== filters.movementType) {
        continue;
      }
      const haystack = `${move.id} ${move.detail} ${fact.week} ${type}`;
      if (filters.reference && !haystack.includes(filters.reference.trim())) continue;
      rows.push({
        id: move.id,
        when,
        week: fact.week,
        type,
        source,
        incoming,
        outgoing,
        balance,
        reference: move.detail || move.id,
        user: stamp?.user || move.user || "",
      });
      if (incoming > 0) summary.incoming = roundMoney(summary.incoming + incoming);
      if (outgoing > 0) summary.outgoing = roundMoney(summary.outgoing + outgoing);
      if (type.includes("העברה בנקאית") && input.currency === "USD") summary.bankUsd = roundMoney(summary.bankUsd + incoming);
      if (type.includes("מט״ח שהועבר") || (input.currency === "USD" && type.includes("רכישת מט״ח"))) {
        summary.fxToCash = roundMoney(summary.fxToCash + incoming);
      }
      if (type.includes("העברה בנקאית") && input.currency === "ILS") summary.bankIls = roundMoney(summary.bankIls + incoming);
      if (source === "אשראי") summary.creditIls = roundMoney(summary.creditIls + incoming);
      if (source === "צ'קים") summary.checksIls = roundMoney(summary.checksIls + incoming);
      if (source === "מזומן") summary.cashIls = roundMoney(summary.cashIls + incoming);
      if (source === "אחר") summary.otherIls = roundMoney(summary.otherIls + incoming);
      if (source === "העברות מ-PS") summary.fromPs = roundMoney(summary.fromPs + incoming);
      if (type.includes("רכישת מט״ח")) summary.fxPurchases = roundMoney(summary.fxPurchases + outgoing);
      if (outgoing > 0 && !type.includes("רכישת מט״ח")) summary.otherOut = roundMoney(summary.otherOut + outgoing);
    }
  }

  const filtered = Boolean(filters.movementType || filters.reference || filters.fromDate || filters.toDate);
  summary.closing = filtered
    ? balance
    : last
      ? roundMoney(projected[last.week]?.books[book].closing ?? balance)
      : opening;
  if (!filtered && last) {
    const explained = roundMoney(opening + selected.reduce((sum, fact) => {
      return sum + explainBook(fact, book, fact.week).reduce((inner, move) => inner + move.effect, 0);
    }, 0));
    summary.closing = explained;
  }
  return {
    countryCode: input.countryCode,
    currency: input.currency,
    summary,
    rows,
    movementTypes: [...movementTypes],
  };
}

export function ilCashHistorySheet(result: IlCashHistoryResult): string[][] {
  const unit = result.currency === "USD" ? "$" : "₪";
  const money = (n: number) => `${unit}${n.toFixed(2)}`;
  const head =
    result.currency === "USD"
      ? [
          ["יתרת פתיחה", money(result.summary.opening)],
          ["התקבל בבנק בדולר", money(result.summary.bankUsd)],
          ["רכישת מט״ח שנכנסה לקופה", money(result.summary.fxToCash)],
          ["סה״כ כניסות", money(result.summary.incoming)],
          ["סה״כ יציאות", money(result.summary.outgoing)],
          ["יתרת דולר סופית", money(result.summary.closing)],
        ]
      : [
          ["העברות בנקאיות", money(result.summary.bankIls)],
          ["צ'קים", money(result.summary.checksIls)],
          ["אשראי", money(result.summary.creditIls)],
          ["מזומן", money(result.summary.cashIls)],
          ["העברות מ-PS ל-IL", money(result.summary.fromPs)],
          ["יתרת פתיחה", money(result.summary.opening)],
          ["סה״כ התקבולים הרלוונטיים", money(result.summary.incoming)],
          ["רכישות מט״ח", money(result.summary.fxPurchases)],
          ["יתר יציאות כספים", money(result.summary.otherOut)],
          ["יתרת שקל סופית", money(result.summary.closing)],
        ];
  return [
    [`קופת IL ${result.currency === "USD" ? "דולר" : "שקל"}`, result.countryCode],
    ...head,
    [],
    ["תאריך ושעה", "שבוע עבודה", "סוג תנועה", "מקור התנועה", "סכום שנכנס", "סכום שיצא", "יתרה מצטברת", "אסמכתא", "משתמש מבצע"],
    ...result.rows.map((row) => [
      row.when,
      row.week,
      row.type,
      row.source,
      row.incoming.toFixed(2),
      row.outgoing.toFixed(2),
      row.balance.toFixed(2),
      row.reference,
      row.user,
    ]),
  ];
}

export function ilCashHistoryPdfHtml(result: IlCashHistoryResult): string {
  const title = result.currency === "USD" ? "פירוט תנועות קופת IL — דולר" : "פירוט תנועות קופת IL — שקל";
  const rows = result.rows
    .map(
      (row) =>
        `<tr><td>${row.when}</td><td>${row.week}</td><td>${row.type}</td><td>${row.source}</td><td>${row.incoming.toFixed(2)}</td><td>${row.outgoing.toFixed(2)}</td><td>${row.balance.toFixed(2)}</td><td>${row.reference}</td><td>${row.user}</td></tr>`,
    )
    .join("");
  return `<!doctype html><html lang="he" dir="rtl"><body><h1>${title}</h1><p>מדינה: ${result.countryCode}</p><p>יתרת פתיחה: ${result.summary.opening.toFixed(2)} · כניסות: ${result.summary.incoming.toFixed(2)} · יציאות: ${result.summary.outgoing.toFixed(2)} · יתרה: ${result.summary.closing.toFixed(2)}</p>${result.summary.openingNote ? `<p>${result.summary.openingNote}</p>` : ""}<table border="1" cellspacing="0" cellpadding="4"><thead><tr><th>תאריך ושעה</th><th>שבוע</th><th>סוג</th><th>מקור</th><th>נכנס</th><th>יצא</th><th>יתרה</th><th>אסמכתא</th><th>משתמש</th></tr></thead><tbody>${rows}</tbody></table></body></html>`;
}
