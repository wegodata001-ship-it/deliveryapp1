"use client";

import { startTransition, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { OrdersListToolbar, type OrdersListToolbarProps } from "@/components/admin/OrdersListToolbar";
import { useRouter, useSearchParams } from "next/navigation";
import { PaymentMethod } from "@prisma/client";
import { OS } from "@/lib/order-status-slugs";
import {
  ORDER_OPERATION_COMPLETED_STATUS_ERROR,
  canToggleOrderOperationCompleted,
  isOrderOperationCompleted,
} from "@/lib/order-completion-lock";
import { applyPendingOrderCompletion } from "@/lib/order-completion-pending";
import { canUserEditOrder } from "@/lib/order-edit-lock";
import { useOrderStatusCatalog } from "@/components/admin/OrderStatusCatalogProvider";
import { OrderStatusSelect } from "@/components/admin/OrderStatusSelect";
import {
  CircleCheck,
  CircleX,
  FolderOpen,
  Globe2,
  Hourglass,
  LayoutGrid,
  LockKeyhole,
  Plus,
  CheckSquare,
  type LucideIcon,
} from "lucide-react";
import {
  updateOrderListPaymentLocationAction,
} from "@/app/admin/capture/actions";
import { refreshOrdersListAction, updateOrderCompletedFlagAction } from "@/app/admin/orders/actions";
import { exportOrdersListPdfHtmlAction } from "@/app/admin/orders/export-orders-pdf-action";
import { exportOrdersListExcelCsvAction } from "@/app/admin/orders/export-orders-excel-action";
import { openPdfPreview } from "@/lib/pdf-preview";
import { OrdersListExportSplitButton } from "@/components/admin/OrdersListExportSplitButton";
import type { OrdersListExportPreset } from "@/lib/orders-list-export-presets";
import type { OrderEditLockGatePayload } from "@/components/admin/OrderEditLockGateModal";
import { CommissionAmountButton } from "@/components/admin/CommissionAmountButton";
import { useAdminWindows } from "@/components/admin/AdminWindowProvider";
import { parseMoneyStringOrZero } from "@/lib/money-format";
import { usePaymentMethodCatalog } from "@/components/admin/PaymentMethodCatalogProvider";
import { orderListRowToneClass } from "@/constants/order-status";
import { useEnsureActiveWorkWeekOnEnter } from "@/hooks/useEnsureActiveWorkWeekOnEnter";
import type { ParsedDateFilter } from "@/lib/work-week";
import { normalizeAhWeekCode } from "@/lib/work-week";
import { ORDERS_WEEK_PARAM } from "@/lib/orders-week-filter";
import { IntakeLocationCombobox } from "@/components/admin/IntakeLocationCombobox";
import { OrdersListPaginationBar } from "@/components/admin/OrdersListPaginationBar";
import {
  formatSignedUsdDisplay,
  isDebtWithdrawalOrderStatus,
} from "@/lib/debt-withdrawal-order";
import { formatMoneyAmount } from "@/lib/money-format";
import {
  ORDERS_KPI_PARAM,
  orderMatchesOrdersKpiFilters,
  ordersKpiLabel,
  parseOrdersKpiFilters,
  serializeOrdersKpiFilters,
  toggleOrdersKpiFilter,
  type OrderStatusKpiKey,
  type OrdersKpiFilterKey,
} from "@/lib/orders-status-kpi-filter";
import {
  orderVisibleInOrdersListView,
  ordersListExplicitlyRequestsCancelled,
} from "@/lib/orders-list-cancelled-filter";
import { readMultiParam } from "@/lib/orders-list-filter-params";
import { adjustStatusSummaryForStatusChange } from "@/lib/orders-status-kpi-optimistic";
import { OrderRowActionsMenu } from "@/components/admin/orders/OrderRowActionsMenu";
import {
  dispatchOrderCompletionChanged,
  dispatchOrdersListRefresh,
  WEGO_ORDERS_LIST_REFRESH_EVENT,
} from "@/lib/orders-list-refresh-bus";
import {
  ORDERS_LIST_LOAD_ERROR_HE,
  ORDERS_LIST_STALE_ERROR_HE,
  publicOrdersListLoadError,
} from "@/lib/orders-list-load-error";
import { OrdersResultSummaryTable } from "@/components/admin/orders/OrdersResultSummary";
import type { OrdersResultSummary } from "@/lib/orders-list-result-summary";

const OrderEditLockGateModal = dynamic(
  () => import("@/components/admin/OrderEditLockGateModal").then((m) => m.OrderEditLockGateModal),
  { ssr: false },
);
const OrderCommissionDetailModal = dynamic(
  () => import("@/components/admin/OrderCommissionDetailModal").then((m) => m.OrderCommissionDetailModal),
  { ssr: false },
);

type CompletedFilter = "not_done" | "done" | "all";

type ListEmptyContent = {
  kind: "error" | "loading" | "filtered" | "empty";
  title: string;
  body: string;
  action?: (() => void) | null;
  actionLabel: string;
};

export type OrderListRow = {
  id: string;
  orderNumber: string | null;
  customerId: string | null;
  /** קוד לקוח snapshot — מוצג בעמודה נפרדת */
  customerCode: string | null;
  customerName: string | null;
  customerPhone: string | null;
  orderDateYmd: string | null;
  orderDateTime: string | null;
  weekCode: string | null;
  status: string;
  isCompleted: boolean;
  sourceCountry: string | null;
  paymentType: string | null;
  /** tooltip לתשלום מורכב — שורות מופרדות ב-\n */
  paymentFormTooltip: string | null;
  /** מקום תשלום — IntakeLocation / PaymentPoint id (לסינון) */
  paymentLocationId: string | null;
  /** מקום תשלום — שם להצגה */
  paymentLocationName: string | null;
  createdById: string | null;
  createdByName: string | null;
  dealAmountUsd: string | null;
  commissionAmountUsd: string | null;
  /** עמלה מקורית על ההזמנה — לא נדרסת */
  commissionBaseUsd?: string | null;
  commissionHasAdjustments?: boolean;
  totalAmountUsd: string | null;
  /** יתרה פתוחה ב-USD */
  balanceUsd: string | null;
  /** סימון בקשת עריכה / נעילה — הזמנות מוכנות (COMPLETED) או מבוטלות */
  editBadge?: "pending" | "unlock" | "rejected" | "locked" | null;
  /** כש־editBadge=pending — האם הבקשה הממתינה היא של המשתמש הנוכחי */
  pendingEditOwnedByMe?: boolean;
  /** מניעת שינוי סטטוס מהיר לעובד בלי אישור */
  quickStatusLocked?: boolean;
};

export type OrdersStatusBucket = {
  /** מספר הזמנות מפורמט לעברית */
  count: string;
  /** סכום סה״כ USD מפורמט (en-US, 2 ספרות) */
  totalUsd: string;
};

export type OrdersStatusSummary = {
  /** כל ההזמנות בטווח/פילטרים הנוכחיים (ללא סינון ריבועי סטטוס) */
  all: OrdersStatusBucket;
  open: OrdersStatusBucket;
  inProgress: OrdersStatusBucket;
  completed: OrdersStatusBucket;
  cancelled: OrdersStatusBucket;
  debtWithdrawal: OrdersStatusBucket;
  operationalCompleted: OrdersStatusBucket;
};

export type OrdersListPagination = {
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
};

function paymentTypeLabel(paymentType: string | null, getLabel: (id: string) => string): string {
  if (!paymentType) return "—";
  return getLabel(paymentType);
}

function OrderStatusKpiButton({
  title,
  toneClass,
  count,
  totalUsd,
  active,
  isAll,
  icon: Icon,
  onClick,
  ariaLabel,
}: {
  title: string;
  toneClass: string;
  count: string;
  totalUsd: string;
  active: boolean;
  isAll?: boolean;
  icon: LucideIcon;
  onClick: () => void;
  ariaLabel: string;
}) {
  return (
    <button
      type="button"
      className={[
        "adm-status-card",
        "adm-status-card--erp",
        toneClass,
        isAll ? "adm-status-card--all" : "",
        active ? "adm-status-card--active" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      aria-pressed={active}
      aria-label={ariaLabel}
      onClick={onClick}
    >
      <span className="adm-status-card__head">
        <Icon className="adm-status-card__icon" size={14} strokeWidth={2.25} aria-hidden />
        <span className="adm-status-card-title">
          {active && !isAll ? "✓ " : ""}
          {title}
        </span>
      </span>
      <strong className="adm-status-card-count">{count}</strong>
      <span className="adm-status-card-amount" dir="ltr">
        ${totalUsd}
      </span>
    </button>
  );
}

/** המרה זהירה ממחרוזת מפורמטת (לדוגמה "1,234.50") למספר; null אם לא ניתן. */
function parseNumeric(s: string | null | undefined): number | null {
  if (!s) return null;
  const n = Number(s.replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : null;
}

function fmtUsd(n: number): string {
  return formatMoneyAmount(n);
}

function parseCountValue(value: string): number {
  const parsed = Number(value.replace(/,/g, "").trim());
  return Number.isFinite(parsed) ? parsed : 0;
}

function adjustOperationalCompletedSummary(
  summary: OrdersStatusSummary,
  params: { wasCompleted: boolean; nextCompleted: boolean; totalUsd: number },
): OrdersStatusSummary {
  const deltaCount = (params.nextCompleted ? 1 : 0) - (params.wasCompleted ? 1 : 0);
  if (deltaCount === 0) return summary;
  const nextCount = Math.max(0, parseCountValue(summary.operationalCompleted.count) + deltaCount);
  const nextTotal = Math.max(0, (parseNumeric(summary.operationalCompleted.totalUsd) ?? 0) + deltaCount * params.totalUsd);
  const completedCount = Math.max(0, parseCountValue(summary.completed.count) - deltaCount);
  const completedTotal = Math.max(0, (parseNumeric(summary.completed.totalUsd) ?? 0) - deltaCount * params.totalUsd);
  return {
    ...summary,
    completed: {
      count: completedCount.toLocaleString("he-IL"),
      totalUsd: completedTotal.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    },
    operationalCompleted: {
      count: nextCount.toLocaleString("he-IL"),
      totalUsd: nextTotal.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    },
  };
}

function readCompletedFilterFromLocation(): CompletedFilter {
  if (typeof window === "undefined") return "all";
  const v = new URLSearchParams(window.location.search).get("ordersCompleted");
  return v === "done" || v === "all" || v === "not_done" ? v : "all";
}

function formatOrdersListMoney(
  o: OrderListRow,
  field: "deal" | "total",
): { text: string; debtWithdrawal: boolean } {
  const debtWithdrawal = isDebtWithdrawalOrderStatus(o.status);
  const rawStr = field === "deal" ? o.dealAmountUsd : o.totalAmountUsd;
  const raw = parseNumeric(rawStr);
  if (raw == null) return { text: "—", debtWithdrawal };
  if (!debtWithdrawal) return { text: `$${formatMoneyAmount(raw)}`, debtWithdrawal: false };
  return { text: `$${formatSignedUsdDisplay(-Math.abs(raw))}`, debtWithdrawal: true };
}

function orderEditBadgeLabel(
  b: NonNullable<OrderListRow["editBadge"]>,
  orderStatus: string,
): { tone: "pending" | "unlock" | "rejected" | "locked" | ""; text: string; cls: string } {
  const isCancelled = orderStatus === OS.CANCELLED;
  switch (b) {
    case "pending":
      return { tone: "pending", text: "ממתין לאישור עדכון", cls: "adm-order-edit-badge--pending" };
    case "unlock":
      return { tone: "unlock", text: "מאושר", cls: "adm-order-edit-badge--unlock" };
    case "rejected":
      return { tone: "rejected", text: "נדחה", cls: "adm-order-edit-badge--rejected" };
    case "locked":
      return isCancelled
        ? {
            tone: "locked",
            text: "הזמנה נעולה — ממתין לאישור מנהל",
            cls: "adm-order-edit-badge adm-order-edit-badge--locked-cancelled",
          }
        : {
            tone: "locked",
            text: "הזמנה נעולה — ממתין לאישור מנהל",
            cls: "adm-order-edit-badge adm-order-edit-badge--locked-ready",
          };
    default:
      return { tone: "", text: "", cls: "" };
  }
}

type Props = {
  orders: OrderListRow[];
  statusSummary: OrdersStatusSummary;
  pagination: OrdersListPagination;
  resultSummary?: OrdersResultSummary | null;
  viewerIsAdmin: boolean;
  canCreateOrders: boolean;
  canEditOrders: boolean;
  canReceivePayments: boolean;
  canViewCustomerCard: boolean;
  loadError?: string | null;
  loadFailed?: boolean;
  dateRange: ParsedDateFilter;
  paymentLocationOptions: { id: string; label: string }[];
  toolbarProps: OrdersListToolbarProps;
};

export function OrdersListShell({
  orders,
  statusSummary,
  pagination,
  resultSummary = null,
  viewerIsAdmin,
  canCreateOrders,
  canEditOrders,
  canReceivePayments,
  canViewCustomerCard,
  loadError = null,
  loadFailed = false,
  dateRange,
  paymentLocationOptions,
  toolbarProps,
}: Props) {
  useEnsureActiveWorkWeekOnEnter("orders");
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlWeek = normalizeAhWeekCode(searchParams.get(ORDERS_WEEK_PARAM)) ?? "";
  const dataWeek = normalizeAhWeekCode(dateRange.ahWeekSelect) ?? "";
  const weekDataPending = Boolean(urlWeek && dataWeek && urlWeek !== dataWeek);
  const { openWindow } = useAdminWindows();
  useOrderStatusCatalog();
  const { optionsForValue: paymentMethodOptionsForValue } = usePaymentMethodCatalog();
  const [rows, setRows] = useState<OrderListRow[]>(orders);
  const [statusSummaryLive, setStatusSummaryLive] = useState(statusSummary);
  const [paginationLive, setPaginationLive] = useState(pagination);
  const [resultSummaryLive, setResultSummaryLive] = useState(resultSummary);
  const [filterOptionsLive, setFilterOptionsLive] = useState({
    createdByOptions: toolbarProps.createdByOptions,
    countryFilterOptions: toolbarProps.countryFilterOptions,
    paymentLocationOptions,
  });
  const [refreshLoading, setRefreshLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const recentLocalStatusRef = useRef(new Map<string, { status: string; isCompleted: boolean; at: number }>());
  const recentLocalCompletedRef = useRef(new Map<string, { isCompleted: boolean; at: number }>());
  const [listErr, setListErr] = useState<string | null>(loadError);
  const [listStale, setListStale] = useState(false);
  const [loadFailedLive, setLoadFailedLive] = useState(loadFailed);
  const refreshInFlightRef = useRef(false);
  const refreshQueuedRef = useRef(false);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const [lockModal, setLockModal] = useState<OrderEditLockGatePayload | null>(null);
  const [orderCommissionDetail, setOrderCommissionDetail] = useState<{
    orderId: string;
    orderNumber: string | null;
    baseCommissionUsd: number;
    adjustmentsUsd: number;
    currentCommissionUsd: number;
  } | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const openCommissionDetail = useCallback((o: OrderListRow) => {
    const current = parseMoneyStringOrZero(o.commissionAmountUsd ?? "0");
    const base = parseMoneyStringOrZero(o.commissionBaseUsd ?? o.commissionAmountUsd ?? "0");
    setOrderCommissionDetail({
      orderId: o.id,
      orderNumber: o.orderNumber,
      baseCommissionUsd: base,
      adjustmentsUsd: Math.round((current - base) * 100) / 100,
      currentCommissionUsd: current,
    });
  }, []);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [excelLoading, setExcelLoading] = useState(false);
  const [completedFilter, setCompletedFilter] = useState<CompletedFilter>(() => readCompletedFilterFromLocation());
  const [activeKpiFilters, setActiveKpiFilters] = useState<OrdersKpiFilterKey[]>(() =>
    typeof window === "undefined" ? [] : parseOrdersKpiFilters(new URLSearchParams(window.location.search)),
  );
  const [extraPaymentLocationOptions, setExtraPaymentLocationOptions] = useState<
    { id: string; label: string }[]
  >([]);

  const writeKpiFiltersToUrl = useCallback(
    (next: OrdersKpiFilterKey[]) => {
      const sp = new URLSearchParams(typeof window !== "undefined" ? window.location.search : "");
      const serialized = serializeOrdersKpiFilters(next);
      if (serialized) sp.set(ORDERS_KPI_PARAM, serialized);
      else sp.delete(ORDERS_KPI_PARAM);
      sp.delete("page");
      const q = sp.toString();
      const href = q ? `/admin/orders?${q}` : "/admin/orders";
      startTransition(() => {
        router.replace(href, { scroll: false });
      });
    },
    [router],
  );

  const toggleKpiFilter = useCallback(
    (key: OrdersKpiFilterKey) => {
      const next = toggleOrdersKpiFilter(activeKpiFilters, key);
      setActiveKpiFilters(next);
      writeKpiFiltersToUrl(next);
    },
    [activeKpiFilters, writeKpiFiltersToUrl],
  );

  const clearStatusKpiFilters = useCallback((): void => {
    setActiveKpiFilters([]);
    setCompletedFilter("all");
    const sp = new URLSearchParams(typeof window !== "undefined" ? window.location.search : "");
    sp.delete(ORDERS_KPI_PARAM);
    sp.delete("ordersCompleted");
    sp.delete("page");
    const q = sp.toString();
    startTransition(() => {
      router.replace(q ? `/admin/orders?${q}` : "/admin/orders", { scroll: false });
    });
  }, [router]);

  const statusKpiAllActive = activeKpiFilters.length === 0 && completedFilter === "all";

  const kpiFromUrlKey = searchParams.get(ORDERS_KPI_PARAM) ?? "";
  useEffect(() => {
    const fromUrl = parseOrdersKpiFilters(searchParams);
    setActiveKpiFilters((prev) => {
      if (prev.length === fromUrl.length && prev.every((k, i) => k === fromUrl[i])) return prev;
      return fromUrl;
    });
  }, [kpiFromUrlKey, searchParams]);

  const mergedPaymentLocationOptions = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of filterOptionsLive.paymentLocationOptions) m.set(p.id, p.label);
    for (const p of extraPaymentLocationOptions) m.set(p.id, p.label);
    return [...m.entries()].map(([id, label]) => ({ id, label }));
  }, [filterOptionsLive.paymentLocationOptions, extraPaymentLocationOptions]);

  const paymentLocationLabelById = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of mergedPaymentLocationOptions) m.set(p.id, p.label);
    return m;
  }, [mergedPaymentLocationOptions]);

  const explicitCancelledFilter = ordersListExplicitlyRequestsCancelled({
    kpiKeys: activeKpiFilters,
    statusValues: [
      ...readMultiParam(
        { status: searchParams.get("status") ?? undefined },
        "status",
      ),
      ...(searchParams.get("ordersOpenOnly") === "1" ? [OS.OPEN] : []),
      ...(searchParams.get("ordersReadyOnly") === "1" ? [OS.COMPLETED] : []),
    ],
  });

  const tableRows = useMemo(
    () =>
      rows.filter((o) => {
        if (completedFilter === "done" && !o.isCompleted) return false;
        if (completedFilter === "not_done" && o.isCompleted) return false;
        if (!orderVisibleInOrdersListView(o.status, explicitCancelledFilter)) return false;
        return orderMatchesOrdersKpiFilters(o, activeKpiFilters);
      }),
    [rows, activeKpiFilters, completedFilter, explicitCancelledFilter],
  );

  const statusKpiCards = useMemo(
    () =>
      [
        {
          key: "open" as const,
          tone: "adm-status-card--open",
          title: "פתוחה",
          icon: FolderOpen,
          bucket: statusSummaryLive.open,
        },
        {
          key: "inProgress" as const,
          tone: "adm-status-card--progress",
          title: "ממתין לביצוע",
          icon: Hourglass,
          bucket: statusSummaryLive.inProgress,
        },
        {
          key: "completed" as const,
          tone: "adm-status-card--completed",
          title: "בוצע",
          icon: CircleCheck,
          bucket: statusSummaryLive.completed,
        },
        {
          key: "operationalCompleted" as const,
          tone: "adm-status-card--operational-completed",
          title: "הושלם",
          icon: CheckSquare,
          bucket: statusSummaryLive.operationalCompleted,
        },
        {
          key: "debtWithdrawal" as const,
          tone: "adm-status-card--withdrawal",
          title: "משיכה מחו״ב",
          icon: Globe2,
          bucket: statusSummaryLive.debtWithdrawal,
        },
        {
          key: "cancelled" as const,
          tone: "adm-status-card--cancelled",
          title: "מבוטל",
          icon: CircleX,
          bucket: statusSummaryLive.cancelled,
        },
      ] satisfies {
        key: OrderStatusKpiKey | "operationalCompleted";
        tone: string;
        title: string;
        icon: LucideIcon;
        bucket: OrdersStatusBucket;
      }[],
    [statusSummaryLive],
  );

  const paginationLabel = useMemo(() => {
    const { page, pageSize, totalCount } = paginationLive;
    if (loadFailedLive && rows.length === 0) return "לא ניתן לטעון הזמנות";
    if (totalCount === 0) return "אין הזמנות בתצוגה";
    const from = (page - 1) * pageSize + 1;
    const to = Math.min(page * pageSize, totalCount);
    const base = `מציג ${from.toLocaleString("he-IL")}–${to.toLocaleString("he-IL")} מתוך ${totalCount.toLocaleString("he-IL")}`;
    if (activeKpiFilters.length === 0) return base;
    return `${base} · ${tableRows.length.toLocaleString("he-IL")} לאחר סינון ריבועים בעמוד`;
  }, [paginationLive, activeKpiFilters.length, tableRows.length, loadFailedLive, rows.length]);

  useEffect(() => {
    setListErr(loadError);
    setLoadFailedLive(loadFailed);
    if (!loadFailed) setListStale(false);
  }, [loadError, loadFailed]);

  useEffect(() => {
    if (loadError) return;
    const pending = recentLocalStatusRef.current;
    setRows((cur) => {
      const curById = new Map(cur.map((r) => [r.id, r]));
      const merged = orders.map((o) => {
        const local = pending.get(o.id);
        if (local && Date.now() - local.at < 15_000 && o.status !== local.status) {
          const prev = curById.get(o.id);
          const next = prev
            ? { ...prev, ...o, status: local.status }
            : { ...o, status: local.status };
          return recentLocalCompletedRef.current.has(o.id)
            ? next
            : { ...next, isCompleted: local.isCompleted };
        }
        if (local && o.status === local.status) pending.delete(o.id);
        return o;
      });
      return applyPendingOrderCompletion(merged, recentLocalCompletedRef.current);
    });
    setStatusSummaryLive(statusSummary);
    setPaginationLive(pagination);
    setResultSummaryLive(resultSummary);
    setFilterOptionsLive({
      createdByOptions: toolbarProps.createdByOptions,
      countryFilterOptions: toolbarProps.countryFilterOptions,
      paymentLocationOptions,
    });
  }, [loadError, orders, statusSummary, pagination, resultSummary, toolbarProps.createdByOptions, toolbarProps.countryFilterOptions, paymentLocationOptions]);

  const readExportSearchParams = useCallback((): Record<string, string | string[] | undefined> => {
    const sp = new URLSearchParams(typeof window !== "undefined" ? window.location.search : "");
    const raw: Record<string, string | string[] | undefined> = {};
    sp.forEach((v, k) => {
      raw[k] = v;
    });
    return raw;
  }, []);

  const completedFromUrl = searchParams.get("ordersCompleted") ?? "";
  useEffect(() => {
    setCompletedFilter(
      completedFromUrl === "done" || completedFromUrl === "not_done" || completedFromUrl === "all"
        ? completedFromUrl
        : "all",
    );
  }, [completedFromUrl]);

  const newOrder = useCallback(() => {
    if (!canCreateOrders) return;
    openWindow({ type: "orderCapture", props: { mode: "create" } });
  }, [canCreateOrders, openWindow]);

  const openCustomerFromCell = useCallback(
    (e: React.MouseEvent, customerId: string | null) => {
      e.preventDefault();
      e.stopPropagation();
      if (!canViewCustomerCard || !customerId) return;
      openWindow({ type: "customerCard", props: { customerId, customerName: "", initialTab: "details" } });
    },
    [canViewCustomerCard, openWindow],
  );

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg(null), 3800);
  }, []);

  const refreshList = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (refreshInFlightRef.current) {
        refreshQueuedRef.current = true;
        return;
      }
      refreshInFlightRef.current = true;
      setRefreshLoading(true);
      try {
        const result = await refreshOrdersListAction(readExportSearchParams());
        if (!result.ok) {
          const message = publicOrdersListLoadError(result.error);
          if (rowsRef.current.length > 0) {
            setListStale(true);
            setListErr(ORDERS_LIST_STALE_ERROR_HE);
          } else {
            setLoadFailedLive(true);
            setListErr(message);
          }
          return;
        }
        const data = result.data;
        setRows(applyPendingOrderCompletion(data.orders, recentLocalCompletedRef.current));
        setStatusSummaryLive(data.statusSummary);
        setPaginationLive(data.pagination);
        setResultSummaryLive(data.resultSummary);
        setFilterOptionsLive({
          createdByOptions: data.createdByOptions,
          countryFilterOptions: data.countryFilterOptions,
          paymentLocationOptions: data.paymentLocationOptions,
        });
        setListErr(null);
        setListStale(false);
        setLoadFailedLive(false);
        if (!opts?.silent) showToast("הנתונים עודכנו");
      } catch (err) {
        const message = publicOrdersListLoadError(err);
        if (rowsRef.current.length > 0) {
          setListStale(true);
          setListErr(ORDERS_LIST_STALE_ERROR_HE);
        } else {
          setLoadFailedLive(true);
          setListErr(message || ORDERS_LIST_LOAD_ERROR_HE);
        }
      } finally {
        refreshInFlightRef.current = false;
        setRefreshLoading(false);
        if (refreshQueuedRef.current) {
          refreshQueuedRef.current = false;
          void refreshList({ silent: true });
        }
      }
    },
    [readExportSearchParams, showToast],
  );

  useEffect(() => {
    const onOrdersRefresh = () => {
      void refreshList({ silent: true });
    };
    window.addEventListener(WEGO_ORDERS_LIST_REFRESH_EVENT, onOrdersRefresh);
    return () => window.removeEventListener(WEGO_ORDERS_LIST_REFRESH_EVENT, onOrdersRefresh);
  }, [refreshList]);

  const openOrderView = useCallback(
    (orderId: string) => {
      router.push(`/admin/orders/${orderId}`);
    },
    [router],
  );

  const openOrderOverlay = useCallback(
    (orderId: string, row?: OrderListRow) => {
      if (
        !canEditOrders ||
        (row &&
          !canUserEditOrder(
            { id: "ui", role: viewerIsAdmin ? "ADMIN" : "EMPLOYEE" },
            {
              status: row.status,
              isCompleted: row.isCompleted,
              cancelledEditUnlocked: row.editBadge === "unlock",
            },
          ))
      ) {
        router.push(`/admin/orders/${orderId}`);
        return;
      }
      if (row && !viewerIsAdmin) {
        const sens = row.status === OS.CANCELLED;
        if (sens) {
          if (row.editBadge === "unlock") {
            openWindow({ type: "orderCapture", props: { mode: "edit", orderId } });
            return;
          }
          if (row.editBadge === "pending") {
            setLockModal({
              kind: "prelock",
              variant: row.pendingEditOwnedByMe ? "pending_mine" : "pending_other",
              orderId,
              orderNumber: row.orderNumber,
              status: row.status,
            });
            return;
          }
          if (row.editBadge === "locked" || row.editBadge === "rejected") {
            setLockModal({
              kind: "prelock",
              variant: row.editBadge === "rejected" ? "rejected" : "locked",
              orderId,
              orderNumber: row.orderNumber,
              status: row.status,
            });
            return;
          }
        }
      }
      openWindow({ type: "orderCapture", props: { mode: "edit", orderId } });
    },
    [canEditOrders, openWindow, router, viewerIsAdmin],
  );

  const onRowStatusChange = useCallback(async (orderId: string, next: string) => {
    const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
    const t0 = now();
    let statusUpdateDbMs = 0;
    let statusUpdateUiMs = 0;
    const statusRefreshMs = 0;
    setListErr(null);
    const prevRow = rows.find((r) => r.id === orderId);
    if (!prevRow || prevRow.status === next) return;
    let prevSnapshot: OrderListRow[] = [];
    const nextIsCompleted = next === OS.COMPLETED ? prevRow.isCompleted : false;
    recentLocalStatusRef.current.set(orderId, { status: next, isCompleted: nextIsCompleted, at: Date.now() });
    const uiT0 = now();
    setRows((cur) => {
      prevSnapshot = cur;
      return cur.map((r) =>
        r.id === orderId
          ? { ...r, status: next, ...(next !== OS.COMPLETED ? { isCompleted: false } : {}) }
          : r,
      );
    });
    const orderTotalUsd = parseNumeric(prevRow.totalAmountUsd) ?? 0;
    setStatusSummaryLive((summary) =>
      adjustStatusSummaryForStatusChange(summary, prevRow.status, next, orderTotalUsd),
    );
    if (!explicitCancelledFilter && prevRow.status !== OS.CANCELLED && next === OS.CANCELLED) {
      setPaginationLive((cur) => {
        const totalCount = Math.max(0, cur.totalCount - 1);
        return {
          ...cur,
          totalCount,
          totalPages: Math.max(1, Math.ceil(totalCount / Math.max(1, cur.pageSize))),
        };
      });
    }
    setStatusSummaryLive((summary) =>
      adjustOperationalCompletedSummary(summary, {
        wasCompleted: prevRow.isCompleted,
        nextCompleted: nextIsCompleted,
        totalUsd: orderTotalUsd,
      }),
    );
    statusUpdateUiMs += now() - uiT0;
    const dbT0 = now();
    const res = await fetch("/api/orders/status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ orderId, status: next }),
    })
      .then(async (r) => ((await r.json().catch(() => null)) as { ok: boolean; error?: string; debtWithdrawalUsd?: number }) ?? { ok: false, error: "שגיאה" })
      .catch(() => ({ ok: false, error: "שגיאה בשמירה" }));
    statusUpdateDbMs += now() - dbT0;
    if (!res.ok) {
      recentLocalStatusRef.current.delete(orderId);
      const uiRollbackT0 = now();
      setRows(prevSnapshot);
      setStatusSummaryLive((summary) =>
        adjustStatusSummaryForStatusChange(summary, next, prevRow.status, orderTotalUsd),
      );
      if (!explicitCancelledFilter && prevRow.status !== OS.CANCELLED && next === OS.CANCELLED) {
        setPaginationLive((cur) => {
          const totalCount = cur.totalCount + 1;
          return {
            ...cur,
            totalCount,
            totalPages: Math.max(1, Math.ceil(totalCount / Math.max(1, cur.pageSize))),
          };
        });
      }
      setStatusSummaryLive((summary) =>
        adjustOperationalCompletedSummary(summary, {
          wasCompleted: nextIsCompleted,
          nextCompleted: prevRow.isCompleted,
          totalUsd: orderTotalUsd,
        }),
      );
      statusUpdateUiMs += now() - uiRollbackT0;
      setListErr(res.error ?? "שגיאה בשמירה");
      const totalMs = Math.round(now() - t0);
      if (process.env.NODE_ENV === "development" || totalMs > 300) {
        console.table({
          statusUpdateDbMs: Math.round(statusUpdateDbMs),
          statusUpdateUiMs: Math.round(statusUpdateUiMs),
          statusRefreshMs,
          totalMs,
        });
      }
      return;
    }
    if (next === OS.DEBT_WITHDRAWAL && "debtWithdrawalUsd" in res && typeof res.debtWithdrawalUsd === "number") {
      const uiDwT0 = now();
      setRows((cur) =>
        cur.map((r) => {
          if (r.id !== orderId) return r;
          // B: DW remaining display = collectible 0 (same as orders-list-data).
          return {
            ...r,
            balanceUsd: fmtUsd(0),
          };
        }),
      );
      statusUpdateUiMs += now() - uiDwT0;
    }
    window.dispatchEvent(new CustomEvent("wego:balances-refresh"));
    dispatchOrdersListRefresh({ orderId });

    const totalMs = Math.round(now() - t0);
    if (process.env.NODE_ENV === "development" || totalMs > 300) {
      console.table({
        statusUpdateDbMs: Math.round(statusUpdateDbMs),
        statusUpdateUiMs: Math.round(statusUpdateUiMs),
        statusRefreshMs,
        totalMs,
      });
    }
  }, [rows, explicitCancelledFilter]);

  const onRowCompletedChange = useCallback(
    async (orderId: string, next: boolean) => {
      const row = rows.find((r) => r.id === orderId);
      if (!row) return;
      if (!canToggleOrderOperationCompleted(row.status)) {
        setListErr(ORDER_OPERATION_COMPLETED_STATUS_ERROR);
        return;
      }
      setListErr(null);
      const prevSnapshot = rows;
      const rowTotalUsd = parseNumeric(row.totalAmountUsd) ?? 0;
      recentLocalCompletedRef.current.set(orderId, { isCompleted: next, at: Date.now() });
      setRows((cur) =>
        cur
          .map((r) => (r.id === orderId ? { ...r, isCompleted: next } : r))
          .filter((r) => {
            if (completedFilter === "all") return true;
            if (completedFilter === "done") return r.isCompleted;
            return !r.isCompleted;
          }),
      );
      setStatusSummaryLive((summary) =>
        adjustOperationalCompletedSummary(summary, {
          wasCompleted: row.isCompleted,
          nextCompleted: next,
          totalUsd: rowTotalUsd,
        }),
      );
      setBusyId(orderId);
      const res = await updateOrderCompletedFlagAction(orderId, next);
      setBusyId(null);
      if (!res.ok) {
        recentLocalCompletedRef.current.delete(orderId);
        setRows(prevSnapshot);
        setStatusSummaryLive((summary) =>
          adjustOperationalCompletedSummary(summary, {
            wasCompleted: next,
            nextCompleted: row.isCompleted,
            totalUsd: rowTotalUsd,
          }),
        );
        setListErr(res.error);
      } else {
        recentLocalCompletedRef.current.set(orderId, { isCompleted: res.isCompleted, at: Date.now() });
        setRows((cur) =>
          cur.map((r) => (r.id === orderId ? { ...r, isCompleted: res.isCompleted } : r)),
        );
        showToast(res.isCompleted ? "ההזמנה סומנה כהושלמה" : "סימון הושלם בוטל");
        dispatchOrderCompletionChanged({ orderId, isCompleted: res.isCompleted });
        dispatchOrdersListRefresh({ orderId });
      }
    },
    [rows, completedFilter, showToast],
  );

  const onRowPaymentMethodChange = useCallback(
    async (orderId: string, raw: string) => {
      const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
      const t0 = now();
      let paymentMethodUpdateMs = 0;
      let tableRefreshMs = 0;
      let kpiRefreshMs = 0;
      let renderMs = 0;
      setListErr(null);
      const next = raw ? (raw as PaymentMethod) : null;
      const prevSnapshot = rows;
      const uiT0 = now();
      setRows((cur) => cur.map((r) => (r.id === orderId ? { ...r, paymentType: next } : r)));
      renderMs += now() - uiT0;
      setBusyId(orderId);
      const reqT0 = now();
      const res = await fetch("/api/orders/payment-method", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ orderId, paymentMethod: next }),
      })
        .then(async (r) => ((await r.json().catch(() => null)) as any) ?? { ok: false, error: "שגיאה" })
        .catch(() => ({ ok: false, error: "שגיאה בשמירה" }));
      paymentMethodUpdateMs += now() - reqT0;
      setBusyId(null);
      if (!res.ok) {
        const uiRollbackT0 = now();
        setRows(prevSnapshot);
        renderMs += now() - uiRollbackT0;
        setListErr(res.error);
        const totalMs = Math.round(now() - t0);
        if (process.env.NODE_ENV === "development" || totalMs > 500) {
          console.table({
            paymentMethodUpdateMs: Math.round(paymentMethodUpdateMs),
            tableRefreshMs: Math.round(tableRefreshMs),
            kpiRefreshMs: Math.round(kpiRefreshMs),
            renderMs: Math.round(renderMs),
            totalMs,
          });
        }
        return;
      }

      dispatchOrdersListRefresh({ orderId });
      requestAnimationFrame(() => {
        const totalMs = Math.round(now() - t0);
        if (process.env.NODE_ENV === "development" || totalMs > 500) {
          console.table({
            paymentMethodUpdateMs: Math.round(paymentMethodUpdateMs),
            tableRefreshMs: Math.round(tableRefreshMs),
            kpiRefreshMs: Math.round(kpiRefreshMs),
            renderMs: Math.round(renderMs),
            totalMs,
          });
        }
      });
    },
    [rows, refreshList],
  );

  const onRowPaymentLocationChange = useCallback(
    async (orderId: string, locId: string) => {
      setListErr(null);
      const nextId = locId || null;
      const nextLabel = nextId ? paymentLocationLabelById.get(nextId) ?? null : null;
      const prevSnapshot = rows;
      setRows((cur) =>
        cur.map((r) =>
          r.id === orderId
            ? { ...r, paymentLocationId: nextId, paymentLocationName: nextLabel }
            : r,
        ),
      );
      setBusyId(orderId);
      const res = await updateOrderListPaymentLocationAction(orderId, nextId);
      setBusyId(null);
      if (!res.ok) {
        setRows(prevSnapshot);
        setListErr(res.error);
      } else {
        void refreshList({ silent: true });
      }
    },
    [rows, paymentLocationLabelById, refreshList],
  );

  const exportFilenameBase = useMemo(() => {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const range = `${dateRange.fromYmd}_${dateRange.toYmd}`;
    return `orders_${range}_${stamp}`;
  }, [dateRange.fromYmd, dateRange.toYmd]);

  const downloadCsv = useCallback(
    (csv: string, suffix: string) => {
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${exportFilenameBase}_${suffix}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    },
    [exportFilenameBase],
  );

  const previewOrdersPdfHtml = useCallback((html: string, filename: string) => {
    openPdfPreview({ html, filename });
  }, []);

  const runPdfExport = useCallback(
    async (preset: OrdersListExportPreset) => {
      setListErr(null);
      setPdfLoading(true);
      try {
        const res = await exportOrdersListPdfHtmlAction(
          readExportSearchParams(),
          preset,
          activeKpiFilters,
        );
        if (!res.ok) {
          setListErr(res.error);
          return;
        }
        previewOrdersPdfHtml(res.html, `${exportFilenameBase}.html`);
      } catch {
        setListErr("לא ניתן להפיק PDF — אנא נסו שוב.");
      } finally {
        setPdfLoading(false);
      }
    },
    [previewOrdersPdfHtml, readExportSearchParams, activeKpiFilters, exportFilenameBase],
  );

  const runExcelExport = useCallback(
    async (preset: OrdersListExportPreset) => {
      setListErr(null);
      setExcelLoading(true);
      try {
        const res = await exportOrdersListExcelCsvAction(
          readExportSearchParams(),
          preset,
          activeKpiFilters,
        );
        if (!res.ok) {
          setListErr(res.error);
          return;
        }
        downloadCsv(res.csv, res.filenameHint);
      } catch {
        setListErr("לא ניתן להפיק Excel — אנא נסו שוב.");
      } finally {
        setExcelLoading(false);
      }
    },
    [downloadCsv, readExportSearchParams, activeKpiFilters],
  );

  const toolbarPropsLive = useMemo(
    () => ({
      ...toolbarProps,
      createdByOptions: filterOptionsLive.createdByOptions,
      countryFilterOptions: filterOptionsLive.countryFilterOptions,
      paymentLocationOptions: filterOptionsLive.paymentLocationOptions,
    }),
    [toolbarProps, filterOptionsLive],
  );

  const createdByOptionsMerged = useMemo(() => {
    const map = new Map<string, string>();
    for (const opt of toolbarPropsLive.createdByOptions) {
      map.set(opt.id, opt.label);
    }
    for (const o of orders) {
      if (o.createdById) {
        map.set(o.createdById, o.createdByName?.trim() || o.createdById);
      }
    }
    for (const id of toolbarPropsLive.createdByIds) {
      if (!map.has(id)) {
        map.set(id, "עובד נבחר");
      }
    }
    return [...map.entries()]
      .map(([id, label]) => ({ id, label }))
      .sort((a, b) => a.label.localeCompare(b.label, "he"));
  }, [orders, toolbarPropsLive.createdByIds, toolbarPropsLive.createdByOptions]);

  const countryFilterOptionsMerged = useMemo(() => {
    const set = new Set<string>();
    for (const opt of toolbarPropsLive.countryFilterOptions) {
      set.add(opt.value);
    }
    for (const o of orders) {
      if (o.sourceCountry) set.add(o.sourceCountry);
    }
    for (const value of toolbarPropsLive.countryFilter) {
      set.add(value);
    }
    return [...set].map((value) => ({ value }));
  }, [
    orders,
    toolbarPropsLive.countryFilter,
    toolbarPropsLive.countryFilterOptions,
  ]);

  const openPaymentForOrder = useCallback(
    (row: OrderListRow) => {
      if (!canReceivePayments) return;
      openWindow({
        type: "paymentsUpdated",
        props: {
          orderId: row.id,
          orderNumber: row.orderNumber,
          customerId: row.customerId,
          customerName: row.customerName,
        },
      });
    },
    [canReceivePayments, openWindow],
  );

  const hasUrlFilters = useCallback((): boolean => {
    if (typeof window === "undefined") return false;
    const sp = new URLSearchParams(window.location.search);
    const filterKeys = [
      "ordersCustomer",
      "ordersOrderNum",
      "ordersPhone",
      "status",
      "ordersCountry",
      "paymentType",
      "paymentLocation",
      "createdBy",
      "amountMin",
      "amountMax",
      ORDERS_KPI_PARAM,
    ];
    if (filterKeys.some((k) => sp.get(k))) return true;
    if (sp.get("ordersOpenOnly") === "1" || sp.get("ordersReadyOnly") === "1") return true;
    const oc = sp.get("ordersCompleted");
    if (oc === "done" || oc === "not_done") return true;
    return false;
  }, []);

  const listEmptyContent = useMemo((): ListEmptyContent | null => {
    if ((listErr || loadFailedLive) && rows.length === 0) {
      return {
        kind: "error",
        title: "לא ניתן לטעון את הזמנות השבוע.",
        body: listErr || ORDERS_LIST_LOAD_ERROR_HE,
        action: () => {
          void refreshList();
        },
        actionLabel: "נסה שוב",
      };
    }
    if ((refreshLoading || weekDataPending) && rows.length === 0) {
      return { kind: "loading" as const, title: "טוען הזמנות…", body: "", action: null, actionLabel: "" };
    }
    if (weekDataPending) return null;
    if (rows.length === 0) {
      if (hasUrlFilters() || completedFilter !== "all" || activeKpiFilters.length > 0) {
        return {
          kind: "filtered" as const,
          title: "אין הזמנות בהתאם לסינון הנוכחי",
          body: "נסו לנקות מסננים או לעבור לשבוע אחר.",
          action: clearStatusKpiFilters,
          actionLabel: "נקה הכל",
        };
      }
      return {
        kind: "empty" as const,
        title: `אין הזמנות בשבוע ${dateRange.ahWeekSelect || dateRange.weekCode || ""}`,
        body: "ניתן ליצור הזמנה חדשה או לעבור לשבוע אחר.",
        action: canCreateOrders ? newOrder : undefined,
        actionLabel: canCreateOrders ? "+ הזמנה חדשה" : "",
      };
    }
    if (tableRows.length === 0) {
      return {
        kind: "filtered" as const,
        title: "אין הזמנות לפי סינון הסטטוס שנבחר",
        body: "לחצו על «הכל» או נקו את המסננים.",
        action: clearStatusKpiFilters,
        actionLabel: "נקה הכל",
      };
    }
    return null;
  }, [
    listErr,
    loadFailedLive,
    refreshLoading,
    weekDataPending,
    rows.length,
    tableRows.length,
    hasUrlFilters,
    completedFilter,
    activeKpiFilters.length,
    clearStatusKpiFilters,
    dateRange.ahWeekSelect,
    dateRange.weekCode,
    canCreateOrders,
    newOrder,
    refreshList,
  ]);

  const pageHeaderActions = (
    <div className="adm-orders-page-header__actions" role="group" aria-label="פעולות רשימה">
      {canCreateOrders ? (
        <button type="button" className="adm-btn adm-btn--primary adm-btn--dense" onClick={newOrder}>
          <Plus size={15} strokeWidth={2.2} aria-hidden />
          הזמנה חדשה
        </button>
      ) : null}
      <button
        type="button"
        className="adm-btn adm-btn--ghost adm-btn--dense"
        onClick={() => void refreshList()}
        disabled={refreshLoading}
        aria-busy={refreshLoading}
      >
        {refreshLoading ? <span className="payment-modal-save-spinner adm-orders-refresh-spinner" aria-hidden /> : null}
        רענון
      </button>
      <OrdersListExportSplitButton
        variant="pdf"
        disabled={pdfLoading}
        onQuickExport={() => void runPdfExport("screen_filter")}
        onSelect={(preset) => void runPdfExport(preset)}
      />
      <OrdersListExportSplitButton
        variant="excel"
        disabled={excelLoading}
        onQuickExport={() => void runExcelExport("screen_filter")}
        onSelect={(preset) => void runExcelExport(preset)}
      />
    </div>
  );

  const filterLeadingActions = null;

  const kpiExportActions = null;

  return (
    <div className="adm-orders-work adm-orders-work--v3">
      <header className="adm-orders-page-header" dir="rtl">
        <h1 className="adm-orders-page-header__title">רשימת הזמנות</h1>
        {pageHeaderActions}
      </header>

      <Suspense fallback={<div className="ofb-skel" aria-hidden />}>
          <OrdersListToolbar
            key={`${toolbarPropsLive.ahWeekSelect}|${toolbarPropsLive.fromYmd}|${toolbarPropsLive.toYmd}`}
            {...toolbarPropsLive}
            createdByOptions={createdByOptionsMerged}
            countryFilterOptions={countryFilterOptionsMerged}
            leadingActions={filterLeadingActions}
            exportActions={kpiExportActions}
          />
        </Suspense>

      <div className="adm-orders-main-panel" dir="rtl">
        <div className="adm-orders-action-kpi-row">
          <div
            className="adm-orders-status-kpi adm-orders-status-kpi--board"
            aria-label="סיכומים לפי סטטוס — לחיצה מסננת את הטבלה"
          >
            <OrderStatusKpiButton
              title="הכל"
              toneClass="adm-status-card--all"
              count={statusSummaryLive.all.count}
              totalUsd={statusSummaryLive.all.totalUsd}
              active={statusKpiAllActive}
              isAll
              icon={LayoutGrid}
              onClick={clearStatusKpiFilters}
              ariaLabel={`הכל — ${statusKpiAllActive ? "מציג את כל ההזמנות" : "לחיצה לאיפוס סינון סטטוס והצגת כל ההזמנות"}`}
            />
            {statusKpiCards.map((card) => {
              const active = activeKpiFilters.includes(card.key);
              return (
                <OrderStatusKpiButton
                  key={card.key}
                  title={card.title}
                  toneClass={card.tone}
                  count={card.bucket.count}
                  totalUsd={card.bucket.totalUsd}
                  active={active}
                  icon={card.icon}
                  onClick={() => toggleKpiFilter(card.key)}
                  ariaLabel={`${card.title} — ${active ? "סינון פעיל, לחיצה לביטול" : "לחיצה להוספה לסינון"}`}
                />
              );
            })}
          </div>
        </div>

        {activeKpiFilters.length > 0 ? (
          <div className="ofb-chips adm-orders-kpi-chips" dir="rtl" aria-label="מסנני סטטוס פעילים">
            <span className="adm-orders-kpi-chips__label">מסננים פעילים:</span>
            {activeKpiFilters.map((key) => (
              <button
                key={key}
                type="button"
                className="ofb-chips__chip"
                onClick={() => toggleKpiFilter(key)}
                title="הסר סינון"
              >
                <span>{ordersKpiLabel(key)}</span>
                <span aria-hidden>×</span>
              </button>
            ))}
          </div>
        ) : null}

        {(listErr || listStale) && rows.length > 0 ? (
          <div className="adm-orders-inline-err adm-orders-inline-err--block" role="alert">
            <strong>
              {listStale
                ? "הנתונים טרם עודכנו."
                : loadFailedLive
                  ? "לא ניתן לטעון את הזמנות השבוע."
                  : "הפעולה לא הושלמה."}
            </strong>
            <p>{listErr}</p>
            <button type="button" className="adm-btn adm-btn--ghost adm-btn--dense" onClick={() => void refreshList()}>
              נסה שוב
            </button>
          </div>
        ) : null}

        <div
          className="adm-orders-table-host mobile-table-wrapper adm-table-excel-wrap adm-table-excel-wrap--orders"
          aria-busy={weekDataPending || refreshLoading}
        >
        <table className="adm-table-excel adm-table-excel--orders adm-table-excel--orders-v3">
          <thead>
            <tr>
              <th className="adm-ord-col-num">מזהה הזמנה</th>
              <th className="adm-ord-col-date">תאריך</th>
              <th className="adm-ord-col-week">שבוע</th>
              <th className="adm-ord-col-ccode">קוד לקוח</th>
              <th className="adm-ord-col-cust">שם לקוח</th>
              <th className="adm-ord-col-money adm-ord-col-money--deal" dir="ltr">
                <span className="adm-ord-th-stack adm-ord-th-stack--deal">
                  <span>סכום לפני עמלה</span>
                  <span>($)</span>
                </span>
              </th>
              <th className="adm-ord-col-money adm-ord-col-money--total" dir="ltr">
                <span className="adm-ord-th-stack">
                  <span>סכום כולל</span>
                  <span>עמלה ($)</span>
                </span>
              </th>
              <th className="adm-ord-col-completed">הושלם</th>
              <th className="adm-ord-col-status">סטטוס הזמנה</th>
              <th className="adm-ord-col-meta adm-ord-col-pay">צורת תשלום</th>
              <th className="adm-ord-col-actions">פעולות</th>
            </tr>
          </thead>
          <tbody>
            {tableRows.length === 0 ? (
              <tr>
                <td colSpan={10} className="adm-table-empty adm-table-empty--rich">
                  {listEmptyContent ? (
                    <div className={`adm-orders-empty-in-table adm-orders-empty-in-table--${listEmptyContent.kind}`} role="status">
                      <strong>{listEmptyContent.title}</strong>
                      {listEmptyContent.body ? <p>{listEmptyContent.body}</p> : null}
                      {listEmptyContent.action && listEmptyContent.actionLabel ? (
                        <button
                          type="button"
                          className={`adm-btn adm-btn--${listEmptyContent.kind === "empty" ? "primary" : "ghost"} adm-btn--dense`}
                          onClick={listEmptyContent.action}
                        >
                          {listEmptyContent.actionLabel}
                        </button>
                      ) : null}
                    </div>
                  ) : (
                    "—"
                  )}
                </td>
              </tr>
            ) : (
              tableRows.map((o) => {
                const selVal = o.status?.trim() ? o.status : OS.OPEN;
                const editBadgeUi = o.editBadge ? orderEditBadgeLabel(o.editBadge, o.status) : null;
                return (
                  <tr
                    key={o.id}
                    className={`adm-table-excel-row ${orderListRowToneClass(o.status)}`}
                    onClick={() => openOrderOverlay(o.id, o)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        openOrderOverlay(o.id, o);
                      }
                    }}
                    tabIndex={0}
                    role="button"
                  >
                    <td dir="ltr" className="adm-table-excel-num adm-ord-col-num">
                      <button
                        type="button"
                        className="adm-table-excel-link adm-table-excel-link--btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          openOrderOverlay(o.id, o);
                        }}
                      >
                        {o.orderNumber ?? "—"}
                        {editBadgeUi ? (
                          <span className={`adm-order-edit-badge ${editBadgeUi.cls}`} title={editBadgeUi.text}>
                            {editBadgeUi.tone === "locked" ? (
                              <LockKeyhole size={13} strokeWidth={1.75} aria-hidden />
                            ) : (
                              <span className={`adm-order-edit-badge-dot adm-order-edit-badge-dot--${editBadgeUi.tone}`} aria-hidden />
                            )}
                            {editBadgeUi.text}
                          </span>
                        ) : null}
                      </button>
                    </td>
                    <td className="adm-table-excel-date adm-ord-col-date" dir="ltr">
                      {o.orderDateTime ?? o.orderDateYmd ?? "—"}
                    </td>
                    <td dir="ltr" className="adm-ord-col-week adm-table-excel-week">
                      {o.weekCode ?? "—"}
                    </td>
                    <td dir="ltr" className="adm-ord-col-ccode adm-table-excel-ccode">
                      {o.customerCode ?? "—"}
                    </td>
                    <td className="adm-table-excel-cust adm-ord-col-cust" title={[o.customerName, o.customerPhone ? `טלפון: ${o.customerPhone}` : null].filter(Boolean).join(" · ") || undefined}>
                      {canViewCustomerCard && o.customerId ? (
                        <button
                          type="button"
                          className="adm-table-excel-cust-btn adm-ord-ellipsis"
                          title={o.customerName ?? undefined}
                          onClick={(e) => openCustomerFromCell(e, o.customerId)}
                        >
                          {o.customerName ?? "—"}
                        </button>
                      ) : (
                        <strong className="adm-table-excel-cust-strong adm-ord-ellipsis" title={o.customerName ?? undefined}>
                          {o.customerName ?? "—"}
                        </strong>
                      )}
                    </td>
                    <td
                      dir="ltr"
                      className={[
                        "adm-table-excel-money",
                        "adm-ord-col-money",
                        "adm-ord-col-money--deal",
                        formatOrdersListMoney(o, "deal").debtWithdrawal ? "adm-ord-money--debt-withdrawal" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      title={
                        o.commissionBaseUsd
                          ? `עמלה מקורית: ${o.commissionBaseUsd}`
                          : o.commissionAmountUsd
                            ? `עמלה: ${o.commissionAmountUsd}`
                            : undefined
                      }
                    >
                      <strong className="adm-ord-deal-amount">{formatOrdersListMoney(o, "deal").text}</strong>
                    </td>
                    <td
                      dir="ltr"
                      className={[
                        "adm-table-excel-money",
                        "adm-table-excel-money--usd",
                        "adm-table-excel-money--strong",
                        "adm-ord-col-money",
                        "adm-ord-col-money--total",
                        formatOrdersListMoney(o, "total").debtWithdrawal ? "adm-ord-money--debt-withdrawal" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                    >
                      <div className="adm-ord-total-stack">
                        <span>{formatOrdersListMoney(o, "total").text}</span>
                        {o.commissionHasAdjustments && o.commissionAmountUsd ? (
                          <CommissionAmountButton
                            amountUsd={parseMoneyStringOrZero(o.commissionAmountUsd)}
                            changed
                            showLabel
                            compact
                            title="פירוט עמלות"
                            onClick={() => openCommissionDetail(o)}
                          />
                        ) : null}
                      </div>
                    </td>
                    <td className="adm-ord-col-completed" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className={[
                          "adm-order-completed-check",
                          o.isCompleted ? "adm-order-completed-check--done" : "",
                          !canEditOrders || busyId === o.id || !!o.quickStatusLocked || !canToggleOrderOperationCompleted(o.status)
                            ? "adm-order-completed-check--disabled"
                            : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                        disabled={!canEditOrders || busyId === o.id || !!o.quickStatusLocked || !canToggleOrderOperationCompleted(o.status)}
                        aria-pressed={o.isCompleted}
                        aria-label={o.isCompleted ? "סמן כהזמנה לא הושלמה" : "סמן כהזמנה שהושלמה"}
                        title={!canToggleOrderOperationCompleted(o.status) ? ORDER_OPERATION_COMPLETED_STATUS_ERROR : undefined}
                        onClick={() => void onRowCompletedChange(o.id, !o.isCompleted)}
                      >
                        <span aria-hidden>{o.isCompleted ? "☑" : "☐"}</span>
                        <span>{o.isCompleted ? "הושלם" : "לא הושלם"}</span>
                      </button>
                    </td>
                    <td className="adm-table-excel-status-cell adm-ord-col-status" onClick={(e) => e.stopPropagation()}>
                      <OrderStatusSelect
                        variant="table"
                        className="adm-table-status-sel"
                        value={selVal}
                        includeCurrentValue
                        disabled={!canEditOrders || !!o.quickStatusLocked || isOrderOperationCompleted(o)}
                        aria-label="סטטוס הזמנה"
                        onChange={(v) => void onRowStatusChange(o.id, v)}
                      />
                    </td>
                    <td className="adm-ord-col-meta adm-ord-col-pay" onClick={(e) => e.stopPropagation()}>
                      <select
                        className="adm-pay-sel adm-pay-sel--neutral"
                        value={(o.paymentType as string | null) ?? ""}
                        disabled={!canEditOrders || busyId === o.id || !!o.quickStatusLocked || isOrderOperationCompleted(o)}
                        aria-label="צורת תשלום"
                        title={o.paymentFormTooltip ?? undefined}
                        onChange={(e) => void onRowPaymentMethodChange(o.id, e.target.value)}
                      >
                        <option value="">בחר צורת תשלום</option>
                        {paymentMethodOptionsForValue((o.paymentType as string | null) ?? undefined).map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="adm-ord-col-actions" onClick={(e) => e.stopPropagation()}>
                      <OrderRowActionsMenu
                        row={o}
                        canEditOrders={canEditOrders}
                        viewerIsAdmin={viewerIsAdmin}
                        canReceivePayments={canReceivePayments}
                        onView={(row) => openOrderView(row.id)}
                        onEdit={(row) => openOrderOverlay(row.id, row)}
                        onPayment={openPaymentForOrder}
                      />
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>

        <div className="adm-orders-mobile-cards" aria-label="רשימת הזמנות">
          {tableRows.length === 0 ? (
            listEmptyContent ? (
              <div className={`adm-orders-empty-in-table adm-orders-empty-in-table--${listEmptyContent.kind}`} role="status">
                <strong>{listEmptyContent.title}</strong>
                {listEmptyContent.body ? <p>{listEmptyContent.body}</p> : null}
                {listEmptyContent.action && listEmptyContent.actionLabel ? (
                  <button
                    type="button"
                    className={`adm-btn adm-btn--${listEmptyContent.kind === "empty" ? "primary" : "ghost"} adm-btn--dense`}
                    onClick={listEmptyContent.action}
                  >
                    {listEmptyContent.actionLabel}
                  </button>
                ) : null}
              </div>
            ) : (
              <p className="adm-orders-mobile-cards__empty">—</p>
            )
          ) : (
            tableRows.map((o) => (
              <article key={`m-${o.id}`} className="adm-orders-mobile-card">
                <div className="adm-orders-mobile-card__head">
                  <button type="button" className="adm-orders-mobile-card__num" onClick={() => openOrderOverlay(o.id, o)}>
                    {o.orderNumber ?? "—"}
                  </button>
                </div>
                <div className="adm-orders-mobile-card__cust">{o.customerName ?? "—"}</div>
                <div className="adm-orders-mobile-card__deal" dir="ltr">
                  <span>סכום לפני עמלה</span>
                  <strong className="adm-ord-deal-amount">{formatOrdersListMoney(o, "deal").text}</strong>
                </div>
                <div className="adm-orders-mobile-card__meta">
                  <span>{o.orderDateYmd ?? "—"}</span>
                  <span dir="ltr">{formatOrdersListMoney(o, "total").text}</span>
                  {o.commissionHasAdjustments && o.commissionAmountUsd ? (
                    <CommissionAmountButton
                      amountUsd={parseMoneyStringOrZero(o.commissionAmountUsd)}
                      changed
                      showLabel
                      compact
                      title="פירוט עמלות"
                      onClick={() => openCommissionDetail(o)}
                    />
                  ) : null}
                </div>
                <div className="adm-orders-mobile-card__foot">
                  <button
                    type="button"
                    className={[
                      "adm-order-completed-check",
                      o.isCompleted ? "adm-order-completed-check--done" : "",
                      !canEditOrders || busyId === o.id || !!o.quickStatusLocked || !canToggleOrderOperationCompleted(o.status)
                        ? "adm-order-completed-check--disabled"
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    disabled={!canEditOrders || busyId === o.id || !!o.quickStatusLocked || !canToggleOrderOperationCompleted(o.status)}
                    aria-pressed={o.isCompleted}
                    aria-label={o.isCompleted ? "סמן כהזמנה לא הושלמה" : "סמן כהזמנה שהושלמה"}
                    onClick={() => void onRowCompletedChange(o.id, !o.isCompleted)}
                  >
                    <span aria-hidden>{o.isCompleted ? "☑" : "☐"}</span>
                    <span>{o.isCompleted ? "הושלם" : "לא הושלם"}</span>
                  </button>
                  <OrderStatusSelect
                    variant="table"
                    className="adm-table-status-sel"
                    value={o.status?.trim() ? o.status : OS.OPEN}
                    includeCurrentValue
                    disabled={!canEditOrders || !!o.quickStatusLocked || isOrderOperationCompleted(o)}
                    aria-label="סטטוס הזמנה"
                    onChange={(v) => void onRowStatusChange(o.id, v)}
                  />
                  <OrderRowActionsMenu
                    row={o}
                    canEditOrders={canEditOrders}
                    viewerIsAdmin={viewerIsAdmin}
                    canReceivePayments={canReceivePayments}
                    onView={(row) => openOrderView(row.id)}
                    onEdit={(row) => openOrderOverlay(row.id, row)}
                    onPayment={openPaymentForOrder}
                  />
                </div>
              </article>
            ))
          )}
        </div>
        </div>

        {resultSummaryLive && !listEmptyContent ? (
          <OrdersResultSummaryTable
            summary={resultSummaryLive}
            selectedCount={activeKpiFilters.length}
          />
        ) : null}

        <OrdersListPaginationBar pagination={paginationLive} label={paginationLabel} />

        <p className="adm-orders-hint">
          {canEditOrders
            ? viewerIsAdmin
              ? "לחיצה על שורה פותחת עריכת הזמנה (חלון)."
              : "לחיצה על שורה פותחת עריכה, או מודל בקשת אישור להזמנות בוצע/מבוטל לפי הרשאות."
            : "לחיצה על שורה פותחת את דף ההזמנה."}
        </p>
      </div>

      <OrderEditLockGateModal
        open={!!lockModal}
        payload={lockModal}
        onClose={() => setLockModal(null)}
        onToast={showToast}
        onAfterRequestSent={() => {
          void refreshList();
        }}
      />
      <OrderCommissionDetailModal
        open={orderCommissionDetail != null}
        orderId={orderCommissionDetail?.orderId ?? null}
        orderNumber={orderCommissionDetail?.orderNumber}
        preview={
          orderCommissionDetail
            ? {
                baseCommissionUsd: orderCommissionDetail.baseCommissionUsd,
                adjustmentsUsd: orderCommissionDetail.adjustmentsUsd,
                currentCommissionUsd: orderCommissionDetail.currentCommissionUsd,
              }
            : null
        }
        onClose={() => setOrderCommissionDetail(null)}
        onOpenPayment={(paymentId) => {
          setOrderCommissionDetail(null);
          openWindow({ type: "paymentsUpdated", props: { paymentId } });
        }}
      />
      {toastMsg ? (
        <div className="adm-toast" role="status" aria-live="polite">
          {toastMsg}
        </div>
      ) : null}
    </div>
  );
}
