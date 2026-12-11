"use client";

import { Fragment, useState } from "react";
import type { SimpleCashFlowSnapshot } from "@/app/admin/cash-flow/simple-cash-flow-action";

type Cell = {
  key: string;
  label: string;
  title: string;
  value: (row: SimpleCashFlowSnapshot) => string;
  edit?: "PS" | "IL";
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

function cells(): { summary: Cell[]; auto: Cell[]; ps: Cell[]; il: Cell[]; balances: Cell[] } {
  const auto: Cell[] = [
    { key: "orders", label: "הזמנות", title: "סה״כ הזמנות בדולר", value: (row) => activity(row, money(row.ordersUsd, "USD")) },
    { key: "usd", label: "התקבל $", title: "התקבל בדולר", value: (row) => activity(row, money(row.receipts.receivedUsd, "USD")) },
    { key: "ils", label: "מזומן ₪", title: "התקבל במזומן בשקלים", value: (row) => activity(row, money(row.receipts.receivedCashIls, "ILS")) },
    { key: "trUsd", label: "העברה $", title: "התקבל בהעברה בדולר", value: (row) => activity(row, money(row.receipts.transfer.usd, "USD")) },
    { key: "trIls", label: "העברה ₪", title: "התקבל בהעברה בשקלים", value: (row) => activity(row, money(row.receipts.transfer.ils, "ILS")) },
    { key: "crUsd", label: "אשראי $", title: "התקבל באשראי בדולר", value: (row) => activity(row, money(row.receipts.credit.usd, "USD")) },
    { key: "crIls", label: "אשראי ₪", title: "התקבל באשראי בשקלים", value: (row) => activity(row, money(row.receipts.credit.ils, "ILS")) },
    { key: "ckUsd", label: "צ׳קים $", title: "התקבל בצ׳קים בדולר", value: (row) => activity(row, money(row.receipts.checks.usd, "USD")) },
    { key: "ckIls", label: "צ׳קים ₪", title: "התקבל בצ׳קים בשקלים", value: (row) => activity(row, money(row.receipts.checks.ils, "ILS")) },
  ];
  const ps: Cell[] = [
    { key: "psUsd", label: "יציאת $", title: "תנועות דולר ידניות בקופת PS", edit: "PS", value: (row) => activity(row, money(row.activity.psUsdOut, "USD")) },
    { key: "psIls", label: "יציאת ₪", title: "תנועות שקל ידניות בקופת PS", edit: "PS", value: (row) => activity(row, money(row.activity.psIlsOut, "ILS")) },
    { key: "psFxIls", label: "מט״ח ₪", title: "רכישת מט״ח PS בשקלים", edit: "PS", value: (row) => activity(row, money(row.activity.fxPs.ils, "ILS")) },
    { key: "psFxUsd", label: "מט״ח $", title: "דולר שהתקבל מרכישת מט״ח PS", edit: "PS", value: (row) => activity(row, money(row.activity.fxPs.usd, "USD")) },
    { key: "psRate", label: "שער", title: "שער המרה PS", edit: "PS", value: (row) => rateLabel(row.activity.fxPs.rate, row) },
    { key: "psComUsd", label: "עמלה $", title: "עמלת PS בדולר", edit: "PS", value: (row) => activity(row, money(row.activity.psCommissionUsd, "USD")) },
    { key: "psComIls", label: "עמלה ₪", title: "עמלת PS בשקלים", edit: "PS", value: (row) => activity(row, money(row.activity.psCommissionIls, "ILS")) },
    { key: "psTr", label: "טורקיה $", title: "העברה לטורקיה מ-PS בדולר", edit: "PS", value: (row) => activity(row, money(row.activity.turkeyOutUsd.PS, "USD")) },
    { key: "psBank", label: "לבנק ₪", title: "העברה לבנק מיתרת שקלי PS", edit: "PS", value: (row) => activity(row, money(row.activity.bankIls, "ILS")) },
  ];
  const il: Cell[] = [
    { key: "ilFxIls", label: "מט״ח ₪", title: "רכישת מט״ח IL בשקלים", edit: "IL", value: (row) => activity(row, money(row.activity.fxIl.ils, "ILS")) },
    { key: "ilFxUsd", label: "מט״ח $", title: "דולר שהתקבל מרכישת מט״ח IL", edit: "IL", value: (row) => activity(row, money(row.activity.fxIl.usd, "USD")) },
    { key: "ilRate", label: "שער", title: "שער המרה IL", edit: "IL", value: (row) => rateLabel(row.activity.fxIl.rate, row) },
    { key: "ilComUsd", label: "עמלה $", title: "עמלת IL בדולר", edit: "IL", value: (row) => activity(row, money(row.activity.ilCommissionUsd, "USD")) },
    { key: "ilComIls", label: "עמלה ₪", title: "עמלת IL בשקלים", edit: "IL", value: (row) => activity(row, money(row.activity.ilCommissionIls, "ILS")) },
    { key: "ilTrUsd", label: "טורקיה $", title: "העברה לטורקיה מ-IL בדולר", edit: "IL", value: (row) => activity(row, money(row.activity.turkeyOutUsd.IL, "USD")) },
    { key: "ilTrIls", label: "טורקיה ₪", title: "העברה לטורקיה מ-IL בשקלים", edit: "IL", value: (row) => activity(row, money(row.activity.turkeyOutIls.IL, "ILS")) },
  ];
  const balances: Cell[] = [
    { key: "bPsUsd", label: "PS $", title: "יתרת סגירה — קופת PS בדולר", value: (row) => money(row.books.PS_USD.closing, "USD") },
    { key: "bPsIls", label: "PS ₪", title: "יתרת סגירה — קופת PS בשקל", value: (row) => money(row.books.PS_ILS.closing, "ILS") },
    { key: "bIlUsd", label: "IL $", title: "יתרת סגירה — IL בדולר", value: (row) => money(row.books.IL_USD.closing, "USD") },
    { key: "bIlIls", label: "IL ₪", title: "יתרת סגירה — IL בשקל", value: (row) => money(row.books.IL_ILS.closing, "ILS") },
    {
      key: "turkeyDue",
      label: "לטורקיה $",
      title: "יתרה להעברה לטורקיה לפי תנועות ההתחייבות",
      value: (row) => (row.turkeyObligationUsd == null ? "—" : money(row.turkeyObligationUsd, "USD")),
    },
  ];
  return { summary: [auto[0]!, auto[1]!, auto[2]!, balances[0]!, balances[2]!], auto, ps, il, balances };
}

export function CashflowClassicTable({
  weeks,
  onDrill,
  onEdit,
}: {
  weeks: SimpleCashFlowSnapshot[];
  onDrill: (week: string, key: string) => void;
  onEdit: (week: string, side: "PS" | "IL", key: string) => void;
}) {
  const [openWeek, setOpenWeek] = useState<string | null>(null);
  const showTurkey = weeks.some((row) => row.turkeyObligationUsd != null);
  const groups = cells();
  const balanceCells = showTurkey ? groups.balances : groups.balances.filter((cell) => cell.key !== "turkeyDue");

  function activate(row: SimpleCashFlowSnapshot, cell: Cell) {
    if (cell.edit) onEdit(row.week, cell.edit, cell.key);
    else onDrill(row.week, cell.key);
  }

  return (
    <section className="scf-classic" aria-label="טבלה ישנה">
      <table>
        <thead>
          <tr>
            <th>שבוע</th>
            {groups.summary.map((cell) => (
              <th key={cell.key} className="num" title={cell.title}>
                {cell.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((row) => {
            const open = openWeek === row.week;
            return (
              <Fragment key={row.week}>
                <tr className={row.empty ? "is-empty" : undefined}>
                  <td>
                    <button
                      type="button"
                      className="scf-cell-btn scf-week-cell"
                      aria-expanded={open}
                      onClick={() => setOpenWeek(open ? null : row.week)}
                    >
                      <span>{row.week}</span>
                      <small>{dateLabel(row.weekStartYmd)}</small>
                      {row.empty ? <em>ריק</em> : null}
                    </button>
                  </td>
                  {groups.summary.map((cell) => (
                    <td key={cell.key} className="num">
                      <button type="button" className="scf-cell-btn" title={cell.title} onClick={() => activate(row, cell)}>
                        {cell.value(row)}
                      </button>
                    </td>
                  ))}
                </tr>
                {open ? (
                  <tr className="scf-classic-detail">
                    <td colSpan={groups.summary.length + 1}>
                      <div className="scf-bands">
                        <Band title="אוטומטי" tone="auto" cells={groups.auto} row={row} onActivate={activate} />
                        <Band title="תנועות PS" tone="ps" cells={groups.ps} row={row} onActivate={activate} />
                        <Band title="תנועות IL" tone="il" cells={groups.il} row={row} onActivate={activate} />
                        <Band title="יתרות" tone="balances" cells={balanceCells} row={row} onActivate={activate} />
                      </div>
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

function Band({
  title,
  tone,
  cells,
  row,
  onActivate,
}: {
  title: string;
  tone: "auto" | "ps" | "il" | "balances";
  cells: Cell[];
  row: SimpleCashFlowSnapshot;
  onActivate: (row: SimpleCashFlowSnapshot, cell: Cell) => void;
}) {
  return (
    <section className={`scf-band scf-band--${tone}`}>
      <h3>{title}</h3>
      <div>
        {cells.map((cell) => (
          <button key={cell.key} type="button" title={cell.title} onClick={() => onActivate(row, cell)}>
            <span>{cell.label}</span>
            <strong>{cell.value(row)}</strong>
          </button>
        ))}
      </div>
    </section>
  );
}
