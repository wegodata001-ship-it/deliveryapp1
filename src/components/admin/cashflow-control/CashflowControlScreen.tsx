"use client";

import { useEffect, useMemo, useState } from "react";
import type { CashFlowCapabilities } from "@/app/admin/cash-flow/types";
import {
  loadSimpleCashFlowRangeAction,
  saveSimpleCashMovementAction,
  saveSimpleFxAction,
  saveSimpleTurkeyAction,
  type SimpleCashFlowRange,
  type SimpleCashFlowSnapshot,
} from "@/app/admin/cash-flow/simple-cash-flow-action";
import { usdFromIls, type BookId, type BookRollup, type PeriodSummary } from "@/lib/flow-control/simple-cash-flow";
import { CashflowClassicTable, type ClassicGroup } from "@/components/admin/cashflow-control/CashflowClassicTable";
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
  const [view, setView] = useState<"regular" | "classic">("regular");
  const [group, setGroup] = useState<ClassicGroup>("summary");
  const [range, setRange] = useState<SimpleCashFlowRange | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadToken, setReloadToken] = useState(0);
  const [message, setMessage] = useState("");
  const [messageError, setMessageError] = useState(false);
  const [saving, setSaving] = useState<Side | null>(null);
  const [ps, setPs] = useState<FormState>(EMPTY_FORM);
  const [il, setIl] = useState<FormState>(EMPTY_FORM);
  const [editor, setEditor] = useState<{ week: string; side: Side } | null>(null);
  const [editorForm, setEditorForm] = useState<FormState>(EMPTY_FORM);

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

  function changeTo(code: string) {
    const from = parseAhWeekNumber(fromWeek);
    const to = parseAhWeekNumber(code);
    if (from == null || to == null) return;
    setToWeek(code);
    if (to < from) setFromWeek(code);
  }

  async function saveSide(side: Side, target = data, form = side === "PS" ? ps : il) {
    if (!target) return;
    const writes: Array<(revision: string) => Promise<{ ok: boolean; error?: string; revision?: string }>> = [];
    let revision = target.revision;
    const fxIls = positive(form.fxIls);
    const fxRate = positive(form.fxRate);
    if ((form.fxIls.trim() || form.fxRate.trim()) && (fxIls == null || fxRate == null)) {
      setMessage("רכישת מט\"ח דורשת סכום שקלים ושער גדולים מאפס");
      setMessageError(true);
      return;
    }
    if (fxIls != null && fxRate != null) {
      if (!caps.canManageFlow) {
        setMessage("אין הרשאה לשמור רכישת מט\"ח");
        setMessageError(true);
        return;
      }
      const available = side === "IL" ? target.books.IL_ILS.closing : target.books.PS_ILS.closing;
      if (fxIls > available + 0.001) {
        setMessage("רכישת המט\"ח גדולה מיתרת השקלים של אותו ספר");
        setMessageError(true);
        return;
      }
      writes.push((expectedRevision) =>
        saveSimpleFxAction({ week: target.week, track: side, ilsAmount: fxIls, rate: fxRate, expectedRevision }),
      );
    }
    const turkey = positive(form.turkeyUsd);
    if (form.turkeyUsd.trim() && turkey == null) {
      setMessage("סכום ההעברה לטורקיה צריך להיות גדול מאפס");
      setMessageError(true);
      return;
    }
    if (turkey != null) {
      if (!caps.canManageFlow) {
        setMessage("אין הרשאה לשמור העברה לטורקיה");
        setMessageError(true);
        return;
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
        return;
      }
      if ((cashUsd != null || cashIls != null) && !caps.canExpenseCreate) {
        setMessage("אין הרשאה לשמור יציאה מקופה");
        setMessageError(true);
        return;
      }
      if (cashUsd != null) writes.push((expectedRevision) => saveExpense(target, "USD", cashUsd, "CASH", "SCF|PS_CASH_OUT", expectedRevision));
      if (cashIls != null) writes.push((expectedRevision) => saveExpense(target, "ILS", cashIls, "CASH", "SCF|PS_CASH_OUT", expectedRevision));
    }
    const commission = positive(form.commissionAmount);
    if (form.commissionAmount.trim() && commission == null) {
      setMessage("סכום העמלה צריך להיות גדול מאפס");
      setMessageError(true);
      return;
    }
    if (commission != null) {
      if (!caps.canExpenseCreate) {
        setMessage("אין הרשאה לשמור עמלה");
        setMessageError(true);
        return;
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
      return;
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
      return;
    }
    setMessage("התנועות נשמרו");
    setMessageError(false);
    setReloadToken((n) => n + 1);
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
          <div className="scf-view" role="tablist" aria-label="תצוגה">
            <button type="button" className={view === "regular" ? "scf-btn scf-btn--on" : "scf-btn"} onClick={() => setView("regular")}>
              רגילה
            </button>
            <button type="button" className={view === "classic" ? "scf-btn scf-btn--on" : "scf-btn"} onClick={() => setView("classic")}>
              טבלה קלאסית
            </button>
          </div>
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

      {range && !loading && !singleWeek ? <PeriodStrip summary={range.summary} /> : null}
      {view === "classic" && range && !loading ? (
        <CashflowClassicTable
          weeks={range.weeks}
          group={group}
          onGroup={setGroup}
          onEdit={(week, side) => {
            setEditor({ week, side });
            setEditorForm(EMPTY_FORM);
            setMessage("");
          }}
        />
      ) : null}
      {view === "regular" ? (
      <>
      {!singleWeek && data ? <p className="scf-focus">הכרטיסים מציגים את שבוע הסגירה {data.week}</p> : null}
      <section className="scf-receipts" aria-label="תקבולים אוטומטיים">
        <article className="scf-receipt scf-receipt--orders">
          <h2>סה&quot;כ הזמנות</h2>
          <p className="scf-amount">{money(data?.ordersUsd ?? 0, "USD")}</p>
        </article>
        <article className="scf-receipt scf-receipt--usd">
          <h2>התקבל בדולר</h2>
          <p className="scf-amount">{money(data?.receipts.receivedUsd ?? 0, "USD")}</p>
        </article>
        <article className="scf-receipt scf-receipt--ils">
          <h2>התקבל בשקלים</h2>
          <p className="scf-amount">{money(data?.receipts.receivedCashIls ?? 0, "ILS")}</p>
        </article>
        <article className="scf-receipt scf-receipt--mix">
          <h2>אשראי / העברה / צ&apos;קים</h2>
          <div className="scf-lines">
            <span>אשראי: {pair(data?.receipts.credit)}</span>
            <span>העברה: {pair(data?.receipts.transfer)}</span>
            <span>צ&apos;קים: {pair(data?.receipts.checks)}</span>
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
        />
      </section>

      <section className="scf-balances" aria-label="יתרות מחושבות">
        {(["PS_USD", "PS_ILS", "IL_USD", "IL_ILS"] as BookId[]).map((id) => (
          <BalanceCard key={id} id={id} rollup={data?.books[id]} />
        ))}
      </section>
      <p className="scf-note">יתרת סגירה = יתרת פתיחה + נכנס − יוצא. יתרת השבוע הקודם היא פתיחת השבוע הזה.</p>
      {data && data.turkeyUnsourced > 0 ? (
        <p className="scf-note">
          יש העברה לטורקיה בלי מקור PS או IL. היא לא שויכה ליתרה ולא הוצגה כסכום משוער.
        </p>
      ) : null}
      </>
      ) : null}
      {loading ? <p className="scf-note">טוען את השבוע…</p> : null}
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

function PeriodStrip({ summary }: { summary: PeriodSummary }) {
  return (
    <section className="scf-period" aria-label="סיכום הטווח">
      <h2>
        פעילות {summary.weekCount} שבועות · סגירה {summary.closingWeek}
      </h2>
      <p>הזמנות {money(summary.ordersUsd, "USD")}</p>
      <p>
        התקבל {money(summary.receivedUsd, "USD")} · מזומן {money(summary.receivedCashIls, "ILS")}
      </p>
      <p>
        מט״ח PS {money(summary.fxPurchasedUsd.PS, "USD")} · IL {money(summary.fxPurchasedUsd.IL, "USD")}
      </p>
      <p>
        טורקיה PS {money(summary.turkeyOutUsd.PS, "USD")} · IL {money(summary.turkeyOutUsd.IL, "USD")}
      </p>
      <p>
        סגירת {summary.closingWeek}: PS {money(summary.closing.PS_USD, "USD")} · {money(summary.closing.PS_ILS, "ILS")} · IL{" "}
        {money(summary.closing.IL_USD, "USD")} · {money(summary.closing.IL_ILS, "ILS")}
      </p>
    </section>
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
            <Field label="דולר שיצא מקופת PS" value={form.cashOutUsd} onChange={(v) => set("cashOutUsd", v)} />
            <Field label="שקל שיצא מקופת PS" value={form.cashOutIls} onChange={(v) => set("cashOutIls", v)} />
          </>
        ) : null}
        <Field label="שקלים לרכישת מט״ח" value={form.fxIls} onChange={(v) => set("fxIls", v)} />
        <Field label="שער רכישת מט״ח" value={form.fxRate} onChange={(v) => set("fxRate", v)} />
        <Field label="סכום עמלה" value={form.commissionAmount} onChange={(v) => set("commissionAmount", v)} />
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
        <Field label="העברה לטורקיה בדולר" value={form.turkeyUsd} onChange={(v) => set("turkeyUsd", v)} />
        {showBank ? (
          <Field label="העברה לבנק בשקלים" value={form.bankIls} onChange={(v) => set("bankIls", v)} />
        ) : null}
      </div>
      <p>דולר שנרכש השבוע: {money(purchased, "USD")}</p>
      {preview != null ? <p>דולר לפי הסכום והשער: {money(preview, "USD")}</p> : null}
      <button type="button" className="scf-btn scf-btn--save" disabled={disabled} onClick={onSave}>
        שמירה
      </button>
    </article>
  );
}

function Field({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <div className="scf-field">
      <label>{label}</label>
      <input inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function BalanceCard({ id, rollup }: { id: BookId; rollup: BookRollup | undefined }) {
  const currency = id.endsWith("USD") ? "USD" : "ILS";
  return (
    <article className="scf-balance">
      <h2>{BOOK_LABEL[id]}</h2>
      <strong>{money(rollup?.closing ?? 0, currency)}</strong>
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

export default CashflowControlScreen;
