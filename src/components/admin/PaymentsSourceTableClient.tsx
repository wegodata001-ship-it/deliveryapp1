"use client";

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { usePaymentMethodCatalog } from "@/components/admin/PaymentMethodCatalogProvider";
import {
  exportPaymentsSourceAction,
  getPaymentCaptureAllocationsAction,
  getPaymentSourcePreviewAction,
  listPaymentsSourceTableAction,
  type PaymentsSourceListPayload,
} from "@/app/admin/source-tables/payments-actions";
import {
  type PaymentCaptureAllocationRow,
  type PaymentsSourcePreview,
} from "@/lib/payments-source-shared";
import {
  formatPaymentsListMixedMoney,
  formatPaymentsListMoney,
} from "@/lib/payments-source-breakdown";
import {
  formatPaymentsCollectionAmount,
  paymentsCollectionCardFilter,
  paymentsCollectionMethodRows,
  type PaymentsCollectionCardId,
} from "@/lib/payments-collection-summary";
import { useAdminGlobal } from "@/components/admin/AdminGlobalContext";
import { useAdminWindows } from "@/components/admin/AdminWindowProvider";
import { workCountryFromOrderSourceCountry } from "@/lib/work-country";
import { WORK_WEEK_CODES_SORTED } from "@/lib/work-week";
import { TableEmpty, TableError, TableSkeleton } from "@/components/ui/data-table";
import { prefetchPaymentEntryClient } from "@/lib/payment-entry-client";
import {
  BadgeDollarSign,
  Banknote,
  CreditCard,
  DollarSign,
  FileSpreadsheet,
  FileText,
  Landmark,
  Receipt,
  Search,
  Wallet,
} from "lucide-react";

const PAGE_LIMIT = 25;
const SEARCH_DEBOUNCE_MS = 350;
const PREVIEW_DEBOUNCE_MS = 280;
const AMOUNT_HIGHLIGHT = 1000;

type AdvancedFilters = {
  paymentCode: string;
  customerCode: string;
  customerName: string;
  paymentMethod: string;
  currency: string;
  collectionScope: string;
  weekCode: string;
  fromYmd: string;
  toYmd: string;
  collectionCard: PaymentsCollectionCardId | "";
  status: "ACTIVE" | "CANCELLED" | "ALL";
};

function emptyFilters(weekCode: string): AdvancedFilters {
  return {
    paymentCode: "",
    customerCode: "",
    customerName: "",
    paymentMethod: "",
    currency: "",
    collectionScope: "",
    weekCode,
    fromYmd: "",
    toYmd: "",
    collectionCard: "",
    status: "ACTIVE",
  };
}

function amountClass(n: number): string {
  const base = "adm-payments-amt";
  return Math.abs(n) >= AMOUNT_HIGHLIGHT ? `${base} ${base}--high` : base;
}

function formatPaymentDateDisplay(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
  if (!m) return ymd;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function fmtUsd(n: number): string {
  if (!Number.isFinite(n) || n === 0) return "$0.00";
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatAllocationLine(row: PaymentCaptureAllocationRow): string {
  return `${row.orderNumber}   ${fmtUsd(row.orderTotalUsd)} → שולם ${fmtUsd(row.paidUsd)} → נשאר ${fmtUsd(row.remainingUsd)}`;
}

const TABLE_COLUMNS = [
  { key: "code", label: "מספר תשלום", sortable: true },
  { key: "date", label: "תאריך תשלום", sortable: true },
  { key: "customer", label: "שם לקוח", sortable: true },
  { key: "cashUsd", label: "מזומן דולר", sortable: false },
  { key: "cashIls", label: "מזומן שקל", sortable: false },
  { key: "credit", label: "אשראי", sortable: false },
  { key: "bankIls", label: "העברה שקל", sortable: false },
  { key: "bankUsd", label: "העברה דולר", sortable: false },
  { key: "checks", label: "צ׳קים", sortable: false },
  { key: "total", label: "סה״כ קיזוז ($)", sortable: true },
  { key: "status", label: "סטטוס", sortable: true },
  { key: "actions", label: "פעולות", sortable: false },
] as const;

import { downloadBase64File, handleSourceTableExportResult } from "@/lib/pdf-export-client";

export function PaymentsSourceTableClient({ initialSearch = "" }: { initialSearch?: string }) {
  const { options: paymentMethodFilterOptions } = usePaymentMethodCatalog();
  const { globalCountry, globalWeek, sourceWeekCode } = useAdminGlobal();
  const workCountry = workCountryFromOrderSourceCountry(globalCountry);
  const activeWeekCode = sourceWeekCode || globalWeek;
  const { openWindow } = useAdminWindows();
  const [searchInput, setSearchInput] = useState(initialSearch);
  const [debouncedSearch, setDebouncedSearch] = useState(initialSearch);
  const [filters, setFilters] = useState<AdvancedFilters>(() => emptyFilters(activeWeekCode));
  const [filterOpen, setFilterOpen] = useState(true);
  const [page, setPage] = useState(1);
  const [sortKey, setSortKey] = useState("date");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [payload, setPayload] = useState<PaymentsSourceListPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [exportBusy, setExportBusy] = useState<"pdf" | "excel" | null>(null);
  const [hoverCustomerId, setHoverCustomerId] = useState<string | null>(null);
  const [preview, setPreview] = useState<PaymentsSourcePreview | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [allocationsByPaymentId, setAllocationsByPaymentId] = useState<
    Record<string, PaymentCaptureAllocationRow[]>
  >({});
  const [allocationsLoadingId, setAllocationsLoadingId] = useState<string | null>(null);
  const fetchGen = useRef(0);
  const previewGen = useRef(0);
  const hoverTimerRef = useRef<number | null>(null);
  const hoverIdRef = useRef<string | null>(null);
  const weekTouchedRef = useRef(false);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(searchInput), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const buildQuery = useCallback(
    (p: number) => ({
      page: p,
      limit: PAGE_LIMIT,
      workCountry,
      search: debouncedSearch,
      sortKey,
      sortDir,
      filters: {
        search: debouncedSearch || undefined,
        paymentCode: filters.paymentCode || undefined,
        customerCode: filters.customerCode || undefined,
        customerName: filters.customerName || undefined,
        paymentMethod: filters.paymentMethod || undefined,
        currency: filters.currency || undefined,
        collectionScope: filters.collectionScope || undefined,
        weekCode: filters.weekCode || undefined,
        fromYmd: filters.fromYmd || undefined,
        toYmd: filters.toYmd || undefined,
        status: filters.status,
      },
    }),
    [debouncedSearch, sortKey, sortDir, filters, workCountry],
  );

  const runFetch = useCallback(() => {
    const seq = ++fetchGen.current;
    setLoading(true);
    setLoadError(null);
    void listPaymentsSourceTableAction(buildQuery(page))
      .then((next) => {
        if (fetchGen.current !== seq) return;
        setPayload(next);
        if (page > 1 && next.rows.length === 0) setPage(1);
      })
      .catch(() => {
        if (fetchGen.current !== seq) return;
        setLoadError("שגיאה בטעינת תשלומים");
      })
      .finally(() => {
        if (fetchGen.current !== seq) return;
        setLoading(false);
      });
  }, [page, buildQuery]);

  useEffect(() => {
    runFetch();
  }, [runFetch]);

  useEffect(() => {
    const onRefresh = () => {
      runFetch();
    };
    window.addEventListener("wego:payments-refresh", onRefresh);
    window.addEventListener("wego:balances-refresh", onRefresh);
    return () => {
      window.removeEventListener("wego:payments-refresh", onRefresh);
      window.removeEventListener("wego:balances-refresh", onRefresh);
    };
  }, [runFetch]);

  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, filters, sortKey, sortDir]);

  useEffect(() => {
    if (weekTouchedRef.current) return;
    setFilters((current) =>
      current.weekCode === activeWeekCode ? current : { ...current, weekCode: activeWeekCode },
    );
  }, [activeWeekCode]);

  const applyCollectionCard = useCallback((card: PaymentsCollectionCardId) => {
    setFilters((current) => {
      if (current.collectionCard === card) {
        return {
          ...current,
          paymentMethod: "",
          currency: "",
          collectionScope: "",
          collectionCard: "",
        };
      }
      const next = paymentsCollectionCardFilter(card);
      return {
        ...current,
        paymentMethod: next.paymentMethod ?? "",
        currency: next.currency ?? "",
        collectionScope: next.collectionScope ?? "",
        collectionCard: card,
      };
    });
  }, []);

  const schedulePreview = useCallback((customerId: string | null) => {
    if (hoverTimerRef.current != null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    if (!customerId) {
      hoverIdRef.current = null;
      setHoverCustomerId(null);
      setPreview(null);
      setPreviewBusy(false);
      return;
    }
    hoverIdRef.current = customerId;
    setHoverCustomerId(customerId);
    hoverTimerRef.current = window.setTimeout(() => {
      const seq = ++previewGen.current;
      setPreviewBusy(true);
      void getPaymentSourcePreviewAction(customerId)
        .then((p) => {
          if (previewGen.current !== seq || hoverIdRef.current !== customerId) return;
          setPreview(p);
        })
        .finally(() => {
          if (previewGen.current === seq) setPreviewBusy(false);
        });
    }, PREVIEW_DEBOUNCE_MS);
  }, []);

  const openPayment = useCallback(
    (paymentId: string) => {
      openWindow({ type: "paymentsUpdated", props: { paymentId } });
    },
    [openWindow],
  );

  const prefetchPaymentOpen = useCallback((paymentId: string) => {
    prefetchPaymentEntryClient(paymentId);
  }, []);

  const loadAllocations = useCallback(async (paymentId: string) => {
    const id = paymentId.trim();
    if (!id || allocationsByPaymentId[id]) return;
    setAllocationsLoadingId(id);
    try {
      const rows = await getPaymentCaptureAllocationsAction(id);
      setAllocationsByPaymentId((prev) => ({ ...prev, [id]: rows }));
    } finally {
      setAllocationsLoadingId((cur) => (cur === id ? null : cur));
    }
  }, [allocationsByPaymentId]);

  const toggleExpanded = useCallback(
    (paymentId: string, allocationCount: number) => {
      const id = paymentId.trim();
      if (!id) return;
      setExpandedIds((prev) => {
        const next = new Set(prev);
        if (next.has(id)) {
          next.delete(id);
          return next;
        }
        next.add(id);
        return next;
      });
      if (allocationCount > 0) void loadAllocations(id);
    },
    [loadAllocations],
  );

  async function runExport(kind: "pdf" | "excel") {
    setExportBusy(kind);
    const res = await exportPaymentsSourceAction(buildQuery(1), kind);
    setExportBusy(null);
    if (!res.ok) {
      setLoadError(res.error);
      return;
    }
    handleSourceTableExportResult(kind, res, setLoadError, downloadBase64File);
  }

  const kpis = payload?.kpis;
  const collection = kpis?.collection;
  const rows = payload?.rows ?? [];
  const totals = payload?.totals;
  const hasMore = payload?.hasMore ?? false;
  const methodSummaryRows = collection ? paymentsCollectionMethodRows(collection) : [];
  const scopeLabel = filters.weekCode
    ? `שבוע ${filters.weekCode}`
    : filters.fromYmd || filters.toYmd
      ? `${filters.fromYmd || "…"} — ${filters.toYmd || "…"}`
      : "כל השבועות";
  const activeFilterChips = [
    debouncedSearch ? { key: "search", label: `חיפוש: ${debouncedSearch}` } : null,
    filters.paymentCode ? { key: "paymentCode", label: `מספר תשלום: ${filters.paymentCode}` } : null,
    filters.customerCode ? { key: "customerCode", label: `קוד לקוח: ${filters.customerCode}` } : null,
    filters.customerName ? { key: "customerName", label: `שם לקוח: ${filters.customerName}` } : null,
    filters.weekCode ? { key: "weekCode", label: `שבוע: ${filters.weekCode}` } : null,
    filters.paymentMethod ? { key: "paymentMethod", label: `אמצעי: ${filters.paymentMethod}` } : null,
    filters.currency ? { key: "currency", label: `מטבע: ${filters.currency === "USD" ? "דולר" : "שקל"}` } : null,
    filters.fromYmd ? { key: "fromYmd", label: `מ־${filters.fromYmd}` } : null,
    filters.toYmd ? { key: "toYmd", label: `עד ${filters.toYmd}` } : null,
    filters.status !== "ACTIVE"
      ? { key: "status", label: filters.status === "CANCELLED" ? "סטטוס: מבוטלים" : "סטטוס: הכל" }
      : { key: "status", label: "סטטוס: פעילים" },
  ].filter(Boolean) as Array<{ key: string; label: string }>;

  return (
    <div className="adm-source-pro adm-payments-source">
      {kpis && collection ? (
        <div className="adm-payments-source-summary" dir="rtl">
          <div className="adm-payments-source-kpi-row">
            <button
              type="button"
              className={[
                "adm-payments-source-kpi-card",
                "adm-payments-source-kpi-card--count",
                filters.collectionCard === "captures" ? "adm-payments-source-kpi-card--active" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              onClick={() => applyCollectionCard("captures")}
            >
              <span className="adm-payments-source-kpi-icon" aria-hidden>
                <Receipt size={20} strokeWidth={1.75} />
              </span>
              <span className="adm-payments-source-kpi-lbl">מספר קליטות תשלום</span>
              <strong>{kpis.totalPayments.toLocaleString("he-IL")}</strong>
              <span className="adm-payments-source-kpi-scope">{scopeLabel}</span>
            </button>
            <button
              type="button"
              className={[
                "adm-payments-source-kpi-card",
                "adm-payments-source-kpi-card--ils",
                filters.collectionCard === "totalIls" ? "adm-payments-source-kpi-card--active" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              onClick={() => applyCollectionCard("totalIls")}
            >
              <span className="adm-payments-source-kpi-icon" aria-hidden>
                <Banknote size={20} strokeWidth={1.75} />
              </span>
              <span className="adm-payments-source-kpi-lbl">סה״כ שקלים שהתקבלו</span>
              <strong dir="ltr">{formatPaymentsCollectionAmount(collection.totalIls, "ILS")}</strong>
              <span className="adm-payments-source-kpi-scope">{scopeLabel}</span>
            </button>
            <button
              type="button"
              className={[
                "adm-payments-source-kpi-card",
                "adm-payments-source-kpi-card--usd",
                filters.collectionCard === "totalUsd" ? "adm-payments-source-kpi-card--active" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              onClick={() => applyCollectionCard("totalUsd")}
            >
              <span className="adm-payments-source-kpi-icon" aria-hidden>
                <DollarSign size={20} strokeWidth={1.75} />
              </span>
              <span className="adm-payments-source-kpi-lbl">סה״כ דולרים שהתקבלו</span>
              <strong dir="ltr">{formatPaymentsCollectionAmount(collection.totalUsd, "USD")}</strong>
              <span className="adm-payments-source-kpi-scope">{scopeLabel}</span>
            </button>
          </div>
          <div className="adm-payments-source-kpi-row adm-payments-source-kpi-row--detail">
            {methodSummaryRows.map((row) => {
              const tone =
                row.id.startsWith("cash")
                  ? "cash"
                  : row.id.startsWith("bank")
                    ? "bank"
                    : row.id.startsWith("credit")
                      ? "credit"
                      : "check";
              const Icon =
                tone === "cash" ? Wallet : tone === "bank" ? Landmark : tone === "credit" ? CreditCard : BadgeDollarSign;
              return (
                <button
                  key={row.id}
                  type="button"
                  className={[
                    "adm-payments-source-kpi-card",
                    "adm-payments-source-kpi-card--detail",
                    `adm-payments-source-kpi-card--${tone}`,
                    filters.collectionCard === row.id ? "adm-payments-source-kpi-card--active" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  onClick={() => applyCollectionCard(row.id)}
                >
                  <span className="adm-payments-source-kpi-icon" aria-hidden>
                    <Icon size={16} strokeWidth={1.75} />
                  </span>
                  <span className="adm-payments-source-kpi-lbl">{row.label}</span>
                  <strong dir="ltr">{formatPaymentsCollectionAmount(row.amount, row.currency)}</strong>
                </button>
              );
            })}
          </div>
          {kpis.cancelledCount > 0 ? (
            <p className="adm-payments-source-cancelled-note">
              {kpis.cancelledCount.toLocaleString("he-IL")} תשלומים מבוטלים בחתך זה אינם נכללים בתקבולים בפועל.
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="adm-source-pro-toolbar adm-source-pro-toolbar--sticky adm-payments-source-toolbar">
        <input
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          placeholder="חיפוש מהיר: מספר תשלום, לקוח, שבוע…"
          disabled={loading && !payload}
        />
        <button type="button" className="adm-btn adm-btn--ghost" onClick={() => setFilterOpen((v) => !v)}>
          {filterOpen ? "הסתר סינון" : <><Search size={16} strokeWidth={1.75} aria-hidden /> סינון</>}
        </button>
        <button
          type="button"
          className="adm-btn adm-btn--ghost"
          disabled={!!exportBusy || loading}
          onClick={() => void runExport("pdf")}
        >
          {exportBusy === "pdf" ? "…" : <><FileText size={16} strokeWidth={1.75} aria-hidden /> PDF</>}
        </button>
        <button
          type="button"
          className="adm-btn adm-btn--ghost"
          disabled={!!exportBusy || loading}
          onClick={() => void runExport("excel")}
        >
          {exportBusy === "excel" ? "…" : <><FileSpreadsheet size={16} strokeWidth={1.75} aria-hidden /> Excel</>}
        </button>
        <button type="button" className="adm-btn adm-btn--ghost" onClick={() => runFetch()} disabled={loading}>
          רענון
        </button>
      </div>

      {filterOpen ? (
        <div className="adm-source-pro-filters adm-payments-source-advanced-filters" dir="rtl">
          <label>
            מספר תשלום
            <input
              value={filters.paymentCode}
              onChange={(e) => setFilters((f) => ({ ...f, paymentCode: e.target.value }))}
              dir="ltr"
            />
          </label>
          <label>
            קוד לקוח
            <input
              value={filters.customerCode}
              onChange={(e) => setFilters((f) => ({ ...f, customerCode: e.target.value }))}
              dir="ltr"
            />
          </label>
          <label>
            שם לקוח
            <input
              value={filters.customerName}
              onChange={(e) => setFilters((f) => ({ ...f, customerName: e.target.value }))}
            />
          </label>
          <label>
            שבוע
            <select
              value={filters.weekCode}
              onChange={(e) => {
                weekTouchedRef.current = true;
                setFilters((f) => ({ ...f, weekCode: e.target.value }));
              }}
            >
              <option value="">כל השבועות</option>
              {WORK_WEEK_CODES_SORTED.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </label>
          <label>
            אמצעי תשלום
            <select
              value={filters.paymentMethod}
              onChange={(e) =>
                setFilters((f) => ({
                  ...f,
                  paymentMethod: e.target.value,
                  collectionScope: "",
                  collectionCard: "",
                }))
              }
            >
              <option value="">הכל</option>
              {paymentMethodFilterOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            מטבע
            <select
              value={filters.currency}
              onChange={(e) =>
                setFilters((f) => ({
                  ...f,
                  currency: e.target.value,
                  collectionScope: "",
                  collectionCard: "",
                }))
              }
            >
              <option value="">הכל</option>
              <option value="ILS">שקל</option>
              <option value="USD">דולר</option>
            </select>
          </label>
          <label>
            תאריך מ-
            <input type="date" value={filters.fromYmd} onChange={(e) => setFilters((f) => ({ ...f, fromYmd: e.target.value }))} />
          </label>
          <label>
            עד
            <input type="date" value={filters.toYmd} onChange={(e) => setFilters((f) => ({ ...f, toYmd: e.target.value }))} />
          </label>
          <label>
            סטטוס
            <select
              value={filters.status}
              onChange={(e) =>
                setFilters((f) => ({
                  ...f,
                  status: e.target.value === "CANCELLED" || e.target.value === "ALL" ? e.target.value : "ACTIVE",
                }))
              }
            >
              <option value="ACTIVE">פעילים</option>
              <option value="CANCELLED">מבוטלים</option>
              <option value="ALL">הכל</option>
            </select>
          </label>
          <button
            type="button"
            className="adm-btn adm-btn--ghost adm-btn--xs"
            onClick={() => {
              weekTouchedRef.current = false;
              setFilters(emptyFilters(activeWeekCode));
            }}
          >
            נקה סינון
          </button>
        </div>
      ) : null}

      <div className="adm-payments-source-chips" dir="rtl">
        {activeFilterChips.map((chip) => (
          <span key={chip.key} className="adm-payments-source-chip">
            {chip.label}
          </span>
        ))}
        <button
          type="button"
          className="adm-btn adm-btn--ghost adm-btn--xs"
          onClick={() => {
            weekTouchedRef.current = false;
            setSearchInput("");
            setFilters(emptyFilters(activeWeekCode));
          }}
        >
          נקה סינון
        </button>
      </div>

      {loadError ? <TableError message={loadError} onRetry={() => runFetch()} /> : null}

      <div className={["adm-payments-source-table-wrap", "adm-dt-wrap", loading ? "adm-dt-wrap--busy" : ""].filter(Boolean).join(" ")}>
        <table className="adm-table adm-payments-source-table">
          <thead>
            <tr>
              {TABLE_COLUMNS.map((col) => (
                <th key={col.key}>
                  {col.sortable ? (
                    <button
                      type="button"
                      className="adm-source-sort-btn"
                      disabled={loading}
                      title={
                        col.key === "total"
                          ? "סכום קיזוז החוב בדולר לפי שער הקליטה השמור. אינו סכום הדולרים שהתקבלו בפועל."
                          : undefined
                      }
                      onClick={() => {
                        setSortKey(col.key);
                        setSortDir((d) => (sortKey === col.key && d === "asc" ? "desc" : "asc"));
                      }}
                    >
                      {col.label}
                      {sortKey === col.key ? (sortDir === "asc" ? " ↑" : " ↓") : ""}
                    </button>
                  ) : (
                    col.label
                  )}
                </th>
              ))}
            </tr>
          </thead>
          {loading && !payload ? (
            <TableSkeleton columnCount={TABLE_COLUMNS.length} rowCount={10} />
          ) : (
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={TABLE_COLUMNS.length}>
                    <TableEmpty />
                  </td>
                </tr>
              ) : (
                rows.map((r) => {
                  const expanded = expandedIds.has(r.id);
                  const canExpand = r.allocationCount > 0;
                  const allocations = allocationsByPaymentId[r.id];
                  const allocBusy = allocationsLoadingId === r.id;

                  return (
                    <Fragment key={r.id}>
                      <tr
                        className={[
                          "adm-payments-source-row",
                          r.status === "CANCELLED" ? "adm-payments-source-row--cancelled" : "",
                          expanded ? "adm-payments-source-row--expanded" : "",
                          canExpand ? "adm-payments-source-row--expandable" : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                        onMouseEnter={() => {
                          prefetchPaymentOpen(r.id);
                          if (r.customerId) schedulePreview(r.customerId);
                        }}
                        onMouseLeave={() => schedulePreview(null)}
                        onClick={() => {
                          if (canExpand) toggleExpanded(r.id, r.allocationCount);
                        }}
                        onKeyDown={(e) => {
                          if (!canExpand) return;
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            toggleExpanded(r.id, r.allocationCount);
                          }
                        }}
                        tabIndex={canExpand ? 0 : -1}
                        role={canExpand ? "button" : undefined}
                        aria-expanded={canExpand ? expanded : undefined}
                      >
                        <td className="adm-payments-td-code">
                          <div className="adm-payments-code-cell">
                            {canExpand ? (
                              <span
                                className={[
                                  "adm-payments-expand-btn",
                                  expanded ? "adm-payments-expand-btn--open" : "",
                                ]
                                  .filter(Boolean)
                                  .join(" ")}
                                aria-hidden
                              >
                                ▼
                              </span>
                            ) : (
                              <span className="adm-payments-expand-btn adm-payments-expand-btn--spacer" aria-hidden />
                            )}
                            <button
                              type="button"
                              className="adm-source-primary-link adm-payments-code-link"
                              dir="ltr"
                              onClick={(e) => {
                                e.stopPropagation();
                                openPayment(r.id);
                              }}
                            >
                              {r.paymentCode}
                            </button>
                          </div>
                        </td>
                        <td
                          className="adm-payments-td-date"
                          dir="ltr"
                          title={
                            r.originalPaymentDateYmd && r.originalPaymentDateYmd !== "—"
                              ? `תאריך ביצוע: ${formatPaymentDateDisplay(r.originalPaymentDateYmd)}`
                              : undefined
                          }
                        >
                          {formatPaymentDateDisplay(r.paymentDateYmd)}
                        </td>
                        <td className="adm-payments-td-customer">{r.customerName}</td>
                        <td className="adm-payments-td-amt">
                          <span dir="ltr" className={amountClass(r.breakdown.cashUsd)}>
                            {formatPaymentsListMoney(r.breakdown.cashUsd, "USD")}
                          </span>
                        </td>
                        <td className="adm-payments-td-amt">
                          <span dir="ltr" className={amountClass(r.breakdown.cashIls)}>
                            {formatPaymentsListMoney(r.breakdown.cashIls, "ILS")}
                          </span>
                        </td>
                        <td className="adm-payments-td-amt">
                          <span dir="ltr" className={amountClass(r.breakdown.creditUsd + r.breakdown.creditIls)}>
                            {formatPaymentsListMixedMoney(r.breakdown.creditUsd, r.breakdown.creditIls)}
                          </span>
                        </td>
                        <td className="adm-payments-td-amt">
                          <span dir="ltr" className={amountClass(r.breakdown.bankIls)}>
                            {formatPaymentsListMoney(r.breakdown.bankIls, "ILS")}
                          </span>
                        </td>
                        <td className="adm-payments-td-amt">
                          <span dir="ltr" className={amountClass(r.breakdown.bankUsd)}>
                            {formatPaymentsListMoney(r.breakdown.bankUsd, "USD")}
                          </span>
                        </td>
                        <td className="adm-payments-td-amt">
                          <span dir="ltr" className={amountClass(r.breakdown.checkUsd + r.breakdown.checkIls)}>
                            {formatPaymentsListMixedMoney(r.breakdown.checkUsd, r.breakdown.checkIls)}
                          </span>
                        </td>
                        <td className="adm-payments-td-amt">
                          <span dir="ltr" className={amountClass(r.totalUsdNum)}>
                            {r.totalUsd === "—" ? "—" : `$${r.totalUsd}`}
                          </span>
                        </td>
                        <td className="adm-payments-td-status">
                          <span
                            className={[
                              "adm-payments-status-badge",
                              r.status === "CANCELLED"
                                ? "adm-payments-status-badge--cancelled"
                                : "adm-payments-status-badge--active",
                            ].join(" ")}
                          >
                            {r.statusLabel}
                          </span>
                        </td>
                        <td className="adm-payments-td-actions">
                          <button
                            type="button"
                            className="adm-btn adm-btn--ghost adm-btn--xs"
                            onClick={(e) => {
                              e.stopPropagation();
                              openPayment(r.id);
                            }}
                          >
                            פתח תשלום
                          </button>
                        </td>
                      </tr>
                      {expanded ? (
                        <tr className="adm-payments-source-subrow">
                          <td colSpan={TABLE_COLUMNS.length}>
                            <div className="adm-payments-alloc-panel" dir="rtl">
                              {allocBusy && !allocations ? (
                                <p className="adm-payments-alloc-meta">טוען פירוט הזמנות…</p>
                              ) : allocations && allocations.length > 0 ? (
                                <ul className="adm-payments-alloc-list">
                                  {allocations.map((line) => (
                                    <li key={`${r.id}-${line.orderNumber}`} dir="ltr" className="adm-payments-alloc-line">
                                      {formatAllocationLine(line)}
                                    </li>
                                  ))}
                                </ul>
                              ) : (
                                <p className="adm-payments-alloc-meta">אין הקצאות להזמנות בקליטה זו</p>
                              )}
                            </div>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          )}
          {totals && collection ? (
            <tfoot>
              <tr className="adm-payments-source-totals">
                <td colSpan={3}>סה״כ תקבולים פעילים</td>
                <td className="adm-payments-td-amt">
                  <span dir="ltr">{formatPaymentsListMoney(totals.cashUsd, "USD")}</span>
                </td>
                <td className="adm-payments-td-amt">
                  <span dir="ltr">{formatPaymentsListMoney(totals.cashIls, "ILS")}</span>
                </td>
                <td className="adm-payments-td-amt">
                  <span dir="ltr">{formatPaymentsListMixedMoney(totals.creditUsd, totals.creditIls)}</span>
                </td>
                <td className="adm-payments-td-amt">
                  <span dir="ltr">{formatPaymentsListMoney(totals.bankIls, "ILS")}</span>
                </td>
                <td className="adm-payments-td-amt">
                  <span dir="ltr">{formatPaymentsListMoney(totals.bankUsd, "USD")}</span>
                </td>
                <td className="adm-payments-td-amt">
                  <span dir="ltr">{formatPaymentsListMixedMoney(totals.checkUsd, totals.checkIls)}</span>
                </td>
                <td className="adm-payments-td-amt">
                  <span dir="ltr">{formatPaymentsListMoney(totals.totalUsd, "USD")}</span>
                </td>
                <td />
                <td />
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>

      {hoverCustomerId && (preview || previewBusy) ? (
        <div className="adm-payments-preview-popover" role="tooltip" dir="rtl">
          {previewBusy && !preview ? (
            <p className="adm-payments-preview-meta">טוען…</p>
          ) : preview ? (
            <>
              <p>
                <strong>{preview.customerName}</strong>
              </p>
              <p>
                <span>קוד</span> <span dir="ltr">{preview.customerCode}</span>
              </p>
              <p>
                <span>טלפון</span> <span dir="ltr">{preview.phone}</span>
              </p>
              <p>
                <span>תשלום אחרון</span> {preview.lastPaymentLabel}
              </p>
              <p>
                <span>הזמנות</span> {preview.ordersCount}
              </p>
            </>
          ) : null}
        </div>
      ) : null}

      {payload ? (
        <div className="adm-source-pro-pagination">
          <button
            type="button"
            className="adm-btn adm-btn--ghost adm-btn--xs"
            disabled={page <= 1 || loading}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            הקודם
          </button>
          <span>
            עמוד {page}
            {hasMore ? "+" : ""}
          </span>
          <button
            type="button"
            className="adm-btn adm-btn--ghost adm-btn--xs"
            disabled={!hasMore || loading}
            onClick={() => setPage((p) => p + 1)}
          >
            הבא
          </button>
        </div>
      ) : null}
    </div>
  );
}
