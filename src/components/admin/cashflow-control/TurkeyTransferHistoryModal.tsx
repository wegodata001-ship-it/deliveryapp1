"use client";

import { useEffect, useMemo, useState } from "react";
import { AdminFreeWindowFrame } from "@/components/admin/AdminFreeWindowFrame";
import { loadTurkeyTransferHistoryAction } from "@/app/admin/cash-flow/turkey-transfer-history-action";
import { isStaleCountryResponse } from "@/lib/country-data-scope";
import type {
  TurkeyHistoryResult,
  TurkeyHistoryRow,
  TurkeyHistorySourceFilter,
} from "@/lib/flow-control/turkey-transfer-history";
import { workEnvironmentLabelHe, type WorkCountryCode } from "@/lib/work-country";
import { parseAhWeekNumber, toAhWeekCode } from "@/lib/weeks/ah-week-nav";
import { ACTIVE_WORK_WEEK_CODE } from "@/lib/active-work-week";
import { getAhWeekRange } from "@/lib/weeks/ah-week";

function money(n: number): string {
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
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

export function TurkeyTransferHistoryModal({
  open,
  workCountry,
  reloadToken,
  canExport,
  initialSource = "ALL",
  initialFromWeek = "",
  initialToWeek = "",
  onClose,
}: {
  open: boolean;
  workCountry: WorkCountryCode | null;
  reloadToken: number;
  canExport: boolean;
  initialSource?: TurkeyHistorySourceFilter;
  initialFromWeek?: string;
  initialToWeek?: string;
  onClose: () => void;
}) {
  const weeks = useMemo(() => weekChoices(), []);
  const years = useMemo(() => yearChoices(weeks), [weeks]);
  const [year, setYear] = useState("");
  const [fromWeek, setFromWeek] = useState(initialFromWeek);
  const [toWeek, setToWeek] = useState(initialToWeek);
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [source, setSource] = useState<TurkeyHistorySourceFilter>(initialSource);
  const [data, setData] = useState<TurkeyHistoryResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setYear("");
    setFromWeek(initialFromWeek);
    setToWeek(initialToWeek);
    setFromDate("");
    setToDate("");
    setSource(initialSource);
    setSelectedId(null);
  }, [open, initialSource, initialFromWeek, initialToWeek]);

  const filters = useMemo(
    () => ({
      year: year ? Number(year) : null,
      fromWeek: fromWeek || null,
      toWeek: toWeek || null,
      fromDate: fromDate || null,
      toDate: toDate || null,
      source,
    }),
    [year, fromWeek, toWeek, fromDate, toDate, source],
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
    loadTurkeyTransferHistoryAction(requested, filters)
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
  }, [open, workCountry, filters, reloadToken]);

  const selected = data?.rows.find((row) => row.id === selectedId) ?? null;

  async function download(kind: "excel" | "pdf") {
    if (!workCountry) return;
    const res = await fetch("/api/cash-flow/turkey-transfer-history-export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...filters, kind, workCountry }),
    });
    if (!res.ok) {
      setError("הייצוא נכשל");
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `turkey-transfers-${workCountry}.${kind === "excel" ? "xlsx" : "pdf"}`;
    link.click();
    URL.revokeObjectURL(url);
  }

  if (!open) return null;

  return (
    <div className="scf-history-backdrop" role="presentation">
      <AdminFreeWindowFrame
        title={`היסטוריית העברות לטורקיה — ${workEnvironmentLabelHe(workCountry)}`}
        isTop
        onClose={onClose}
        storageKey="wego.cashflow.turkey-transfer-history.window"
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

          <div className="scf-history__kpis" aria-label="סיכום העברות">
            <div><span>סה״כ העברות IL</span><strong>{money(data?.kpis.ilUsd ?? 0)}</strong></div>
            <div><span>סה״כ העברות PS</span><strong>{money(data?.kpis.psUsd ?? 0)}</strong></div>
            <div><span>סה״כ הועבר לטורקיה</span><strong>{money(data?.kpis.totalUsd ?? 0)}</strong></div>
            <div><span>מספר העברות שבוצעו</span><strong>{data?.kpis.transferCount ?? 0}</strong></div>
          </div>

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
              מקור
              <select aria-label="מקור העברה" value={source} onChange={(e) => setSource(e.target.value as TurkeyHistorySourceFilter)}>
                <option value="ALL">הכל</option>
                <option value="IL">IL</option>
                <option value="PS">PS</option>
              </select>
            </label>
          </div>

          {error ? <p className="scf-msg scf-msg--error">{error}</p> : null}
          {loading ? <p className="scf-note">טוען העברות…</p> : null}

          <div className="scf-history__table-wrap">
            <table className="scf-history__table">
              <thead>
                <tr>
                  <th>מספר העברה</th>
                  <th>תאריך ושעה</th>
                  <th>שבוע</th>
                  <th>מדינה</th>
                  <th>מקור</th>
                  <th>דולר מהקופה</th>
                  <th>דולר ממט״ח</th>
                  <th>עמלה</th>
                  <th>סה״כ $</th>
                  <th>משתמש</th>
                  <th>הערות</th>
                </tr>
              </thead>
              <tbody>
                {(data?.rows ?? []).map((row) => (
                  <HistoryRow
                    key={row.id}
                    row={row}
                    selected={row.id === selectedId}
                    onSelect={() => setSelectedId(row.id === selectedId ? null : row.id)}
                  />
                ))}
                {!loading && (data?.rows.length ?? 0) === 0 ? (
                  <tr>
                    <td colSpan={11}>אין העברות שמורות בסינון הנוכחי</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>

          {selected ? (
            <section className="scf-history__detail" aria-label="פירוט העברה">
              <h3>{selected.kind === "WEEKLY_SUMMARY" ? "סיכום היסטורי" : `פירוט ${selected.transferNumber}`}</h3>
              <p>שבוע {selected.weekCode} · {selected.countryLabel} · מקור {selected.sourceLabel}</p>
              <ul>
                <li>דולר מהקופה: {money(selected.components.fromUsd)}</li>
                <li>דולר מרכישת מט״ח: {money(selected.components.assignedFxUsd)}</li>
                <li>
                  {selected.components.commissionDeducted ? "עמלה שנוכתה" : "עמלה שנכללה"}:{" "}
                  {money(selected.components.assignedCommissionUsd)}
                </li>
                <li>סה״כ שהועבר: {money(selected.totalUsd)}</li>
                <li>משתמש: {selected.createdByName}</li>
                <li>הערות: {selected.notes || "—"}</li>
                <li>אסמכתא: {selected.reference || "—"}</li>
                {selected.components.assignedFxIds.length ? (
                  <li>רכישות מט״ח שנכללו: {selected.components.assignedFxIds.join(", ")}</li>
                ) : null}
              </ul>
            </section>
          ) : null}
        </div>
      </AdminFreeWindowFrame>
    </div>
  );
}

function HistoryRow({
  row,
  selected,
  onSelect,
}: {
  row: TurkeyHistoryRow;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <tr className={selected ? "is-selected" : undefined} onClick={onSelect}>
      <td>{row.transferNumber}</td>
      <td>{row.transferredAtDisplay}</td>
      <td>{row.weekCode}</td>
      <td>{row.countryLabel}</td>
      <td>{row.sourceLabel}</td>
      <td>{money(row.fromUsd)}</td>
      <td>{money(row.assignedFxUsd)}</td>
      <td>{money(row.assignedCommissionUsd)}</td>
      <td>{money(row.totalUsd)}</td>
      <td>{row.createdByName}</td>
      <td>{[row.notes, row.reference].filter(Boolean).join(" · ") || "—"}</td>
    </tr>
  );
}
