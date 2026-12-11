"use client";

import type { SimpleCashFlowSnapshot } from "@/app/admin/cash-flow/simple-cash-flow-action";
import { weekSortKey } from "@/lib/flow-control/simple-cash-flow";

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
    row({ key: "crUsd", label: "אשראי $", title: "התקבל באשראי בדולר", tone: "auto", value: (item) => activity(item, money(item.receipts.credit.usd, "USD")) }),
    row({ key: "crIls", label: "אשראי ₪", title: "התקבל באשראי בשקלים", tone: "auto", value: (item) => activity(item, money(item.receipts.credit.ils, "ILS")) }),
    row({ key: "ckUsd", label: "צ׳קים $", title: "התקבל בצ׳קים בדולר", tone: "auto", value: (item) => activity(item, money(item.receipts.checks.usd, "USD")) }),
    row({ key: "ckIls", label: "צ׳קים ₪", title: "התקבל בצ׳קים בשקלים", tone: "auto", value: (item) => activity(item, money(item.receipts.checks.ils, "ILS")) }),
    row({ key: "psUsd", label: "דולר PS", title: "תנועת דולר בקופת PS", tone: "ps", edit: "PS", value: (item) => activity(item, money(item.activity.psUsdOut, "USD")) }),
    row({ key: "psIls", label: "שקל PS", title: "תנועת שקל בקופת PS", tone: "ps", edit: "PS", value: (item) => activity(item, money(item.activity.psIlsOut, "ILS")) }),
    row({ key: "psFx", label: "רכישת מט״ח", title: "רכישת מט״ח PS", tone: "ps", fx: "PS", value: () => "רכישת מט״ח PS" }),
    row({ key: "psComUsd", label: "עמלה PS $", title: "עמלת PS בדולר", tone: "ps", edit: "PS", value: (item) => activity(item, money(item.activity.psCommissionUsd, "USD")) }),
    row({ key: "psComIls", label: "עמלה PS ₪", title: "עמלת PS בשקלים", tone: "ps", edit: "PS", value: (item) => activity(item, money(item.activity.psCommissionIls, "ILS")) }),
    row({ key: "psTr", label: "לטורקיה PS", title: "העברה לטורקיה מ-PS בדולר", tone: "ps", edit: "PS", value: (item) => activity(item, money(item.activity.turkeyOutUsd.PS, "USD")) }),
    row({ key: "psBank", label: "לבנק PS", title: "העברה לבנק מיתרת שקלי PS", tone: "ps", edit: "PS", value: (item) => activity(item, money(item.activity.bankIls, "ILS")) }),
    row({ key: "ilFx", label: "רכישת מט״ח", title: "רכישת מט״ח IL", tone: "il", fx: "IL", value: () => "רכישת מט״ח IL" }),
    row({ key: "ilTrUsd", label: "לטורקיה IL $", title: "העברה לטורקיה מ-IL בדולר", tone: "il", edit: "IL", value: (item) => activity(item, money(item.activity.turkeyOutUsd.IL, "USD")) }),
    row({ key: "ilTrIls", label: "לטורקיה IL ₪", title: "העברה לטורקיה מ-IL בשקלים", tone: "il", edit: "IL", value: (item) => activity(item, money(item.activity.turkeyOutIls.IL, "ILS")) }),
    row({ key: "ilComUsd", label: "עמלה IL $", title: "עמלת IL בדולר", tone: "il", edit: "IL", value: (item) => activity(item, money(item.activity.ilCommissionUsd, "USD")) }),
    row({ key: "ilComIls", label: "עמלה IL ₪", title: "עמלת IL בשקלים", tone: "il", edit: "IL", value: (item) => activity(item, money(item.activity.ilCommissionIls, "ILS")) }),
    row({ key: "bPsUsd", label: "דולר בקופה", title: "יתרת סגירה — קופת PS בדולר", tone: "bal", value: (item) => money(item.books.PS_USD.closing, "USD") }),
    row({ key: "bPsIls", label: "שקל בקופה", title: "יתרת סגירה — קופת PS בשקל", tone: "bal", value: (item) => money(item.books.PS_ILS.closing, "ILS") }),
    row({ key: "bIlUsd", label: "יתרת IL $", title: "יתרת סגירה — IL בדולר", tone: "bal", value: (item) => money(item.books.IL_USD.closing, "USD") }),
    row({
      key: "turkeyDue",
      label: "יתרה לטורקיה",
      title: "יתרה להעברה לטורקיה",
      tone: "bal",
      value: (item) => (item.turkeyObligationUsd == null ? "—" : money(item.turkeyObligationUsd, "USD")),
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

export function CashflowClassicTable({
  weeks,
  onDrill,
  onEdit,
  onFx,
}: {
  weeks: SimpleCashFlowSnapshot[];
  onDrill: (week: string, key: string) => void;
  onEdit: (week: string, side: "PS" | "IL", key: string) => void;
  onFx: (week: string, side: "PS" | "IL") => void;
}) {
  const cols = columns();
  const ordered = [...weeks].sort((a, b) => weekSortKey(a.week) - weekSortKey(b.week));

  function activate(item: SimpleCashFlowSnapshot, column: Column) {
    if (column.fx) onFx(item.week, column.fx);
    else if (column.edit) onEdit(item.week, column.edit, column.key);
    else onDrill(item.week, column.key);
  }

  return (
    <div className="scf-classic-scroll">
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
                    className={column.fx ? "scf-fx-btn" : "scf-cell-btn"}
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
  );
}
