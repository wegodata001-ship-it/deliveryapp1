"use client";

import type { SimpleCashFlowSnapshot } from "@/app/admin/cash-flow/simple-cash-flow-action";

export type ClassicGroup = "summary" | "auto" | "ps" | "il" | "balances";

const GROUPS: { id: ClassicGroup; label: string }[] = [
  { id: "summary", label: "סיכום" },
  { id: "auto", label: "אוטומטי" },
  { id: "ps", label: "PS" },
  { id: "il", label: "IL" },
  { id: "balances", label: "יתרות" },
];

type Column = {
  key: string;
  label: string;
  title: string;
  align?: "num";
  value: (row: SimpleCashFlowSnapshot) => string;
  edit?: "PS" | "IL";
  hideWhenEmpty?: boolean;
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
  return match ? `${match[3]}/${match[2]}/${match[1]}` : ymd;
}

function activity(row: SimpleCashFlowSnapshot, text: string): string {
  return row.empty ? "—" : text;
}

function rateLabel(rate: number | null, row: SimpleCashFlowSnapshot): string {
  if (row.empty) return "—";
  if (rate == null) return "כמה";
  if (rate <= 0) return "—";
  return rate.toFixed(2);
}

function columnsFor(group: ClassicGroup, showTurkeyObligation: boolean): Column[] {
  const week: Column = {
    key: "week",
    label: "שבוע",
    title: "קוד שבוע",
    value: (row) => row.week,
  };
  const date: Column = {
    key: "date",
    label: "תאריך",
    title: "תאריך תחילת השבוע",
    value: (row) => dateLabel(row.weekStartYmd),
  };
  const orders: Column = {
    key: "orders",
    label: "הזמנות",
    title: "סה״כ הזמנות בדולר",
    align: "num",
    value: (row) => activity(row, money(row.ordersUsd, "USD")),
  };
  const auto: Column[] = [
    week,
    date,
    orders,
    { key: "usd", label: "התקבל $", title: "התקבל בדולר", align: "num", value: (row) => activity(row, money(row.receipts.receivedUsd, "USD")) },
    { key: "ils", label: "התקבל ₪", title: "התקבל במזומן בשקלים", align: "num", value: (row) => activity(row, money(row.receipts.receivedCashIls, "ILS")) },
    { key: "trUsd", label: "העברה $", title: "התקבל בהעברה בדולר", align: "num", value: (row) => activity(row, money(row.receipts.transfer.usd, "USD")) },
    { key: "trIls", label: "העברה ₪", title: "התקבל בהעברה בשקלים", align: "num", value: (row) => activity(row, money(row.receipts.transfer.ils, "ILS")) },
    { key: "crUsd", label: "אשראי $", title: "התקבל באשראי בדולר", align: "num", value: (row) => activity(row, money(row.receipts.credit.usd, "USD")) },
    { key: "crIls", label: "אשראי ₪", title: "התקבל באשראי בשקלים", align: "num", value: (row) => activity(row, money(row.receipts.credit.ils, "ILS")) },
    { key: "ckUsd", label: "צ׳קים $", title: "התקבל בצ׳קים בדולר", align: "num", value: (row) => activity(row, money(row.receipts.checks.usd, "USD")) },
    { key: "ckIls", label: "צ׳קים ₪", title: "התקבל בצ׳קים בשקלים", align: "num", value: (row) => activity(row, money(row.receipts.checks.ils, "ILS")) },
  ];
  const ps: Column[] = [
    week,
    { key: "psUsd", label: "יציאת $", title: "תנועות דולר ידניות בקופת PS", align: "num", edit: "PS", value: (row) => activity(row, money(row.activity.psUsdOut, "USD")) },
    { key: "psIls", label: "יציאת ₪", title: "תנועות שקל ידניות בקופת PS", align: "num", edit: "PS", value: (row) => activity(row, money(row.activity.psIlsOut, "ILS")) },
    { key: "psFxIls", label: "מט״ח ₪", title: "רכישת מט״ח PS בשקלים", align: "num", edit: "PS", value: (row) => activity(row, money(row.activity.fxPs.ils, "ILS")) },
    { key: "psFxUsd", label: "מט״ח $", title: "דולר שהתקבל מרכישת מט״ח PS", align: "num", edit: "PS", value: (row) => activity(row, money(row.activity.fxPs.usd, "USD")) },
    { key: "psRate", label: "שער", title: "שער המרה PS. כמה = יותר מרכישה אחת", align: "num", edit: "PS", value: (row) => rateLabel(row.activity.fxPs.rate, row) },
    { key: "psComUsd", label: "עמלה $", title: "עמלת PS בדולר", align: "num", edit: "PS", value: (row) => activity(row, money(row.activity.psCommissionUsd, "USD")) },
    { key: "psComIls", label: "עמלה ₪", title: "עמלת PS בשקלים", align: "num", edit: "PS", value: (row) => activity(row, money(row.activity.psCommissionIls, "ILS")) },
    { key: "psTr", label: "טורקיה $", title: "העברה לטורקיה מ-PS בדולר", align: "num", edit: "PS", value: (row) => activity(row, money(row.activity.turkeyOutUsd.PS, "USD")) },
    { key: "psBank", label: "לבנק ₪", title: "העברה לבנק מיתרת שקלי PS", align: "num", edit: "PS", value: (row) => activity(row, money(row.activity.bankIls, "ILS")) },
  ];
  const il: Column[] = [
    week,
    { key: "ilFxIls", label: "מט״ח ₪", title: "רכישת מט״ח IL בשקלים", align: "num", edit: "IL", value: (row) => activity(row, money(row.activity.fxIl.ils, "ILS")) },
    { key: "ilFxUsd", label: "מט״ח $", title: "דולר שהתקבל מרכישת מט״ח IL", align: "num", edit: "IL", value: (row) => activity(row, money(row.activity.fxIl.usd, "USD")) },
    { key: "ilRate", label: "שער", title: "שער המרה IL", align: "num", edit: "IL", value: (row) => rateLabel(row.activity.fxIl.rate, row) },
    { key: "ilComUsd", label: "עמלה $", title: "עמלת IL בדולר", align: "num", edit: "IL", value: (row) => activity(row, money(row.activity.ilCommissionUsd, "USD")) },
    { key: "ilComIls", label: "עמלה ₪", title: "עמלת IL בשקלים", align: "num", edit: "IL", value: (row) => activity(row, money(row.activity.ilCommissionIls, "ILS")) },
    { key: "ilTrUsd", label: "טורקיה $", title: "העברה לטורקיה מ-IL בדולר", align: "num", edit: "IL", value: (row) => activity(row, money(row.activity.turkeyOutUsd.IL, "USD")) },
    { key: "ilTrIls", label: "טורקיה ₪", title: "העברה לטורקיה מ-IL בשקלים", align: "num", edit: "IL", value: (row) => activity(row, money(row.activity.turkeyOutIls.IL, "ILS")) },
  ];
  const balances: Column[] = [
    week,
    { key: "bPsUsd", label: "PS $", title: "יתרת סגירה — קופת PS בדולר", align: "num", value: (row) => money(row.books.PS_USD.closing, "USD") },
    { key: "bPsIls", label: "PS ₪", title: "יתרת סגירה — קופת PS בשקל", align: "num", value: (row) => money(row.books.PS_ILS.closing, "ILS") },
    { key: "bIlUsd", label: "IL $", title: "יתרת סגירה — IL בדולר", align: "num", value: (row) => money(row.books.IL_USD.closing, "USD") },
    { key: "bIlIls", label: "IL ₪", title: "יתרת סגירה — IL בשקל", align: "num", value: (row) => money(row.books.IL_ILS.closing, "ILS") },
  ];
  if (showTurkeyObligation) {
    balances.push({
      key: "turkeyDue",
      label: "לטורקיה $",
      title: "יתרה להעברה לטורקיה לפי תנועות ההתחייבות, לא לפי הזמנות",
      align: "num",
      value: (row) => (row.turkeyObligationUsd == null ? "—" : money(row.turkeyObligationUsd, "USD")),
    });
  }
  if (group === "auto") return auto;
  if (group === "ps") return ps;
  if (group === "il") return il;
  if (group === "balances") return balances;
  return [week, date, orders, auto[3]!, auto[4]!, balances[1]!, balances[2]!, balances[3]!, balances[4]!];
}

export function CashflowClassicTable({
  weeks,
  group,
  onGroup,
  onEdit,
}: {
  weeks: SimpleCashFlowSnapshot[];
  group: ClassicGroup;
  onGroup: (group: ClassicGroup) => void;
  onEdit: (week: string, side: "PS" | "IL") => void;
}) {
  const showTurkey = weeks.some((row) => row.turkeyObligationUsd != null);
  const columns = columnsFor(group, showTurkey);
  return (
    <section className="scf-classic" aria-label="טבלה קלאסית">
      <div className="scf-groups" role="tablist" aria-label="קבוצת עמודות">
        {GROUPS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={group === item.id}
            className={group === item.id ? "scf-btn scf-btn--on" : "scf-btn"}
            onClick={() => onGroup(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <table>
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.key} className={column.align === "num" ? "num" : undefined} title={column.title}>
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((row) => (
            <tr key={row.week} className={row.empty ? "is-empty" : undefined}>
              {columns.map((column) => (
                <td key={column.key} className={column.align === "num" ? "num" : undefined}>
                  {column.key === "week" ? (
                    <span className="scf-week-cell">
                      {row.week}
                      {row.empty ? <em>ריק</em> : null}
                    </span>
                  ) : column.edit ? (
                    <button type="button" className="scf-cell-btn" title={column.title} onClick={() => onEdit(row.week, column.edit!)}>
                      {column.value(row)}
                    </button>
                  ) : (
                    column.value(row)
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
