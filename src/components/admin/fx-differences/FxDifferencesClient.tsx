"use client";

import { useMemo, useState } from "react";
import {
  loadFxDifferenceReportAction,
  type FxDifferenceCustomerOption,
  type FxDifferenceReportPayload,
} from "@/app/admin/fx-differences/actions";
import { fxDifferenceDefaultDateRange, type FxDifferenceReportFilters } from "@/lib/fx-difference-report";
import { fxDifferenceTone } from "@/lib/payment-fx-difference";
import { parseAhWeekNumber, toAhWeekCode } from "@/lib/weeks/ah-week-nav";
import "./fx-differences.css";
import { useAdminGlobal } from "@/components/admin/AdminGlobalContext";
import { workCountryFromOrderSourceCountry } from "@/lib/work-country";

function money(n: number, currency: "USD" | "ILS"): string {
  const formatted = new Intl.NumberFormat("he-IL", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n);
  return currency === "USD" ? `$${formatted}` : `₪${formatted}`;
}

function weekOptions(selected: string): string[] {
  const max = Math.max(parseAhWeekNumber(selected) ?? 1, 1) + 8;
  const codes: string[] = [];
  for (let n = 1; n <= max; n += 1) codes.push(toAhWeekCode(n));
  return codes;
}

export function FxDifferencesClient({
  initialWeek,
  initialFilters,
  initialReport,
  initialError,
  customers,
}: {
  initialWeek: string;
  initialFilters: FxDifferenceReportFilters;
  initialReport: FxDifferenceReportPayload | null;
  initialError: string;
  customers: FxDifferenceCustomerOption[];
}) {
  const { globalCountry } = useAdminGlobal();
  const workCountry = workCountryFromOrderSourceCountry(globalCountry);
  const [filters, setFilters] = useState<FxDifferenceReportFilters>({ ...initialFilters, workCountry });
  const [report, setReport] = useState<FxDifferenceReportPayload | null>(initialReport);
  const [error, setError] = useState(initialError);
  const [loading, setLoading] = useState(false);
  const [customerQuery, setCustomerQuery] = useState("");
  const weeks = useMemo(() => weekOptions(initialWeek), [initialWeek]);
  const visibleCustomers = useMemo(() => {
    const q = customerQuery.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter((customer) => customer.label.toLowerCase().includes(q));
  }, [customerQuery, customers]);

  async function apply(next: FxDifferenceReportFilters) {
    setFilters(next);
    setLoading(true);
    setError("");
    const loaded = await loadFxDifferenceReportAction({ ...next, workCountry });
    setLoading(false);
    if (!loaded.ok) {
      setReport(null);
      setError(loaded.error);
      return;
    }
    setReport(loaded.data);
  }

  function changeWeek(key: "weekFrom" | "weekTo", value: string) {
    const next = { ...filters, [key]: value };
    const range = fxDifferenceDefaultDateRange(next.weekFrom, next.weekTo || next.weekFrom);
    if (key === "weekFrom") next.dateFrom = range.dateFrom;
    if (key === "weekTo" || key === "weekFrom") next.dateTo = range.dateTo;
    void apply(next);
  }

  async function download(kind: "excel" | "pdf") {
    const res = await fetch("/api/fx-differences/export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...filters, workCountry, kind }),
    });
    if (!res.ok) {
      const payload = (await res.json().catch(() => null)) as { error?: string } | null;
      setError(payload?.error || "הייצוא נכשל");
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `fx-differences.${kind === "excel" ? "xlsx" : "pdf"}`;
    link.click();
    URL.revokeObjectURL(url);
  }

  const summary = report?.summary;
  const positiveTone = fxDifferenceTone(summary?.positiveIls ?? 0);
  const negativeTone = fxDifferenceTone(summary?.negativeIls ?? 0);
  const netTone = fxDifferenceTone(summary?.netIls ?? 0);

  return (
    <div className="fxd" dir="rtl" aria-label="הפרשי שער מט״ח">
      <header className="fxd-top">
        <h1>הפרשי שער מט״ח</h1>
        <div className="fxd-actions">
          <button type="button" className="fxd-btn" disabled={!report?.canExport} onClick={() => download("excel")}>
            Excel
          </button>
          <button type="button" className="fxd-btn" disabled={!report?.canExport} onClick={() => download("pdf")}>
            PDF
          </button>
        </div>
      </header>

      <section className="fxd-filters" aria-label="סינון">
        <label>
          משבוע
          <select value={filters.weekFrom ?? ""} onChange={(e) => changeWeek("weekFrom", e.target.value)}>
            <option value="">הכל</option>
            {weeks.map((week) => (
              <option key={week} value={week}>
                {week}
              </option>
            ))}
          </select>
        </label>
        <label>
          עד שבוע
          <select value={filters.weekTo ?? ""} onChange={(e) => changeWeek("weekTo", e.target.value)}>
            <option value="">הכל</option>
            {weeks.map((week) => (
              <option key={week} value={week}>
                {week}
              </option>
            ))}
          </select>
        </label>
        <label>
          מתאריך
          <input
            type="date"
            value={filters.dateFrom ?? ""}
            onChange={(e) => void apply({ ...filters, dateFrom: e.target.value })}
          />
        </label>
        <label>
          עד תאריך
          <input
            type="date"
            value={filters.dateTo ?? ""}
            onChange={(e) => void apply({ ...filters, dateTo: e.target.value })}
          />
        </label>
        <label>
          חיפוש לקוח
          <input value={customerQuery} onChange={(e) => setCustomerQuery(e.target.value)} placeholder="שם או קוד" />
        </label>
        <label>
          לקוח
          <select
            value={filters.customerId ?? ""}
            onChange={(e) => void apply({ ...filters, customerId: e.target.value })}
          >
            <option value="">כל הלקוחות</option>
            {visibleCustomers.map((customer) => (
              <option key={customer.id} value={customer.id}>
                {customer.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          קליטת תשלום
          <input
            value={filters.paymentQuery ?? ""}
            onChange={(e) => void apply({ ...filters, paymentQuery: e.target.value })}
            placeholder="TR-P-000011"
          />
        </label>
        <label>
          הזמנה
          <input
            value={filters.orderQuery ?? ""}
            onChange={(e) => void apply({ ...filters, orderQuery: e.target.value })}
            placeholder="TR-154-0006"
          />
        </label>
        <label>
          רכישת מט״ח
          <input
            value={filters.purchaseQuery ?? ""}
            onChange={(e) => void apply({ ...filters, purchaseQuery: e.target.value })}
            placeholder="fx-"
          />
        </label>
      </section>

      {error ? (
        <p className="fxd-msg fxd-msg--error" role="status">
          {error}
        </p>
      ) : null}
      {loading ? <p className="fxd-note">טוען הפרשי שער…</p> : null}
      {report?.linkingNote ? <p className="fxd-note">{report.linkingNote}</p> : null}

      <section className="fxd-cards" aria-label="סיכום הפרשי שער">
        <article className="fxd-card">
          <span>סה״כ הפרשי שער חיוביים</span>
          <strong className={`is-${positiveTone}`}>{summary ? money(summary.positiveIls, "ILS") : "—"}</strong>
          <small>{summary ? money(summary.positiveUsd, "USD") : ""}</small>
        </article>
        <article className="fxd-card">
          <span>סה״כ הפרשי שער שליליים</span>
          <strong className={`is-${negativeTone}`}>{summary ? money(summary.negativeIls, "ILS") : "—"}</strong>
          <small>{summary ? money(summary.negativeUsd, "USD") : ""}</small>
        </article>
        <article className="fxd-card">
          <span>הפרש נטו בשקלים</span>
          <strong className={`is-${netTone}`}>{summary ? money(summary.netIls, "ILS") : "—"}</strong>
        </article>
        <article className="fxd-card">
          <span>הפרש נטו בדולרים</span>
          <strong className={`is-${netTone}`}>{summary ? money(summary.netUsd, "USD") : "—"}</strong>
        </article>
      </section>

      <section className="fxd-table-wrap" aria-label="פירוט הפרשי שער">
        <table className="fxd-table">
          <thead>
            <tr>
              <th>תאריך רכישה</th>
              <th>שבוע</th>
              <th>מדינה</th>
              <th>קופה</th>
              <th>לקוח</th>
              <th>הזמנה</th>
              <th>קליטת תשלום</th>
              <th>רכישת מט״ח</th>
              <th>שקלים ששויכו</th>
              <th>שער קליטה</th>
              <th>שער רכישה</th>
              <th>דולר לפי שער קליטה</th>
              <th>דולר שנרכש</th>
              <th>הפרש שער</th>
              <th>רווח/הפסד ₪</th>
              <th>רווח/הפסד $</th>
            </tr>
          </thead>
          <tbody>
            {(report?.rows ?? []).map((row) => {
              const tone = fxDifferenceTone(row.differenceIls);
              return (
                <tr key={row.id}>
                  <td>{row.purchaseDateYmd || "—"}</td>
                  <td>{row.weekCode || "—"}</td>
                  <td>{row.countryCode}</td>
                  <td>{row.track}</td>
                  <td>
                    {row.customerName}
                    {row.customerCode ? ` · ${row.customerCode}` : ""}
                  </td>
                  <td>{row.orderNumber || "—"}</td>
                  <td>{row.paymentCode || "—"}</td>
                  <td>{row.purchaseId}</td>
                  <td>{row.allocatedIls.toFixed(2)}</td>
                  <td>{row.paymentRate.toFixed(4)}</td>
                  <td>{row.purchaseRate.toFixed(4)}</td>
                  <td>{row.referenceUsd.toFixed(2)}</td>
                  <td>{row.purchasedUsd.toFixed(2)}</td>
                  <td>{row.rateDiff.toFixed(4)}</td>
                  <td className={`is-${tone}`}>{money(row.differenceIls, "ILS")}</td>
                  <td className={`is-${tone}`}>{money(row.differenceUsd, "USD")}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!loading && (report?.rows.length ?? 0) === 0 ? <p className="fxd-note">אין הפרשי שער בטווח שנבחר.</p> : null}
      </section>

      {(report?.missing.length ?? 0) > 0 ? (
        <section className="fxd-table-wrap" aria-label="רכישות עם מידע חסר">
          <p className="fxd-note">רכישות שלא ניתן לחשב עליהן הפרש מלא, בלי המצאת שער או שיוך:</p>
          <table className="fxd-table">
            <thead>
              <tr>
                <th>שבוע</th>
                <th>קופה</th>
                <th>רכישת מט״ח</th>
                <th>שקלים</th>
                <th>סיבה</th>
              </tr>
            </thead>
            <tbody>
              {(report?.missing ?? []).map((row, index) => (
                <tr key={`${row.purchaseId}-${index}`}>
                  <td>{row.weekCode}</td>
                  <td>{row.track}</td>
                  <td>{row.purchaseId}</td>
                  <td>{row.allocatedIls.toFixed(2)}</td>
                  <td>{row.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}
    </div>
  );
}
