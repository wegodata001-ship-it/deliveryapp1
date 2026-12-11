"use client";

import { useEffect, useMemo, useState } from "react";
import type { CashFlowCapabilities } from "@/app/admin/cash-flow/types";
import type { DrillActionRequest } from "@/app/admin/cash-flow/simple-cash-flow-drill-action";
import { useAdminWindows } from "@/components/admin/AdminWindowProvider";
import { CashflowDrillModal, type DrillStackItem } from "@/components/admin/cashflow-control/CashflowDrillModal";
import {
  loadSimpleCashFlowRangeAction,
  saveSimpleCashMovementAction,
  saveSimpleFxAction,
  saveSimpleTurkeyAction,
  type SimpleCashFlowRange,
  type SimpleCashFlowSnapshot,
} from "@/app/admin/cash-flow/simple-cash-flow-action";
import { usdFromIls, type BookId, type BookRollup, type PeriodSummary } from "@/lib/flow-control/simple-cash-flow";
import { CashflowClassicTable } from "@/components/admin/cashflow-control/CashflowClassicTable";
import { ACTIVE_WORK_WEEK_CODE } from "@/lib/active-work-week";
import { getAhWeekRange } from "@/lib/weeks/ah-week";
import { parseAhWeekNumber, shiftAhWeekNumber, toAhWeekCode } from "@/lib/weeks/ah-week-nav";
import "./simple-cash-flow.css";

type Side = "PS" | "IL";

type FormState = {
  cashOutUsd: string;
  cashOutIls: string;
  fxIls: string;
  fxRate: string;
  commissionAmount: string;
  commissionCurrency: "USD" | "ILS";
  commissionDirection: "IN" | "OUT";
  turkeyUsd: string;
  bankIls: string;
};

const EMPTY_FORM: FormState = {
  cashOutUsd: "",
  cashOutIls: "",
  fxIls: "",
  fxRate: "",
  commissionAmount: "",
  commissionCurrency: "ILS",
  commissionDirection: "OUT",
  turkeyUsd: "",
  bankIls: "",
};

const BOOK_LABEL: Record<BookId, string> = {
  PS_USD: "קופת PS בדולר",
  PS_ILS: "קופת PS בשקל",
  IL_USD: "יתרת IL בדולר",
  IL_ILS: "יתרת IL בשקל",
};

export function CashflowControlScreen({
  caps,
  initialWeek,
}: {
  caps: CashFlowCapabilities;
  initialWeek: string;
}) {
  const [fromWeek, setFromWeek] = useState(initialWeek);
  const [toWeek, setToWeek] = useState(initialWeek);
  const [legacyOpen, setLegacyOpen] = useState(false);
  const [range, setRange] = useState<SimpleCashFlowRange | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadToken, setReloadToken] = useState(0);
  const [message, setMessage] = useState("");
  const [messageError, setMessageError] = useState(false);
  const [saving, setSaving] = useState<Side | null>(null);
  const [ps, setPs] = useState<FormState>(EMPTY_FORM);
  const [il, setIl] = useState<FormState>(EMPTY_FORM);
  const [editor, setEditor] = useState<{ week: string; side: Side } | null>(null);
  const [fxBuy, setFxBuy] = useState<{ week: string; side: Side } | null>(null);
  const [fxIls, setFxIls] = useState("");
  const [fxRate, setFxRate] = useState("");
  const [editorForm, setEditorForm] = useState<FormState>(EMPTY_FORM);
  const [drillStack, setDrillStack] = useState<DrillStackItem[]>([]);
  const { openWindow } = useAdminWindows();

  const years = useMemo(() => yearOptions(toWeek), [toWeek]);
  const selectedYear = weekYear(toWeek);
  const weekChoices = useMemo(() => weekOptions(toWeek), [toWeek]);
  const singleWeek = fromWeek === toWeek;
  const data = range?.weeks.find((row) => row.week === toWeek) ?? range?.weeks.at(-1) ?? null;

  useEffect(() => {
    setPs(EMPTY_FORM);
    setIl(EMPTY_FORM);
  }, [toWeek]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    loadSimpleCashFlowRangeAction(fromWeek, toWeek)
      .then((res) => {
        if (cancelled) return;
        if (!res.ok) {
          setRange(null);
          setMessage(res.error);
          setMessageError(true);
          return;
        }
        setRange(res.data);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setMessage(e instanceof Error ? e.message : "טעינה נכשלה");
        setMessageError(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [fromWeek, toWeek, reloadToken]);

  function moveWeek(delta: -1 | 1) {
    if (!singleWeek) return;
    const n = parseAhWeekNumber(fromWeek);
    if (n == null) return;
    const next = toAhWeekCode(shiftAhWeekNumber(n, delta));
    setFromWeek(next);
    setToWeek(next);
  }

  function changeYear(year: string) {
    if (!singleWeek) return;
    const target = Number(year);
    const current = parseAhWeekNumber(toWeek) ?? parseAhWeekNumber(ACTIVE_WORK_WEEK_CODE) ?? 1;
    let match = toWeek;
    for (let n = 1; n <= current + 8; n += 1) {
      const code = toAhWeekCode(n);
      if (weekYear(code) === target) {
        match = code;
        break;
      }
    }
    setFromWeek(match);
    setToWeek(match);
  }

  function changeFrom(code: string) {
    const from = parseAhWeekNumber(code);
    const to = parseAhWeekNumber(toWeek);
    if (from == null || to == null) return;
    setFromWeek(code);
    if (from > to) setToWeek(code);
  }

  function openDrill(item: DrillStackItem) {
    setDrillStack((current) => (current.length === 0 ? [item] : [...current, item]));
  }

  function openClassic(week: string, key: string) {
    const row = range?.weeks.find((item) => item.week === week);
    if (!row) return;
    const item = classicDrill(row, key);
    if (item) setDrillStack([item]);
  }

  function openMovement(side: Side, field: string, target = data, form = side === "PS" ? ps : il) {
    if (!target) return;
    const weeks = [target.week];
    const activity = target.activity;
    let request: DrillActionRequest | null = null;
    if (field === "cashUsd") request = { kind: "cashOut", weeks, track: "PS", currency: "USD", expected: activity.psUsdOut };
    if (field === "cashIls") request = { kind: "cashOut", weeks, track: "PS", currency: "ILS", expected: activity.psIlsOut };
    if (field === "fx") {
      request = {
        kind: "fx",
        weeks,
        track: side,
        expected: side === "PS" ? target.fxPurchasedUsd.PS : target.fxPurchasedUsd.IL,
      };
    }
    if (field === "commission") {
      const currency = form.commissionCurrency;
      const expected =
        side === "PS"
          ? currency === "USD"
            ? activity.psCommissionUsd
            : activity.psCommissionIls
          : currency === "USD"
            ? activity.ilCommissionUsd
            : activity.ilCommissionIls;
      request = { kind: "commission", weeks, track: side, currency, expected };
    }
    if (field === "turkey") {
      request = {
        kind: "turkey",
        weeks,
        track: side,
        currency: "USD",
        expected: activity.turkeyOutUsd[side],
      };
    }
    if (field === "bank") request = { kind: "bank", weeks, track: "PS", currency: "ILS", expected: activity.bankIls };
    if (request) setDrillStack([{ mode: "detail", ...request }]);
  }

  function changeTo(code: string) {
    const from = parseAhWeekNumber(fromWeek);
    const to = parseAhWeekNumber(code);
    if (from == null || to == null) return;
    setToWeek(code);
    if (to < from) setFromWeek(code);
  }

  async function saveSide(side: Side, target = data, form = side === "PS" ? ps : il): Promise<boolean> {
    if (!target) return false;
    const writes: Array<(revision: string) => Promise<{ ok: boolean; error?: string; revision?: string }>> = [];
    let revision = target.revision;
    const fxIls = positive(form.fxIls);
    const fxRate = positive(form.fxRate);
    if ((form.fxIls.trim() || form.fxRate.trim()) && (fxIls == null || fxRate == null)) {
      setMessage("רכישת מט\"ח דורשת סכום שקלים ושער גדולים מאפס");
      setMessageError(true);
      return false;
    }
    if (fxIls != null && fxRate != null) {
      if (!caps.canManageFlow) {
        setMessage("אין הרשאה לשמור רכישת מט\"ח");
        setMessageError(true);
        return false;
      }
      const available = side === "IL" ? target.books.IL_ILS.closing : target.books.PS_ILS.closing;
      if (fxIls > available + 0.001) {
        setMessage("רכישת המט\"ח גדולה מיתרת השקלים של אותו ספר");
        setMessageError(true);
        return false;
      }
      writes.push((expectedRevision) =>
        saveSimpleFxAction({ week: target.week, track: side, ilsAmount: fxIls, rate: fxRate, expectedRevision }),
      );
    }
    const turkey = positive(form.turkeyUsd);
    if (form.turkeyUsd.trim() && turkey == null) {
      setMessage("סכום ההעברה לטורקיה צריך להיות גדול מאפס");
      setMessageError(true);
      return false;
    }
    if (turkey != null) {
      if (!caps.canManageFlow) {
        setMessage("אין הרשאה לשמור העברה לטורקיה");
        setMessageError(true);
        return false;
      }
      writes.push((expectedRevision) =>
        saveSimpleTurkeyAction({
          week: target.week,
          source: side,
          amount: turkey,
          transferDate: target.weekStartYmd,
          expectedRevision,
        }),
      );
    }
    if (side === "PS") {
      const cashUsd = positive(form.cashOutUsd);
      const cashIls = positive(form.cashOutIls);
      if ((form.cashOutUsd.trim() && cashUsd == null) || (form.cashOutIls.trim() && cashIls == null)) {
        setMessage("סכום שיצא מהקופה צריך להיות גדול מאפס");
        setMessageError(true);
        return false;
      }
      if ((cashUsd != null || cashIls != null) && !caps.canExpenseCreate) {
        setMessage("אין הרשאה לשמור יציאה מקופה");
        setMessageError(true);
        return false;
      }
      if (cashUsd != null) writes.push((expectedRevision) => saveExpense(target, "USD", cashUsd, "CASH", "SCF|PS_CASH_OUT", expectedRevision));
      if (cashIls != null) writes.push((expectedRevision) => saveExpense(target, "ILS", cashIls, "CASH", "SCF|PS_CASH_OUT", expectedRevision));
    }
    const commission = positive(form.commissionAmount);
    if (form.commissionAmount.trim() && commission == null) {
      setMessage("סכום העמלה צריך להיות גדול מאפס");
      setMessageError(true);
      return false;
    }
    if (commission != null) {
      if (!caps.canExpenseCreate) {
        setMessage("אין הרשאה לשמור עמלה");
        setMessageError(true);
        return false;
      }
      const signed = form.commissionDirection === "IN" ? -commission : commission;
      writes.push((expectedRevision) =>
        saveExpense(
          target,
          form.commissionCurrency,
          signed,
          side === "PS" ? "CASH" : "BANK_TRANSFER",
          "SCF|COMMISSION",
          expectedRevision,
        ),
      );
    }

    const bankWarning =
      side === "PS" && positive(form.bankIls) != null
        ? "העברה לבנק לא נשמרה: אין תנועה קיימת שאינה הוצאה ואינה ספירה, ולכן לא נוצרה רשומה."
        : "";
    if (writes.length === 0 && !bankWarning) {
      setMessage("אין תנועה לשמירה");
      setMessageError(true);
      return false;
    }

    setSaving(side);
    setMessage("");
    const results: { ok: boolean; error?: string }[] = [];
    for (const write of writes) {
      const result = await write(revision);
      results.push(result);
      if (!result.ok) break;
      if (result.revision) revision = result.revision;
    }
    setSaving(null);
    const failed = results.find((result) => !result.ok);
    const writesOk = results.length === writes.length && results.every((result) => result.ok);
    if (writesOk) {
      const next = side === "PS" ? { ...EMPTY_FORM, bankIls: bankWarning ? form.bankIls : "" } : EMPTY_FORM;
      if (target.week === toWeek) {
        if (side === "PS") setPs(next);
        else setIl(next);
      }
      if (editor?.week === target.week) setEditorForm(next);
    }
    if (!writesOk || bankWarning) {
      setMessage([failed?.error, bankWarning].filter(Boolean).join(" "));
      setMessageError(true);
      if (results.some((result) => result.ok)) setReloadToken((n) => n + 1);
      return false;
    }
    setMessage("התנועות נשמרו");
    setMessageError(false);
    setReloadToken((n) => n + 1);
    return true;
  }

  async function download(kind: "excel" | "pdf") {
    const res = await fetch("/api/cash-flow/simple-export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ from: fromWeek, to: toWeek, kind }),
    });
    if (!res.ok) {
      setMessage("הייצוא נכשל");
      setMessageError(true);
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `cash-flow-${fromWeek}-${toWeek}.${kind === "excel" ? "xlsx" : "pdf"}`;
    link.click();
    URL.revokeObjectURL(url);
  }

  const fxPreviewPs = usdFromIls(positive(ps.fxIls) ?? NaN, positive(ps.fxRate) ?? NaN);
  const fxPreviewIl = usdFromIls(positive(il.fxIls) ?? NaN, positive(il.fxRate) ?? NaN);

  return (
    <div className="scf" dir="rtl" aria-label="בקרת תזרים">
      <header className="scf-top">
        <h1 className="scf-title">בקרת תזרים</h1>
        <div className="scf-nav">
          <select aria-label="שנה" value={selectedYear ?? ""} disabled={!singleWeek} onChange={(e) => changeYear(e.target.value)}>
            {years.map((year) => (
              <option key={year} value={year}>
                {year}
              </option>
            ))}
          </select>
          <label>
            משבוע
            <select aria-label="משבוע" value={fromWeek} onChange={(e) => changeFrom(e.target.value)}>
              {weekChoices.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </label>
          <label>
            עד שבוע
            <select aria-label="עד שבוע" value={toWeek} onChange={(e) => changeTo(e.target.value)}>
              {weekChoices.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </label>
          {singleWeek ? (
            <>
              <button type="button" className="scf-btn" onClick={() => moveWeek(-1)} aria-label="שבוע קודם">
                ‹
              </button>
              <button type="button" className="scf-btn" onClick={() => moveWeek(1)} aria-label="שבוע הבא">
                ›
              </button>
            </>
          ) : null}
        </div>
        <div className="scf-actions">
          <button type="button" className="scf-btn" disabled={!caps.canExport} onClick={() => download("excel")}>
            Excel
          </button>
          <button type="button" className="scf-btn" disabled={!caps.canExport} onClick={() => download("pdf")}>
            PDF
          </button>
          <button type="button" className="scf-btn" onClick={() => setReloadToken((n) => n + 1)}>
            רענון
          </button>
        </div>
      </header>

      {message ? (
        <p className={messageError ? "scf-msg scf-msg--error" : "scf-msg"} role="status">
          {message}
        </p>
      ) : null}

      {range && !loading && !singleWeek ? (
        <PeriodStrip
          summary={range.summary}
          onOpen={(request) => {
            const last = range.weeks.find((row) => row.week === range.summary.closingWeek);
            if (request.kind === "book" && request.bookId && last) {
              setDrillStack([{ mode: "detail", ...request, opening: last.books[request.bookId].opening, weeks: [last.week] }]);
              return;
            }
            setDrillStack([{ mode: "detail", ...request, weeks: range.weeks.map((row) => row.week) }]);
          }}
        />
      ) : null}
      <>
      {!singleWeek && data ? <p className="scf-focus">הכרטיסים מציגים את שבוע הסגירה {data.week}</p> : null}
      <section className="scf-receipts" aria-label="תקבולים אוטומטיים">
        <article className="scf-receipt scf-receipt--orders">
          <button type="button" className="scf-hit" onClick={() => data && setDrillStack([{ mode: "detail", kind: "orders", weeks: [data.week], expected: data.ordersUsd }])}>
            <h2>סה&quot;כ הזמנות</h2>
            <p className="scf-amount">{money(data?.ordersUsd ?? 0, "USD")}</p>
          </button>
        </article>
        <article className="scf-receipt scf-receipt--usd">
          <button type="button" className="scf-hit" onClick={() => data && setDrillStack([{ mode: "detail", kind: "receivedUsd", weeks: [data.week], expected: data.receipts.receivedUsd }])}>
            <h2>התקבל בדולר</h2>
            <p className="scf-amount">{money(data?.receipts.receivedUsd ?? 0, "USD")}</p>
          </button>
        </article>
        <article className="scf-receipt scf-receipt--ils">
          <button type="button" className="scf-hit" onClick={() => data && setDrillStack([{ mode: "detail", kind: "receivedIls", weeks: [data.week], expectedIls: data.receipts.receivedCashIls }])}>
            <h2>התקבל בשקלים</h2>
            <p className="scf-amount">{money(data?.receipts.receivedCashIls ?? 0, "ILS")}</p>
          </button>
        </article>
        <article className="scf-receipt scf-receipt--mix">
          <h2>אשראי / העברה / צ&apos;קים</h2>
          <div className="scf-lines">
            <button type="button" className="scf-hit" onClick={() => data && setDrillStack([{ mode: "detail", kind: "credit", weeks: [data.week], expected: data.receipts.credit.usd, expectedIls: data.receipts.credit.ils }])}>
              אשראי: {pair(data?.receipts.credit)}
            </button>
            <button type="button" className="scf-hit" onClick={() => data && setDrillStack([{ mode: "detail", kind: "transfer", weeks: [data.week], expected: data.receipts.transfer.usd, expectedIls: data.receipts.transfer.ils }])}>
              העברה: {pair(data?.receipts.transfer)}
            </button>
            <button type="button" className="scf-hit" onClick={() => data && setDrillStack([{ mode: "detail", kind: "checks", weeks: [data.week], expected: data.receipts.checks.usd, expectedIls: data.receipts.checks.ils }])}>
              צ&apos;קים: {pair(data?.receipts.checks)}
            </button>
          </div>
        </article>
      </section>

      <section className="scf-movements">
        <MovementCard
          title="תנועות PS"
          tone="ps"
          form={ps}
          setForm={setPs}
          preview={fxPreviewPs}
          purchased={data?.fxPurchasedUsd.PS ?? 0}
          showCashOut
          showBank
          disabled={saving != null || loading}
          onSave={() => saveSide("PS")}
          onOpen={(field) => openMovement("PS", field)}
        />
        <MovementCard
          title="תנועות IL"
          tone="il"
          form={il}
          setForm={setIl}
          preview={fxPreviewIl}
          purchased={data?.fxPurchasedUsd.IL ?? 0}
          disabled={saving != null || loading}
          onSave={() => saveSide("IL")}
          onOpen={(field) => openMovement("IL", field)}
        />
      </section>

      <section className="scf-balances" aria-label="יתרות מחושבות">
        {(["PS_USD", "PS_ILS", "IL_USD", "IL_ILS"] as BookId[]).map((id) => (
          <BalanceCard
            key={id}
            id={id}
            rollup={data?.books[id]}
            onOpen={() =>
              data &&
              setDrillStack([
                {
                  mode: "detail",
                  kind: "book",
                  weeks: [data.week],
                  bookId: id,
                  opening: data.books[id].opening,
                  expected: data.books[id].closing,
                },
              ])
            }
          />
        ))}
      </section>
      <p className="scf-note">יתרת סגירה = יתרת פתיחה + נכנס − יוצא. יתרת השבוע הקודם היא פתיחת השבוע הזה.</p>
      {data && data.turkeyUnsourced > 0 ? (
        <p className="scf-note">
          יש העברה לטורקיה בלי מקור PS או IL. היא לא שויכה ליתרה ולא הוצגה כסכום משוער.
        </p>
      ) : null}
      </>
      {loading ? <p className="scf-note">טוען את השבוע…</p> : null}
      <section className="scf-legacy">
        <button
          type="button"
          className="scf-legacy__toggle"
          aria-expanded={legacyOpen}
          onClick={() => setLegacyOpen((open) => !open)}
        >
          <span>עבודה לפי טבלה ישנה</span>
          <span aria-hidden="true">{legacyOpen ? "˄" : "˅"}</span>
        </button>
        <div className={legacyOpen ? "scf-legacy__panel is-open" : "scf-legacy__panel"}>
          <div className="scf-legacy__clip">
            {range && !loading ? (
              <CashflowClassicTable
                weeks={range.weeks}
                onDrill={openClassic}
                onEdit={(week, side, key) => {
                  if (!caps.canManageFlow) {
                    openClassic(week, key);
                    return;
                  }
                  setEditor({ week, side });
                  setEditorForm(EMPTY_FORM);
                  setMessage("");
                }}
                onFx={(week, side) => {
                  setFxBuy({ week, side });
                  setFxIls("");
                  setFxRate("");
                  setMessage("");
                }}
              />
            ) : (
              <p className="scf-note">טוען את הטבלה…</p>
            )}
          </div>
        </div>
      </section>
      {drillStack.length > 0 && range ? (
        <CashflowDrillModal
          stack={drillStack}
          snapshots={range.weeks}
          caps={caps}
          onClose={() => setDrillStack([])}
          onBack={() => setDrillStack((current) => current.slice(0, -1))}
          onOpen={openDrill}
          onEdit={(week, side) => {
            setDrillStack([]);
            setEditor({ week, side });
            setEditorForm(EMPTY_FORM);
          }}
          onOpenOrder={(orderId) => openWindow({ type: "orderCapture", props: { mode: "edit", orderId } })}
          onOpenPayment={(paymentId) => openWindow({ type: "paymentsUpdated", props: { paymentId } })}
        />
      ) : null}
      {fxBuy && range ? (
        <FxPurchaseDialog
          row={range.weeks.find((item) => item.week === fxBuy.week) ?? null}
          side={fxBuy.side}
          ils={fxIls}
          rate={fxRate}
          setIls={setFxIls}
          setRate={setFxRate}
          saving={saving != null}
          onClose={() => setFxBuy(null)}
          onSave={() => {
            const row = range.weeks.find((item) => item.week === fxBuy.week);
            if (!row) return;
            void saveSide(fxBuy.side, row, { ...EMPTY_FORM, fxIls, fxRate }).then((ok) => {
              if (ok) setFxBuy(null);
            });
          }}
        />
      ) : null}
      {editor && range ? (
        <EditorDialog
          row={range.weeks.find((item) => item.week === editor.week) ?? null}
          side={editor.side}
          form={editorForm}
          setForm={setEditorForm}
          saving={saving != null}
          onClose={() => setEditor(null)}
          onSave={() => {
            const row = range.weeks.find((item) => item.week === editor.week);
            if (row) void saveSide(editor.side, row, editorForm);
          }}
        />
      ) : null}
    </div>
  );
}

function PeriodStrip({
  summary,
  onOpen,
}: {
  summary: PeriodSummary;
  onOpen: (request: DrillActionRequest) => void;
}) {
  return (
    <section className="scf-period" aria-label="סיכום הטווח">
      <h2>
        פעילות {summary.weekCount} שבועות · סגירה {summary.closingWeek}
      </h2>
      <p>
        <button type="button" className="scf-hit scf-hit--label" onClick={() => onOpen({ kind: "orders", weeks: [], expected: summary.ordersUsd })}>
          הזמנות {money(summary.ordersUsd, "USD")}
        </button>
      </p>
      <p>
        <button type="button" className="scf-hit scf-hit--label" onClick={() => onOpen({ kind: "receivedUsd", weeks: [], expected: summary.receivedUsd })}>
          התקבל {money(summary.receivedUsd, "USD")}
        </button>
        {" · "}
        <button type="button" className="scf-hit scf-hit--label" onClick={() => onOpen({ kind: "receivedIls", weeks: [], expectedIls: summary.receivedCashIls })}>
          מזומן {money(summary.receivedCashIls, "ILS")}
        </button>
      </p>
      <p>
        <button type="button" className="scf-hit scf-hit--label" onClick={() => onOpen({ kind: "fx", weeks: [], track: "PS", expected: summary.fxPurchasedUsd.PS })}>
          מט״ח PS {money(summary.fxPurchasedUsd.PS, "USD")}
        </button>
        {" · "}
        <button type="button" className="scf-hit scf-hit--label" onClick={() => onOpen({ kind: "fx", weeks: [], track: "IL", expected: summary.fxPurchasedUsd.IL })}>
          IL {money(summary.fxPurchasedUsd.IL, "USD")}
        </button>
      </p>
      <p>
        <button type="button" className="scf-hit scf-hit--label" onClick={() => onOpen({ kind: "turkey", weeks: [], track: "PS", currency: "USD", expected: summary.turkeyOutUsd.PS })}>
          טורקיה PS {money(summary.turkeyOutUsd.PS, "USD")}
        </button>
        {" · "}
        <button type="button" className="scf-hit scf-hit--label" onClick={() => onOpen({ kind: "turkey", weeks: [], track: "IL", currency: "USD", expected: summary.turkeyOutUsd.IL })}>
          IL {money(summary.turkeyOutUsd.IL, "USD")}
        </button>
      </p>
      <p>
        סגירת {summary.closingWeek}:{" "}
        <button type="button" className="scf-hit scf-hit--label" onClick={() => onOpen({ kind: "book", weeks: [summary.closingWeek], bookId: "PS_USD", expected: summary.closing.PS_USD })}>
          PS {money(summary.closing.PS_USD, "USD")}
        </button>
        {" · "}
        <button type="button" className="scf-hit scf-hit--label" onClick={() => onOpen({ kind: "book", weeks: [summary.closingWeek], bookId: "PS_ILS", expected: summary.closing.PS_ILS })}>
          {money(summary.closing.PS_ILS, "ILS")}
        </button>
        {" · IL "}
        <button type="button" className="scf-hit scf-hit--label" onClick={() => onOpen({ kind: "book", weeks: [summary.closingWeek], bookId: "IL_USD", expected: summary.closing.IL_USD })}>
          {money(summary.closing.IL_USD, "USD")}
        </button>
        {" · "}
        <button type="button" className="scf-hit scf-hit--label" onClick={() => onOpen({ kind: "book", weeks: [summary.closingWeek], bookId: "IL_ILS", expected: summary.closing.IL_ILS })}>
          {money(summary.closing.IL_ILS, "ILS")}
        </button>
      </p>
    </section>
  );
}

function FxPurchaseDialog({
  row,
  side,
  ils,
  rate,
  setIls,
  setRate,
  saving,
  onClose,
  onSave,
}: {
  row: SimpleCashFlowSnapshot | null;
  side: Side;
  ils: string;
  rate: string;
  setIls: (value: string) => void;
  setRate: (value: string) => void;
  saving: boolean;
  onClose: () => void;
  onSave: () => void;
}) {
  if (!row) return null;
  const available = side === "IL" ? row.books.IL_ILS.closing : row.books.PS_ILS.closing;
  const bought = side === "IL" ? row.activity.fxIl : row.activity.fxPs;
  const usd = usdFromIls(positive(ils) ?? NaN, positive(rate) ?? NaN);
  const hasHistory = bought.ils > 0 || bought.usd > 0;
  return (
    <div
      className="scf-dialog"
      role="dialog"
      aria-label={`רכישת מט״ח ${side} ${row.week}`}
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
      }}
    >
      <form
        className="scf-fx"
        onSubmit={(event) => {
          event.preventDefault();
          onSave();
        }}
      >
        <h2>רכישת מט״ח {side}</h2>
        <p>שבוע {row.week}</p>
        <p>יתרת שקלים זמינה: {money(available, "ILS")}</p>
        <label>
          סכום שקלים לרכישה
          <input autoFocus inputMode="decimal" value={ils} onChange={(event) => setIls(event.target.value)} disabled={saving} />
        </label>
        <label>
          שער המרה
          <input inputMode="decimal" value={rate} onChange={(event) => setRate(event.target.value)} disabled={saving} />
        </label>
        <p>דולרים מחושבים: {usd == null ? "—" : money(usd, "USD")}</p>
        <p className="scf-fx__history">
          {hasHistory
            ? `רכישות שמורות השבוע: ${money(bought.ils, "ILS")} · ${money(bought.usd, "USD")}`
            : "אין רכישה שמורה בשבוע זה."}
        </p>
        <div className="scf-fx__actions">
          <button type="submit" className="scf-btn scf-btn--save" disabled={saving}>
            שמור
          </button>
          <button type="button" className="scf-btn" onClick={onClose} disabled={saving}>
            סגור
          </button>
        </div>
      </form>
    </div>
  );
}

function EditorDialog({
  row,
  side,
  form,
  setForm,
  saving,
  onClose,
  onSave,
}: {
  row: SimpleCashFlowSnapshot | null;
  side: Side;
  form: FormState;
  setForm: (next: FormState) => void;
  saving: boolean;
  onClose: () => void;
  onSave: () => void;
}) {
  if (!row) return null;
  const preview = usdFromIls(positive(form.fxIls) ?? NaN, positive(form.fxRate) ?? NaN);
  return (
    <div className="scf-dialog" role="dialog" aria-label={`תנועות ${side} ${row.week}`}>
      <button type="button" className="scf-btn" onClick={onClose}>
        סגירה
      </button>
      <MovementCard
        title={`תנועות ${side} · ${row.week}`}
        tone={side === "PS" ? "ps" : "il"}
        form={form}
        setForm={setForm}
        preview={preview}
        purchased={side === "PS" ? row.fxPurchasedUsd.PS : row.fxPurchasedUsd.IL}
        showCashOut={side === "PS"}
        showBank={side === "PS"}
        disabled={saving}
        onSave={onSave}
      />
    </div>
  );
}

function MovementCard({
  title,
  tone,
  form,
  setForm,
  preview,
  purchased,
  showCashOut,
  showBank,
  disabled,
  onSave,
  onOpen,
}: {
  title: string;
  tone: "ps" | "il";
  form: FormState;
  setForm: (next: FormState) => void;
  preview: number | null;
  purchased: number;
  showCashOut?: boolean;
  showBank?: boolean;
  disabled: boolean;
  onSave: () => void;
  onOpen?: (field: string) => void;
}) {
  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm({ ...form, [key]: value });
  }
  return (
    <article className={`scf-card scf-card--${tone}`}>
      <h2>{title}</h2>
      <div className="scf-grid">
        {showCashOut ? (
          <>
            <Field label="דולר שיצא מקופת PS" value={form.cashOutUsd} onChange={(v) => set("cashOutUsd", v)} onOpen={onOpen ? () => onOpen("cashUsd") : undefined} />
            <Field label="שקל שיצא מקופת PS" value={form.cashOutIls} onChange={(v) => set("cashOutIls", v)} onOpen={onOpen ? () => onOpen("cashIls") : undefined} />
          </>
        ) : null}
        <Field label="שקלים לרכישת מט״ח" value={form.fxIls} onChange={(v) => set("fxIls", v)} onOpen={onOpen ? () => onOpen("fx") : undefined} />
        <Field label="שער רכישת מט״ח" value={form.fxRate} onChange={(v) => set("fxRate", v)} />
        <Field label="סכום עמלה" value={form.commissionAmount} onChange={(v) => set("commissionAmount", v)} onOpen={onOpen ? () => onOpen("commission") : undefined} />
        <div className="scf-field">
          <label>מטבע וכיוון העמלה</label>
          <div className="scf-nav">
            <select
              aria-label="מטבע עמלה"
              value={form.commissionCurrency}
              onChange={(e) => set("commissionCurrency", e.target.value === "USD" ? "USD" : "ILS")}
            >
              <option value="ILS">שקל</option>
              <option value="USD">דולר</option>
            </select>
            <select
              aria-label="כיוון עמלה"
              value={form.commissionDirection}
              onChange={(e) => set("commissionDirection", e.target.value === "IN" ? "IN" : "OUT")}
            >
              <option value="OUT">שולמה</option>
              <option value="IN">התקבלה</option>
            </select>
          </div>
        </div>
        <Field label="העברה לטורקיה בדולר" value={form.turkeyUsd} onChange={(v) => set("turkeyUsd", v)} onOpen={onOpen ? () => onOpen("turkey") : undefined} />
        {showBank ? (
          <Field label="העברה לבנק בשקלים" value={form.bankIls} onChange={(v) => set("bankIls", v)} onOpen={onOpen ? () => onOpen("bank") : undefined} />
        ) : null}
      </div>
      <p>
        {onOpen ? (
          <button type="button" className="scf-hit scf-hit--label" onClick={() => onOpen("fx")}>
            דולר שנרכש השבוע: {money(purchased, "USD")}
          </button>
        ) : (
          <span>דולר שנרכש השבוע: {money(purchased, "USD")}</span>
        )}
      </p>
      {preview != null ? <p>דולר לפי הסכום והשער: {money(preview, "USD")}</p> : null}
      <button type="button" className="scf-btn scf-btn--save" disabled={disabled} onClick={onSave}>
        שמירה
      </button>
    </article>
  );
}

function Field({
  label,
  value,
  onChange,
  onOpen,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onOpen?: () => void;
}) {
  return (
    <div className="scf-field">
      {onOpen ? (
        <button type="button" className="scf-hit scf-hit--label" onClick={onOpen}>
          {label}
        </button>
      ) : (
        <label>{label}</label>
      )}
      <input inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function BalanceCard({ id, rollup, onOpen }: { id: BookId; rollup: BookRollup | undefined; onOpen: () => void }) {
  const currency = id.endsWith("USD") ? "USD" : "ILS";
  return (
    <article className="scf-balance">
      <button type="button" className="scf-hit" onClick={onOpen}>
        <h2>{BOOK_LABEL[id]}</h2>
        <strong>{money(rollup?.closing ?? 0, currency)}</strong>
      </button>
      <small>
        פתיחה {money(rollup?.opening ?? 0, currency)} · נכנס {money(rollup?.incoming ?? 0, currency)} · יוצא{" "}
        {money(rollup?.outgoing ?? 0, currency)}
      </small>
    </article>
  );
}

function saveExpense(
  data: SimpleCashFlowSnapshot,
  currency: "USD" | "ILS",
  amount: number,
  paymentMethod: "CASH" | "BANK_TRANSFER",
  notes: string,
  expectedRevision: string,
) {
  return saveSimpleCashMovementAction({
    week: data.week,
    expectedRevision,
    amount,
    currency,
    paymentMethod,
    notes,
    dateYmd: data.weekStartYmd,
  });
}

function weekOptions(selected: string): string[] {
  const selectedN = parseAhWeekNumber(selected) ?? 1;
  const activeN = parseAhWeekNumber(ACTIVE_WORK_WEEK_CODE) ?? 1;
  const last = Math.max(selectedN, activeN) + 8;
  const codes: string[] = [];
  for (let n = 1; n <= last; n += 1) codes.push(toAhWeekCode(n));
  return codes;
}

function positive(raw: string): number | null {
  const n = Number(raw.replace(",", ".").trim());
  if (!Number.isFinite(n) || n <= 0) return null;
  return n;
}

function money(n: number, currency: "USD" | "ILS"): string {
  const formatted = new Intl.NumberFormat("he-IL", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n);
  return currency === "USD" ? `$${formatted}` : `₪${formatted}`;
}

function pair(value: { ils: number; usd: number } | undefined): string {
  return `${money(value?.ils ?? 0, "ILS")} · ${money(value?.usd ?? 0, "USD")}`;
}

function weekYear(code: string): number | null {
  const range = getAhWeekRange(code);
  if (!range) return null;
  return Number(range.from.slice(0, 4));
}

function yearOptions(selected: string): number[] {
  const max = Math.max(parseAhWeekNumber(selected) ?? 1, parseAhWeekNumber(ACTIVE_WORK_WEEK_CODE) ?? 1) + 8;
  const years = new Set<number>();
  for (let n = 1; n <= max; n += 1) {
    const year = weekYear(toAhWeekCode(n));
    if (year) years.add(year);
  }
  return [...years];
}

function classicDrill(row: SimpleCashFlowSnapshot, key: string): DrillStackItem | null {
  const weeks = [row.week];
  if (key === "week" || key === "date") return { mode: "week", week: row.week };
  if (key === "orders") return { mode: "detail", kind: "orders", weeks, expected: row.ordersUsd };
  if (key === "usd") return { mode: "detail", kind: "receivedUsd", weeks, expected: row.receipts.receivedUsd };
  if (key === "ils") return { mode: "detail", kind: "receivedIls", weeks, expectedIls: row.receipts.receivedCashIls };
  if (key === "trUsd") return { mode: "detail", kind: "transfer", weeks, currency: "USD", expected: row.receipts.transfer.usd };
  if (key === "trIls") return { mode: "detail", kind: "transfer", weeks, currency: "ILS", expectedIls: row.receipts.transfer.ils };
  if (key === "crUsd") return { mode: "detail", kind: "credit", weeks, currency: "USD", expected: row.receipts.credit.usd };
  if (key === "crIls") return { mode: "detail", kind: "credit", weeks, currency: "ILS", expectedIls: row.receipts.credit.ils };
  if (key === "ckUsd") return { mode: "detail", kind: "checks", weeks, currency: "USD", expected: row.receipts.checks.usd };
  if (key === "ckIls") return { mode: "detail", kind: "checks", weeks, currency: "ILS", expectedIls: row.receipts.checks.ils };
  if (key === "psUsd") return { mode: "detail", kind: "cashOut", weeks, track: "PS", currency: "USD", expected: row.activity.psUsdOut };
  if (key === "psIls") return { mode: "detail", kind: "cashOut", weeks, track: "PS", currency: "ILS", expected: row.activity.psIlsOut };
  if (key === "psFxIls" || key === "psFxUsd" || key === "psRate") {
    return { mode: "detail", kind: "fx", weeks, track: "PS", expected: row.fxPurchasedUsd.PS };
  }
  if (key === "psComUsd") return { mode: "detail", kind: "commission", weeks, track: "PS", currency: "USD", expected: row.activity.psCommissionUsd };
  if (key === "psComIls") return { mode: "detail", kind: "commission", weeks, track: "PS", currency: "ILS", expected: row.activity.psCommissionIls };
  if (key === "psTr") return { mode: "detail", kind: "turkey", weeks, track: "PS", currency: "USD", expected: row.activity.turkeyOutUsd.PS };
  if (key === "psBank") return { mode: "detail", kind: "bank", weeks, track: "PS", currency: "ILS", expected: row.activity.bankIls };
  if (key === "ilFxIls" || key === "ilFxUsd" || key === "ilRate") {
    return { mode: "detail", kind: "fx", weeks, track: "IL", expected: row.fxPurchasedUsd.IL };
  }
  if (key === "ilComUsd") return { mode: "detail", kind: "commission", weeks, track: "IL", currency: "USD", expected: row.activity.ilCommissionUsd };
  if (key === "ilComIls") return { mode: "detail", kind: "commission", weeks, track: "IL", currency: "ILS", expected: row.activity.ilCommissionIls };
  if (key === "ilTrUsd") return { mode: "detail", kind: "turkey", weeks, track: "IL", currency: "USD", expected: row.activity.turkeyOutUsd.IL };
  if (key === "ilTrIls") return { mode: "detail", kind: "turkey", weeks, track: "IL", currency: "ILS", expected: row.activity.turkeyOutIls.IL };
  if (key === "bPsUsd") return { mode: "detail", kind: "book", weeks, bookId: "PS_USD", opening: row.books.PS_USD.opening, expected: row.books.PS_USD.closing };
  if (key === "bPsIls") return { mode: "detail", kind: "book", weeks, bookId: "PS_ILS", opening: row.books.PS_ILS.opening, expected: row.books.PS_ILS.closing };
  if (key === "bIlUsd") return { mode: "detail", kind: "book", weeks, bookId: "IL_USD", opening: row.books.IL_USD.opening, expected: row.books.IL_USD.closing };
  if (key === "bIlIls") return { mode: "detail", kind: "book", weeks, bookId: "IL_ILS", opening: row.books.IL_ILS.opening, expected: row.books.IL_ILS.closing };
  if (key === "turkeyDue" && row.turkeyObligationUsd != null) {
    return { mode: "detail", kind: "turkeyObligation", weeks, expected: row.turkeyObligationUsd };
  }
  return null;
}

export default CashflowControlScreen;
