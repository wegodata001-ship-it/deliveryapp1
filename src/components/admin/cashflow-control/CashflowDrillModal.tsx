"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { CashFlowCapabilities } from "@/app/admin/cash-flow/types";
import {
  loadSimpleCashFlowDrillAction,
  type DrillActionRequest,
} from "@/app/admin/cash-flow/simple-cash-flow-drill-action";
import type { SimpleCashFlowSnapshot } from "@/app/admin/cash-flow/simple-cash-flow-action";
import {
  drillCloseDelay,
  type DrillResult,
  type DrillRow,
} from "@/lib/flow-control/simple-cash-flow-drill";
import { ilBankIlsReceipts, turkeySettlementTone } from "@/lib/flow-control/simple-cash-flow";
import { balanceToneFromTurkeyDue } from "@/lib/balance-color";

export type DrillStackItem = { mode: "week"; week: string } | ({ mode: "detail" } & DrillActionRequest);

const PAGE_SIZE = 80;

function money(n: number, currency: "USD" | "ILS"): string {
  const formatted = new Intl.NumberFormat("he-IL", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
  return currency === "USD" ? `$${formatted}` : `₪${formatted}`;
}

function weekChoices(row: SimpleCashFlowSnapshot): Array<{ label: string; request: DrillActionRequest }> {
  const weeks = [row.week];
  const links: Array<{ label: string; request: DrillActionRequest }> = [
    { label: `הזמנות ${money(row.ordersUsd, "USD")}`, request: { kind: "orders", weeks, expected: row.ordersUsd } },
    { label: `התקבל בדולר ${money(row.receipts.receivedUsd, "USD")}`, request: { kind: "receivedUsd", weeks, expected: row.receipts.receivedUsd } },
    { label: `התקבל בשקלים ${money(row.receipts.receivedCashIls, "ILS")}`, request: { kind: "receivedIls", weeks, expectedIls: row.receipts.receivedCashIls } },
    { label: `התקבל בבנק IL — שקלים ${money(ilBankIlsReceipts(row.receipts), "ILS")}`, request: { kind: "ilBankIls", weeks, currency: "ILS", expectedIls: ilBankIlsReceipts(row.receipts) } },
    { label: `הפרשי שער מט״ח ${money(row.fxDifferenceIls, "ILS")}`, request: { kind: "fxDifference", weeks, expectedIls: row.fxDifferenceIls } },
    { label: `אשראי ${money(row.receipts.credit.ils, "ILS")}`, request: { kind: "credit", weeks, expectedIls: row.receipts.credit.ils } },
    { label: `העברה ${money(row.receipts.transfer.ils, "ILS")} · ${money(row.receipts.transfer.usd, "USD")}`, request: { kind: "transfer", weeks, expected: row.receipts.transfer.usd, expectedIls: row.receipts.transfer.ils } },
    { label: `צ'קים ${money(row.receipts.checks.ils, "ILS")}`, request: { kind: "checks", weeks, expectedIls: row.receipts.checks.ils } },
    { label: `מט״ח PS ${money(row.fxPurchasedUsd.PS, "USD")}`, request: { kind: "fx", weeks, track: "PS", expected: row.fxPurchasedUsd.PS } },
    { label: `מט״ח IL ${money(row.fxPurchasedUsd.IL, "USD")}`, request: { kind: "fx", weeks, track: "IL", expected: row.fxPurchasedUsd.IL } },
    { label: `טורקיה PS ${money(row.activity.turkeyOutUsd.PS, "USD")}`, request: { kind: "turkey", weeks, track: "PS", currency: "USD", expected: row.activity.turkeyOutUsd.PS } },
    { label: `טורקיה IL ${money(row.activity.turkeyOutUsd.IL, "USD")}`, request: { kind: "turkey", weeks, track: "IL", currency: "USD", expected: row.activity.turkeyOutUsd.IL } },
    { label: `קופת PS בדולר ${money(row.books.PS_USD.closing, "USD")}`, request: { kind: "book", weeks, bookId: "PS_USD", opening: row.books.PS_USD.opening, expected: row.books.PS_USD.closing } },
    { label: `קופת PS בשקל ${money(row.books.PS_ILS.closing, "ILS")}`, request: { kind: "book", weeks, bookId: "PS_ILS", opening: row.books.PS_ILS.opening, expected: row.books.PS_ILS.closing } },
    { label: `יתרת IL בדולר ${money(row.books.IL_USD.closing, "USD")}`, request: { kind: "book", weeks, bookId: "IL_USD", opening: row.books.IL_USD.opening, expected: row.books.IL_USD.closing } },
    { label: `יתרת IL בשקל ${money(row.books.IL_ILS.closing, "ILS")}`, request: { kind: "book", weeks, bookId: "IL_ILS", opening: row.books.IL_ILS.opening, expected: row.books.IL_ILS.closing } },
  ];
  const turkeyTone = turkeySettlementTone(row.turkeySettlement.balanceUsd);
  const turkeyShown = turkeyTone === "credit" ? -row.turkeySettlement.balanceUsd : row.turkeySettlement.balanceUsd;
  links.push({
    label:
      turkeyTone === "credit"
        ? `יתרת זכות לטורקיה ${money(turkeyShown, "USD")}`
        : turkeyTone === "done"
          ? "ההעברות הושלמו $0.00"
          : `יתרה לטורקיה ${money(turkeyShown, "USD")}`,
    request: { kind: "turkeySettlement", weeks, expected: row.turkeySettlement.balanceUsd },
  });
  return links;
}

export function CashflowDrillModal({
  stack,
  snapshots,
  caps,
  onClose,
  onBack,
  onOpen,
  onEdit,
  onOpenOrder,
  onOpenPayment,
}: {
  stack: DrillStackItem[];
  snapshots: SimpleCashFlowSnapshot[];
  caps: CashFlowCapabilities;
  onClose: () => void;
  onBack: () => void;
  onOpen: (item: DrillStackItem) => void;
  onEdit: (week: string, side: "PS" | "IL") => void;
  onOpenOrder: (orderId: string) => void;
  onOpenPayment: (paymentId: string) => void;
}) {
  const current = stack[stack.length - 1];
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<"in" | "out">("in");
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const [data, setData] = useState<DrillResult | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [week, setWeek] = useState("");
  const [methodFilter, setMethodFilter] = useState("all");
  const [page, setPage] = useState(0);
  const requestKey = current?.mode === "detail" ? JSON.stringify(current) : "";

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    return () => opener?.focus?.();
  }, []);

  useEffect(() => {
    if (!current || current.mode !== "detail") {
      setData(null);
      setError("");
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError("");
    setData(null);
    setQuery("");
    setWeek("");
    setMethodFilter("all");
    setPage(0);
    const { mode: _mode, ...request } = current;
    void _mode;
    void loadSimpleCashFlowDrillAction(request).then((res) => {
      if (cancelled) return;
      setLoading(false);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setData(res.data);
    });
    return () => {
      cancelled = true;
    };
  }, [current, requestKey]);

  useEffect(() => {
    const root = panelRef.current;
    if (!root) return;
    const focusable = () =>
      [...root.querySelectorAll<HTMLElement>("button, [href], input, select, textarea")].filter((el) => !el.hasAttribute("disabled"));
    focusable()[0]?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusable();
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [requestKey, data, loading]);

  function close() {
    if (phaseRef.current === "out") return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const wait = drillCloseDelay(reduced);
    if (wait === 0) {
      onClose();
      return;
    }
    phaseRef.current = "out";
    setPhase("out");
    window.setTimeout(onClose, wait);
  }

  function back() {
    if (stack.length > 1) onBack();
    else close();
  }

  const filtered = useMemo(() => {
    const rows = data?.rows ?? [];
    const q = query.trim();
    return rows.filter((row) => {
      if (week && row.cells.week !== week) return false;
      if (methodFilter && methodFilter !== "all" && row.filterKey !== methodFilter) return false;
      if (!q) return true;
      return Object.values(row.cells).some((value) => value.includes(q));
    });
  }, [data, query, week, methodFilter]);
  const filteredTotal = useMemo(
    () => filtered.reduce((sum, row) => sum + (row.amountValue ?? 0), 0),
    [filtered],
  );
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const visible = filtered.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);
  const weeksInRows = [...new Set((data?.rows ?? []).map((row) => row.cells.week).filter(Boolean))].sort(
    (a, b) => Number(a.replace(/\D/g, "")) - Number(b.replace(/\D/g, "")),
  );
  const snapshot = current?.mode === "week" ? snapshots.find((row) => row.week === current.week) : null;

  if (!current) return null;

  return (
    <div
      className={phase === "out" ? "scf-drill scf-drill--out" : "scf-drill"}
      style={{ animationDuration: `${drillCloseDelay(false)}ms` }}
      onClick={close}
    >
      <div
        ref={panelRef}
        className="scf-drill__panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        style={{ animationDuration: `${drillCloseDelay(false)}ms` }}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="scf-drill__head">
          <div>
            <h2 id={titleId}>{current.mode === "week" ? `שבוע ${current.week}` : (data?.title ?? "פירוט")}</h2>
            <p>{current.mode === "week" ? "בחירת סכום לפירוט" : (data?.weekLabel ?? "")}</p>
          </div>
          <strong className={current.mode === "detail" && current.kind === "turkeySettlement" ? `scf-drill__balance--${balanceToneFromTurkeyDue(current.expected ?? 0)}` : undefined}>{current.mode === "detail" ? (data?.headline ?? "") : ""}</strong>
          <button type="button" className="scf-btn" onClick={close} aria-label="סגירה">
            סגירה
          </button>
        </header>
        <div className="scf-drill__body">
          {current.mode === "week" ? (
            snapshot ? (
              <div className="scf-drill__links">
                {weekChoices(snapshot).map((link) => (
                  <button key={link.label} type="button" className="scf-drill__link" onClick={() => onOpen({ mode: "detail", ...link.request })}>
                    {link.label}
                  </button>
                ))}
              </div>
            ) : (
              <p>השבוע אינו בטווח שנבחר.</p>
            )
          ) : loading ? (
            <div className="scf-drill__skeleton" aria-busy="true">
              <span />
              <span />
              <span />
            </div>
          ) : error ? (
            <p className="scf-msg scf-msg--error">{error}</p>
          ) : data ? (
            <DetailTable
              data={data}
              balanceTone={current.kind === "turkeySettlement" ? balanceToneFromTurkeyDue(current.expected ?? 0) : null}
              rows={visible}
              query={query}
              week={week}
              weeks={weeksInRows}
              methodFilter={methodFilter}
              page={safePage}
              pageCount={pageCount}
              shown={filtered.length}
              onQuery={setQuery}
              onWeek={setWeek}
              onMethodFilter={(value) => {
                setMethodFilter(value);
                setPage(0);
              }}
              onPage={setPage}
              onOpenOrder={onOpenOrder}
              onOpenPayment={onOpenPayment}
            />
          ) : null}
        </div>
        <footer className="scf-drill__foot">
          {data && current.mode === "detail" ? (
            <>
              <span>{methodFilter !== "all" ? `${filtered.length} מתוך ${data.totalRows}` : `${data.totalRows}`} רשומות</span>
              <span className={current.mode === "detail" && current.kind === "turkeySettlement" ? `scf-drill__balance--${balanceToneFromTurkeyDue(current.expected ?? 0)}` : undefined}>
                סה״כ {methodFilter !== "all" && current.kind === "ilBankIls" ? money(filteredTotal, "ILS") : data.footerTotal}
              </span>
              {data.gapLabel ? <span className="scf-drill__gap">{data.gapLabel}</span> : null}
            </>
          ) : (
            <span>{stack.length > 1 ? "חזרה לפירוט הקודם" : ""}</span>
          )}
          <div className="scf-actions">
            {data?.edit && caps.canManageFlow && current.mode === "detail" ? (
              <button
                type="button"
                className="scf-btn scf-btn--save"
                onClick={() => onEdit(current.weeks[0] ?? "", data.edit!)}
              >
                {data.edit && current.kind === "fx" ? "רכישת מט״ח חדשה" : "עריכה"}
              </button>
            ) : null}
            <button type="button" className="scf-btn" onClick={back}>
              {stack.length > 1 ? "חזרה" : "סגירה"}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}

function DetailTable({
  data,
  balanceTone,
  rows,
  query,
  week,
  weeks,
  methodFilter,
  page,
  pageCount,
  shown,
  onQuery,
  onWeek,
  onMethodFilter,
  onPage,
  onOpenOrder,
  onOpenPayment,
}: {
  data: DrillResult;
  balanceTone: "debt" | "credit" | "balanced" | null;
  rows: DrillRow[];
  query: string;
  week: string;
  weeks: string[];
  methodFilter: string;
  page: number;
  pageCount: number;
  shown: number;
  onQuery: (value: string) => void;
  onWeek: (value: string) => void;
  onMethodFilter: (value: string) => void;
  onPage: (page: number) => void;
  onOpenOrder: (orderId: string) => void;
  onOpenPayment: (paymentId: string) => void;
}) {
  return (
    <>
      {data.methodFilters && data.methodFilters.length > 0 ? (
        <div className="scf-drill__methods" role="group" aria-label="סינון לפי אמצעי תשלום">
          {data.methodFilters.map((item) => (
            <button
              key={item.id}
              type="button"
              className={methodFilter === item.id ? "scf-drill__method scf-drill__method--on" : "scf-drill__method"}
              aria-pressed={methodFilter === item.id}
              onClick={() => onMethodFilter(item.id)}
            >
              <span>{item.label}</span>
              <strong>{item.value}</strong>
            </button>
          ))}
        </div>
      ) : data.summary.length > 0 ? (
        <p className="scf-drill__summary">
          {data.summary.map((item) => `${item.label}: ${item.value}`).join(" · ")}
        </p>
      ) : null}
      {data.totalRows > 8 || weeks.length > 1 || (data.methodFilters?.length ?? 0) > 0 ? (
        <div className="scf-drill__filters">
          <input value={query} onChange={(event) => onQuery(event.target.value)} placeholder="חיפוש בפירוט" aria-label="חיפוש בפירוט" />
          {weeks.length > 1 ? (
            <select aria-label="סינון שבוע" value={week} onChange={(event) => onWeek(event.target.value)}>
              <option value="">כל השבועות</option>
              {weeks.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          ) : null}
        </div>
      ) : null}
      {rows.length === 0 ? (
        <p>אין רשומות בתצוגה הזו.</p>
      ) : (
        <table>
          <thead>
            <tr>
              {data.columns.map((column) => (
                <th key={column.key} className={column.numeric ? "num" : undefined}>
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className={balanceTone && row.id === "balance" ? `scf-drill__balance--${balanceTone}` : undefined}>
                {data.columns.map((column) => {
                  const value = row.cells[column.key] ?? "—";
                  const clickable = column.key === "order" && row.orderId ? row.orderId : column.key === "payment" && row.paymentId ? row.paymentId : "";
                  return (
                    <td key={column.key} className={column.numeric ? "num" : undefined}>
                      {clickable && column.key === "order" ? (
                        <button type="button" className="scf-cell-btn" onClick={() => onOpenOrder(clickable)}>
                          {value}
                        </button>
                      ) : clickable && column.key === "payment" ? (
                        <button type="button" className="scf-cell-btn" onClick={() => onOpenPayment(clickable)}>
                          {value}
                        </button>
                      ) : (
                        value
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {pageCount > 1 ? (
        <div className="scf-drill__pager">
          <button type="button" className="scf-btn" disabled={page === 0} onClick={() => onPage(page - 1)}>
            הקודם
          </button>
          <span>
            {page + 1} / {pageCount} · {shown}
          </span>
          <button type="button" className="scf-btn" disabled={page + 1 >= pageCount} onClick={() => onPage(page + 1)}>
            הבא
          </button>
        </div>
      ) : null}
    </>
  );
}
