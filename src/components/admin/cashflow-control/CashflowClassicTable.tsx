"use client";

import { useEffect, useState } from "react";
import type { SimpleCashFlowSnapshot } from "@/app/admin/cash-flow/simple-cash-flow-action";
import { turkeySettlementTone, weekSortKey, type TurkeySettlement } from "@/lib/flow-control/simple-cash-flow";
import { balanceToneFromTurkeyDue } from "@/lib/balance-color";
import { fxDifferenceTone } from "@/lib/payment-fx-difference";

type Tone = "meta" | "auto" | "ps" | "il" | "bal";

type Column = {
  key: string;
  label: string;
  title: string;
  tone: Tone;
  sticky?: "week" | "date";
  value: (row: SimpleCashFlowSnapshot) => string;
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

function activity(row: SimpleCashFlowSnapshot, text: string): string {
  return row.empty ? "—" : text;
}

function columns(): Column[] {
  const row = (partial: Column): Column => partial;
  return [
    row({ key: "week", label: "קוד שבוע", title: "קוד שבוע", tone: "meta", sticky: "week", value: (item) => item.week }),
    row({
      key: "date",
      label: "תאריך",
      title: "תחילת השבוע",
      tone: "meta",
      sticky: "date",
      value: (item) => dateLabel(item.weekStartYmd),
    }),
    row({ key: "orders", label: "סה״כ הזמנות", title: "סך דוח הזמנות בדולר", tone: "auto", value: (item) => activity(item, money(item.ordersUsd, "USD")) }),
    row({ key: "usd", label: "התקבל $", title: "התקבל בדולר", tone: "auto", value: (item) => activity(item, money(item.receipts.receivedUsd, "USD")) }),
    row({ key: "ils", label: "התקבל ₪", title: "התקבל במזומן בשקלים", tone: "auto", value: (item) => activity(item, money(item.receipts.receivedCashIls, "ILS")) }),
    row({ key: "trUsd", label: "העברה $", title: "התקבל בהעברה בדולר", tone: "auto", value: (item) => activity(item, money(item.receipts.transfer.usd, "USD")) }),
    row({ key: "trIls", label: "העברה ₪", title: "התקבל בהעברה בשקלים", tone: "auto", value: (item) => activity(item, money(item.receipts.transfer.ils, "ILS")) }),
    row({ key: "crIls", label: "אשראי ₪", title: "התקבל באשראי בשקלים", tone: "auto", value: (item) => activity(item, money(item.receipts.credit.ils, "ILS")) }),
    row({ key: "crUsd", label: "אשראי $", title: "התקבל באשראי בדולר", tone: "auto", value: (item) => activity(item, money(item.receipts.credit.usd, "USD")) }),
    row({ key: "ckIls", label: "צ׳קים ₪", title: "התקבל בצ׳קים בשקלים", tone: "auto", value: (item) => activity(item, money(item.receipts.checks.ils, "ILS")) }),
    row({ key: "ckUsd", label: "צ׳קים $", title: "התקבל בצ׳קים בדולר", tone: "auto", value: (item) => activity(item, money(item.receipts.checks.usd, "USD")) }),
    row({ key: "fxDiff", label: "הפרשי שער", title: "הפרשי שער מט״ח", tone: "auto", value: (item) => activity(item, money(item.fxDifferenceIls, "ILS")) }),
    row({ key: "psUsd", label: "דולר PS", title: "תנועת דולר בקופת PS", tone: "ps", edit: "PS", value: (item) => activity(item, money(item.activity.psUsdOut, "USD")) }),
    row({ key: "psIls", label: "שקל PS", title: "תנועת שקל בקופת PS", tone: "ps", edit: "PS", value: (item) => activity(item, money(item.activity.psIlsOut, "ILS")) }),
    row({ key: "psFx", label: "רכישת מט״ח", title: "רכישת מט״ח PS", tone: "ps", fx: "PS", value: () => "רכישת מט״ח PS" }),
    row({ key: "psComUsd", label: "עמלה PS $", title: "עמלת PS בדולר", tone: "ps", edit: "PS", value: (item) => activity(item, money(item.activity.psCommissionUsd, "USD")) }),
    row({ key: "psComIls", label: "עמלה PS ₪", title: "עמלת PS בשקלים", tone: "ps", edit: "PS", value: (item) => activity(item, money(item.activity.psCommissionIls, "ILS")) }),
    row({ key: "psTr", label: "לטורקיה PS", title: "העברה לטורקיה מ-PS בדולר", tone: "ps", edit: "PS", value: (item) => activity(item, money(item.activity.turkeyOutUsd.PS, "USD")) }),
    row({
      key: "psMoveUsd",
      label: "העברות $ מ־PS",
      title: "העברות דולר מיתרת PS ליעד שנרשם",
      tone: "ps",
      value: (item) => activity(item, money(item.activity.psToIlUsd + item.activity.turkeyOutUsd.PS, "USD")),
    }),
    row({ key: "psBank", label: "לבנק PS", title: "העברה לבנק מיתרת שקלי PS", tone: "ps", edit: "PS", value: (item) => activity(item, money(item.activity.bankIls, "ILS")) }),
    row({ key: "ilFx", label: "רכישת מט״ח", title: "רכישת מט״ח IL", tone: "il", fx: "IL", value: () => "רכישת מט״ח IL" }),
    row({ key: "ilTrUsd", label: "לטורקיה IL $", title: "העברה לטורקיה מ-IL בדולר", tone: "il", edit: "IL", value: (item) => activity(item, money(item.activity.turkeyOutUsd.IL, "USD")) }),
    row({ key: "ilComUsd", label: "עמלה IL $", title: "עמלת IL בדולר", tone: "il", edit: "IL", value: (item) => activity(item, money(item.activity.ilCommissionUsd, "USD")) }),
    row({ key: "bPsUsd", label: "דולר בקופה", title: "יתרת סגירה — קופת PS בדולר", tone: "bal", value: (item) => money(item.books.PS_USD.closing, "USD") }),
    row({ key: "bPsIls", label: "שקל בקופה", title: "יתרת סגירה — קופת PS בשקל", tone: "bal", value: (item) => money(item.books.PS_ILS.closing, "ILS") }),
    row({
      key: "turkeyDue",
      label: "יתרה לטורקיה",
      title: "הזמנות פחות העברות לטורקיה, במצטבר עד סוף השבוע",
      tone: "bal",
      value: (item) => turkeyCell(item.turkeySettlement),
    }),
    row({ key: "bIlIls", label: "יתרה בבנק", title: "יתרת סגירה — IL בשקל", tone: "bal", value: (item) => money(item.books.IL_ILS.closing, "ILS") }),
  ];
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

  function activate(item: SimpleCashFlowSnapshot, column: Column) {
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
          {ordered.map((item) => (
            <tr key={item.week} className={item.empty ? "is-empty" : undefined}>
              {cols.map((column, index) => (
                <td key={column.key} className={cellClass(column, index, cols)}>
                  <button
                    type="button"
                    className={[
                      column.fx ? "scf-fx-btn" : column.key === "week" ? "scf-cell-btn scf-week-link" : "scf-cell-btn",
                      column.key === "turkeyDue" ? `is-${balanceToneFromTurkeyDue(item.turkeySettlement.balanceUsd)}` : "",
                      column.key === "fxDiff" ? `is-${fxDifferenceTone(item.fxDifferenceIls) === "credit" ? "credit" : fxDifferenceTone(item.fxDifferenceIls) === "debt" ? "debt" : "balanced"}` : "",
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
