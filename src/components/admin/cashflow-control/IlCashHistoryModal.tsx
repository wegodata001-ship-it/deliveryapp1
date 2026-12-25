"use client";

import { useEffect, useMemo, useState } from "react";
import { AdminFreeWindowFrame } from "@/components/admin/AdminFreeWindowFrame";
import { loadIlCashHistoryAction } from "@/app/admin/cash-flow/il-cash-history-action";
import { isStaleCountryResponse } from "@/lib/country-data-scope";
import type { IlCashCurrency, IlCashHistoryResult } from "@/lib/flow-control/il-cash-history";
import { workEnvironmentLabelHe, type WorkCountryCode } from "@/lib/work-country";
import { parseAhWeekNumber, toAhWeekCode } from "@/lib/weeks/ah-week-nav";
import { ACTIVE_WORK_WEEK_CODE } from "@/lib/active-work-week";
import { getAhWeekRange } from "@/lib/weeks/ah-week";

function money(n: number, currency: IlCashCurrency): string {
  const unit = currency === "USD" ? "$" : "₪";
  return `${unit}${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function tone(n: number): string {
  if (n < -0.005) return "is-debt";
  if (n > 0.005) return "is-credit";
  return "is-balanced";
}

function weekChoices(): string[] {
  const last = Math.max(parseAhWeekNumber(ACTIVE_WORK_WEEK_CODE) ?? 1, 1) + 8;
  const codes: string[] = [];
  for (let n = 1; n <= last; n += 1) codes.push(toAhWeekCode(n));
  return codes;
}

function yearChoices(weeks: string[]): number[] {
  const years = new Set<number>();
  for (const code of weeks) {
    const range = getAhWeekRange(code);
    const year = range ? Number(range.from.slice(0, 4)) : NaN;
    if (Number.isFinite(year)) years.add(year);
  }
  return [...years];
}

export function IlCashHistoryModal({
  open,
  currency,
  workCountry,
  reloadToken,
  canExport,
  initialToWeek = "",
  initialSource = "",
  onClose,
}: {
  open: boolean;
  currency: IlCashCurrency;
  workCountry: WorkCountryCode | null;
  reloadToken: number;
  canExport: boolean;
  initialToWeek?: string;
  initialSource?: string;
  onClose: () => void;
}) {
  const weeks = useMemo(() => weekChoices(), []);
  const years = useMemo(() => yearChoices(weeks), [weeks]);
  const [year, setYear] = useState("");
  const [fromWeek, setFromWeek] = useState("");
  const [toWeek, setToWeek] = useState(initialToWeek);
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [movementType, setMovementType] = useState(initialSource || "ALL");
  const [reference, setReference] = useState("");
  const [data, setData] = useState<IlCashHistoryResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setYear("");
    setFromWeek("");
    setToWeek(initialToWeek);
    setFromDate("");
    setToDate("");
    setMovementType(initialSource || "ALL");
    setReference("");
  }, [open, initialToWeek, initialSource, currency]);

  const filters = useMemo(
    () => ({
      year: year ? Number(year) : null,
      fromWeek: fromWeek || null,
      toWeek: toWeek || null,
      fromDate: fromDate || null,
      toDate: toDate || null,
      movementType,
      reference: reference || null,
    }),
    [year, fromWeek, toWeek, fromDate, toDate, movementType, reference],
  );

  useEffect(() => {
    if (!open) return;
    if (!workCountry) {
      setData(null);
      setError("יש לבחור מדינה תקינה לפני פעולה פיננסית");
      return;
    }
    let cancelled = false;
    const requested = workCountry;
    setLoading(true);
    setError("");
    loadIlCashHistoryAction(requested, currency, filters)
      .then((res) => {
        if (cancelled) return;
        if (isStaleCountryResponse(requested, workCountry)) return;
        if (!res.ok) {
          setData(null);
          setError(res.error);
          return;
        }
        if (res.data.countryCode !== requested) return;
        setData(res.data);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "טעינה נכשלה");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, workCountry, currency, filters, reloadToken]);

  async function download(kind: "excel" | "pdf") {
    if (!workCountry) return;
    const res = await fetch("/api/cash-flow/il-cash-history-export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...filters, kind, currency, workCountry }),
    });
    if (!res.ok) {
      setError("הייצוא נכשל");
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `il-cash-${currency}-${workCountry}.${kind === "excel" ? "xlsx" : "pdf"}`;
    link.click();
    URL.revokeObjectURL(url);
  }

  if (!open) return null;
  const title =
    currency === "USD" ? "פירוט תנועות קופת IL — דולר" : "פירוט תנועות קופת IL — שקל";
  const summary = data?.summary;

  return (
    <div className="scf-history-backdrop" role="presentation">
      <AdminFreeWindowFrame
        title={`${title} — ${workEnvironmentLabelHe(workCountry)}`}
        isTop
        onClose={onClose}
        storageKey={`wego.cashflow.il-cash-history.${currency}.window`}
        panelClassName="scf-history-window"
        bodyClassName="scf-history-window__body"
      >
        <div className="scf-history" dir="rtl">
          <div className="scf-history__toolbar">
            <button type="button" className="scf-btn" disabled={!canExport} onClick={() => void download("excel")}>
              Excel
            </button>
            <button type="button" className="scf-btn" disabled={!canExport} onClick={() => void download("pdf")}>
              PDF
            </button>
          </div>

          {currency === "USD" ? (
            <div className="scf-history__kpis" aria-label="סיכום קופת דולר">
              <div><span>יתרת פתיחה</span><strong className={tone(summary?.opening ?? 0)}>{money(summary?.opening ?? 0, "USD")}</strong></div>
              <div><span>התקבל בבנק בדולר</span><strong>{money(summary?.bankUsd ?? 0, "USD")}</strong></div>
              <div><span>רכישת מט״ח שנכנסה לקופה</span><strong>{money(summary?.fxToCash ?? 0, "USD")}</strong></div>
              <div><span>סה״כ כניסות</span><strong>{money(summary?.incoming ?? 0, "USD")}</strong></div>
              <div><span>סה״כ יציאות</span><strong>{money(summary?.outgoing ?? 0, "USD")}</strong></div>
              <div><span>יתרת דולר סופית</span><strong className={tone(summary?.closing ?? 0)}>{money(summary?.closing ?? 0, "USD")}</strong></div>
            </div>
          ) : (
            <div className="scf-history__kpis" aria-label="סיכום קופת שקל">
              <button type="button" onClick={() => setMovementType("העברות בנקאיות")}><span>העברות בנקאיות</span><strong>{money(summary?.bankIls ?? 0, "ILS")}</strong></button>
              <button type="button" onClick={() => setMovementType("צ'קים")}><span>צ'קים</span><strong>{money(summary?.checksIls ?? 0, "ILS")}</strong></button>
              <button type="button" onClick={() => setMovementType("אשראי")}><span>אשראי</span><strong>{money(summary?.creditIls ?? 0, "ILS")}</strong></button>
              <button type="button" onClick={() => setMovementType("מזומן")}><span>מזומן</span><strong>{money(summary?.cashIls ?? 0, "ILS")}</strong></button>
              <button type="button" onClick={() => setMovementType("העברות מ-PS")}><span>העברות מ-PS ל-IL</span><strong>{money(summary?.fromPs ?? 0, "ILS")}</strong></button>
              <div><span>יתרת פתיחה</span><strong className={tone(summary?.opening ?? 0)}>{money(summary?.opening ?? 0, "ILS")}</strong></div>
              <div><span>סה״כ התקבולים הרלוונטיים</span><strong>{money(summary?.incoming ?? 0, "ILS")}</strong></div>
              <button type="button" onClick={() => setMovementType("רכישות מט״ח")}><span>רכישות מט״ח</span><strong>{money(summary?.fxPurchases ?? 0, "ILS")}</strong></button>
              <div><span>יתר יציאות כספים</span><strong>{money(summary?.otherOut ?? 0, "ILS")}</strong></div>
              <div><span>יתרת שקל סופית</span><strong className={tone(summary?.closing ?? 0)}>{money(summary?.closing ?? 0, "ILS")}</strong></div>
            </div>
          )}

          {summary?.openingNote ? <p className="scf-note">{summary.openingNote}</p> : null}

          <div className="scf-history__filters">
            <label>
              שנה
              <select aria-label="שנה" value={year} onChange={(e) => setYear(e.target.value)}>
                <option value="">הכל</option>
                {years.map((value) => (
                  <option key={value} value={value}>{value}</option>
                ))}
              </select>
            </label>
            <label>
              משבוע
              <select aria-label="משבוע" value={fromWeek} onChange={(e) => setFromWeek(e.target.value)}>
                <option value="">הכל</option>
                {weeks.map((code) => (
                  <option key={code} value={code}>{code}</option>
                ))}
              </select>
            </label>
            <label>
              עד שבוע
              <select aria-label="עד שבוע" value={toWeek} onChange={(e) => setToWeek(e.target.value)}>
                <option value="">הכל</option>
                {weeks.map((code) => (
                  <option key={code} value={code}>{code}</option>
                ))}
              </select>
            </label>
            <label>
              מתאריך
              <input aria-label="מתאריך" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
            </label>
            <label>
              עד תאריך
              <input aria-label="עד תאריך" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
            </label>
            <label>
              סוג תנועה
              <select aria-label="סוג תנועה" value={movementType} onChange={(e) => setMovementType(e.target.value)}>
                <option value="ALL">הכל</option>
                {(data?.movementTypes ?? []).map((type) => (
                  <option key={type} value={type}>{type}</option>
                ))}
                <option value="העברות בנקאיות">העברות בנקאיות</option>
                <option value="צ'קים">צ'קים</option>
                <option value="אשראי">אשראי</option>
                <option value="מזומן">מזומן</option>
                <option value="העברות מ-PS">העברות מ-PS</option>
                <option value="רכישות מט״ח">רכישות מט״ח</option>
              </select>
            </label>
            <label>
              אסמכתא
              <input aria-label="חיפוש לפי אסמכתא" value={reference} onChange={(e) => setReference(e.target.value)} />
            </label>
          </div>

          {error ? <p className="scf-msg scf-msg--error">{error}</p> : null}
          {loading ? <p className="scf-note">טוען תנועות…</p> : null}

          <div className="scf-history__table-wrap">
            <table className="scf-history__table">
              <thead>
                <tr>
                  <th>תאריך ושעה</th>
                  <th>שבוע עבודה</th>
                  <th>סוג תנועה</th>
                  <th>מקור התנועה</th>
                  <th>סכום שנכנס</th>
                  <th>סכום שיצא</th>
                  <th>יתרה מצטברת</th>
                  <th>אסמכתא</th>
                  <th>משתמש מבצע</th>
                </tr>
              </thead>
              <tbody>
                {(data?.rows ?? []).map((row) => (
                  <tr key={row.id}>
                    <td>{row.when || "—"}</td>
                    <td>{row.week}</td>
                    <td>{row.type}</td>
                    <td>{row.source}</td>
                    <td>{row.incoming ? money(row.incoming, currency) : "—"}</td>
                    <td>{row.outgoing ? money(row.outgoing, currency) : "—"}</td>
                    <td className={tone(row.balance)}>{money(row.balance, currency)}</td>
                    <td>{row.reference || "—"}</td>
                    <td>{row.user || "—"}</td>
                  </tr>
                ))}
                {!loading && (data?.rows.length ?? 0) === 0 ? (
                  <tr>
                    <td colSpan={9}>אין תנועות שמורות בסינון הנוכחי</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </div>
      </AdminFreeWindowFrame>
    </div>
  );
}
