"use client";

import { useEffect, useState } from "react";
import type { SimpleCashFlowSnapshot } from "@/app/admin/cash-flow/simple-cash-flow-action";
import { computeCashFlowRange, type CashFlowMovements, type CashFlowResult } from "@/lib/flow-control/cash-flow-formulas";
import { turkeySettlementTone, weekSortKey, type BookId, type TurkeySettlement } from "@/lib/flow-control/simple-cash-flow";
import { balanceToneFromTurkeyDue } from "@/lib/balance-color";

type Tone = "meta" | "auto" | "ps" | "il" | "bal";

type TableRow = {
  week: string;
  weekStartYmd: string;
  empty: boolean;
  ordersUsd: number;
  calc: CashFlowResult;
  turkeySettlement: TurkeySettlement;
  total?: boolean;
};

type Column = {
  key: string;
  label: string;
  title: string;
  tone: Tone;
  sticky?: "week" | "date";
  value: (row: TableRow) => string;
  amount?: (row: TableRow) => number;
  edit?: "PS" | "IL";
  fx?: "PS" | "IL";
};

function turkeyCell(settlement: TurkeySettlement): string {
  const tone = turkeySettlementTone(settlement.balanceUsd);
  if (tone === "credit") return `זכות ${money(-settlement.balanceUsd, "USD")}`;
  if (tone === "done") return money(0, "USD");
  return money(settlement.balanceUsd, "USD");
}

function money(n: number, currency: "USD" | "ILS"): string {
  const formatted = new Intl.NumberFormat("he-IL", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n);
  return currency === "USD" ? `$${formatted}` : `₪${formatted}`;
}

function dateLabel(ymd: string): string {
  const match = ymd.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? `${match[3]}/${match[2]}` : ymd;
}

function move(
  key: string,
  label: string,
  title: string,
  tone: Tone,
  currency: "USD" | "ILS",
  pick: (m: CashFlowMovements) => number,
  edit?: "PS" | "IL",
): Column {
  return { key, label, title, tone, edit, value: (item) => (item.empty && !item.total ? "—" : money(pick(item.calc.movements), currency)) };
}

function balance(key: string, label: string, title: string, tone: Tone, book: BookId | null, pick: (calc: CashFlowResult) => number): Column {
  const currency = book && book.endsWith("ILS") ? "ILS" : "USD";
  return { key, label, title, tone, amount: (item) => pick(item.calc), value: (item) => money(pick(item.calc), currency) };
}

function closing(key: string, label: string, title: string, book: BookId): Column {
  return balance(key, label, title, "bal", book, (calc) => calc.closing[book]);
}

function columns(): Column[] {
  return [
    { key: "week", label: "קוד שבוע", title: "קוד שבוע", tone: "meta", sticky: "week", value: (item) => item.week },
    { key: "date", label: "תאריך", title: "תחילת השבוע", tone: "meta", sticky: "date", value: (item) => (item.total ? "" : dateLabel(item.weekStartYmd)) },
    { key: "orders", label: "סה״כ הזמנות", title: "סך דוח הזמנות בדולר", tone: "auto", value: (item) => (item.empty && !item.total ? "—" : money(item.ordersUsd, "USD")) },
    move("usd", "התקבל $", "התקבל בדולר", "auto", "USD", (m) => m.receivedUsd),
    move("ils", "התקבל ₪", "התקבל במזומן בשקלים", "auto", "ILS", (m) => m.receivedIls),
    move("trUsd", "העברה $", "התקבל בהעברה בדולר", "auto", "USD", (m) => m.transferUsd),
    move("trIls", "העברה ₪", "התקבל בהעברה בשקלים", "auto", "ILS", (m) => m.transferIls),
    move("crIls", "אשראי ₪", "התקבל באשראי בשקלים", "auto", "ILS", (m) => m.creditIls),
    move("ckIls", "צ׳קים ₪", "התקבל בצ׳קים בשקלים", "auto", "ILS", (m) => m.checksIls),
    move("psUsd", "דולר נשלח", "דולר שנשלח מקופת IL לקופת PS", "ps", "USD", (m) => m.sentUsd, "PS"),
    move("psIls", "שקל נשלח", "שקל שנשלח מקופת IL לקופת PS", "ps", "ILS", (m) => m.sentIls, "PS"),
    { key: "psFx", label: "רכישת מט״ח", title: "רכישת מט״ח PS", tone: "ps", fx: "PS", value: (item) => (item.total ? money(item.calc.movements.psPurchasedUsd, "USD") : "רכישת מט״ח PS") },
    move("psComUsd", "עמלה PS $", "עמלת PS בדולר", "ps", "USD", (m) => m.psCommissionUsd, "PS"),
    balance("psAvail", "זמין להעברה PS", "יתרה זמינה להעברה PS לפני ההעברות לטורקיה", "ps", null, (calc) => calc.availableUsd.PS),
    move("psTr", "לטורקיה PS", "העברה לטורקיה מ-PS בדולר", "ps", "USD", (m) => m.psTurkeyUsd, "PS"),
    move("psBank", "לבנק PS", "העברה לבנק מיתרת שקלי PS", "ps", "ILS", (m) => m.toBankIls, "PS"),
    { key: "ilFx", label: "רכישת מט״ח", title: "רכישת מט״ח IL", tone: "il", fx: "IL", value: (item) => (item.total ? money(item.calc.movements.ilPurchasedUsd, "USD") : "רכישת מט״ח IL") },
    balance("ilAvail", "זמין להעברה IL", "יתרה זמינה להעברה IL לפני ההעברות לטורקיה", "il", null, (calc) => calc.availableUsd.IL),
    move("ilTrUsd", "לטורקיה IL $", "העברה לטורקיה מ-IL בדולר", "il", "USD", (m) => m.ilTurkeyUsd, "IL"),
    move("ilComIls", "עמלה IL ₪", "עמלת IL בשקלים", "il", "ILS", (m) => m.ilCommissionIls, "IL"),
    closing("bPsUsd", "קופת PS בדולר", "יתרת סגירה — קופת PS בדולר", "PS_USD"),
    closing("bPsIls", "קופת PS בשקל", "יתרת סגירה — קופת PS בשקל", "PS_ILS"),
    closing("bIlCashUsd", "קופת IL בדולר", "יתרת סגירה — קופת IL בדולר", "IL_CASH_USD"),
    closing("bIlCashIls", "קופת IL בשקל", "יתרת סגירה — קופת IL בשקל", "IL_CASH_ILS"),
    closing("bIlUsd", "יתרת דולר זמינה", "יתרת סגירה — יתרת דולר זמינה בבנק", "IL_USD"),
    closing("bIlIls", "יתרת שקל זמינה", "יתרת סגירה — יתרת שקל זמינה בבנק", "IL_ILS"),
    {
      key: "turkeyDue",
      label: "יתרה לטורקיה",
      title: "הזמנות פחות העברות לטורקיה, במצטבר עד סוף השבוע",
      tone: "bal",
      value: (item) => turkeyCell(item.turkeySettlement),
    },
  ];
}

function toneClass(column: Column, item: TableRow): string {
  if (column.key === "turkeyDue") return `is-${balanceToneFromTurkeyDue(item.turkeySettlement.balanceUsd)}`;
  return column.amount && column.amount(item) < -0.005 ? "is-debt" : "";
}

function cellClass(column: Column, index: number, cols: Column[]): string {
  const start = index > 0 && cols[index - 1]?.tone !== column.tone;
  return [
    "scf-g",
    `scf-g--${column.tone}`,
    column.sticky ? `is-sticky is-sticky--${column.sticky}` : "",
    start ? "is-group-start" : "",
  ]
    .filter(Boolean)
    .join(" ");
}

const GROUPS: { tone: Tone; label: string }[] = [
  { tone: "meta", label: "שבוע" },
  { tone: "auto", label: "נתונים אוטומטיים" },
  { tone: "ps", label: "תנועות PS" },
  { tone: "il", label: "תנועות IL" },
  { tone: "bal", label: "יתרות" },
];

function scrollEdges(el: HTMLElement): { atStart: boolean; atEnd: boolean } {
  const max = Math.max(0, el.scrollWidth - el.clientWidth);
  if (max < 2) return { atStart: true, atEnd: true };
  const raw = el.scrollLeft;
  const rtl = getComputedStyle(el).direction === "rtl";
  const fromStart = !rtl ? raw : raw <= 0 ? -raw : max - raw;
  return { atStart: fromStart < 2, atEnd: fromStart > max - 2 };
}

function weekRow(item: SimpleCashFlowSnapshot): TableRow {
  return {
    week: item.week,
    weekStartYmd: item.weekStartYmd,
    empty: item.empty,
    ordersUsd: item.ordersUsd,
    calc: item.calc,
    turkeySettlement: item.turkeySettlement,
  };
}

export function CashflowClassicTable({
  weeks,
  onDrill,
  onEdit,
  onFx,
  scrollRef,
}: {
  weeks: SimpleCashFlowSnapshot[];
  onDrill: (week: string, key: string) => void;
  onEdit: (week: string, side: "PS" | "IL", key: string) => void;
  onFx: (week: string, side: "PS" | "IL") => void;
  scrollRef?: (node: HTMLDivElement | null) => void;
}) {
  const cols = columns();
  const ordered = [...weeks].sort((a, b) => weekSortKey(a.week) - weekSortKey(b.week));
  const rangeCalc = computeCashFlowRange(ordered.map((item) => item.calc));
  const last = ordered[ordered.length - 1];
  const rows: TableRow[] = ordered.map(weekRow);
  if (ordered.length > 1 && last) {
    rows.push({
      week: "סה״כ",
      weekStartYmd: last.weekStartYmd,
      empty: false,
      ordersUsd: ordered.reduce((sum, item) => sum + item.ordersUsd, 0),
      calc: {
        week: last.week,
        opening: rangeCalc.opening,
        movements: rangeCalc.movements,
        closing: rangeCalc.closing,
        availableUsd: rangeCalc.availableUsd,
      },
      turkeySettlement: last.turkeySettlement,
      total: true,
    });
  }
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const [edges, setEdges] = useState({ atStart: true, atEnd: true });

  function bindScroller(node: HTMLDivElement | null) {
    setScroller(node);
    scrollRef?.(node);
  }

  useEffect(() => {
    if (!scroller) return;
    const node = scroller;
    function sync() {
      setEdges(scrollEdges(node));
    }
    function onWheel(event: WheelEvent) {
      if (node.scrollWidth <= node.clientWidth + 1) return;
      const horizontal = event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY);
      if (!horizontal) return;
      const delta = event.shiftKey && Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX || event.deltaY;
      if (!delta) return;
      event.preventDefault();
      node.scrollLeft += delta;
    }
    sync();
    node.addEventListener("scroll", sync, { passive: true });
    node.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("resize", sync);
    return () => {
      node.removeEventListener("scroll", sync);
      node.removeEventListener("wheel", onWheel);
      window.removeEventListener("resize", sync);
    };
  }, [scroller, weeks]);

  function activate(item: TableRow, column: Column) {
    if (item.total) return;
    if (column.key === "week") onDrill(item.week, "week");
    else if (column.fx) onFx(item.week, column.fx);
    else if (column.edit) onEdit(item.week, column.edit, column.key);
    else onDrill(item.week, column.key);
  }

  function nudge(toward: "start" | "end") {
    if (!scroller) return;
    const rtl = getComputedStyle(scroller).direction === "rtl";
    const amount = 320;
    const sign = toward === "end" ? 1 : -1;
    scroller.scrollBy({ left: rtl ? -sign * amount : sign * amount, behavior: "smooth" });
  }

  return (
    <div className="scf-classic-frame">
      <button type="button" className="scf-hscroll scf-hscroll--start" aria-label="גלילה ימינה" disabled={edges.atStart} onClick={() => nudge("start")}>
        ›
      </button>
      <button type="button" className="scf-hscroll scf-hscroll--end" aria-label="גלילה שמאלה" disabled={edges.atEnd} onClick={() => nudge("end")}>
        ‹
      </button>
      <div className="scf-classic-scroll" ref={bindScroller}>
      <table className="scf-classic">
        <thead>
          <tr>
            {GROUPS.map((group, index) => (
              <th
                key={group.tone}
                className={`scf-g scf-g--${group.tone}${index > 0 ? " is-group-start" : ""}${group.tone === "meta" ? " is-sticky is-sticky--week" : ""}`}
                colSpan={cols.filter((column) => column.tone === group.tone).length}
              >
                {group.label}
              </th>
            ))}
          </tr>
          <tr>
            {cols.map((column, index) => (
              <th
                key={column.key}
                className={cellClass(column, index, cols)}
                title={column.title}
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((item) => (
            <tr key={item.week} className={item.empty ? "is-empty" : undefined}>
              {cols.map((column, index) => (
                <td key={column.key} className={`${cellClass(column, index, cols)} ${toneClass(column, item)}`.trim()}>
                  <button
                    type="button"
                    className={[
                      column.fx && !item.total ? "scf-fx-btn" : column.key === "week" ? "scf-cell-btn scf-week-link" : "scf-cell-btn",
                      column.key === "turkeyDue" ? `is-${balanceToneFromTurkeyDue(item.turkeySettlement.balanceUsd)}` : "",
                      column.key === "bPsIls" && item.calc.closing.PS_ILS < -0.005 ? "is-debt" : "",
                    ].join(" ")}
                    title={column.title}
                    onClick={() => activate(item, column)}
                  >
                    {column.value(item)}
                    {column.key === "week" && item.empty ? <em>ריק</em> : null}
                  </button>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </div>
  );
}
