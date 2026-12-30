"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { PM } from "@/lib/payment-method-slugs";
import { isDebtWithdrawalOrderStatus } from "@/lib/debt-withdrawal-order";
import { OS } from "@/lib/order-status-slugs";
import { ORDER_OPERATION_COMPLETED_READONLY_ERROR, isOrderOperationCompleted } from "@/lib/order-completion-lock";
import {
  dispatchOrdersListRefresh,
  WEGO_ORDER_COMPLETION_CHANGED_EVENT,
  type OrderCompletionChangedDetail,
} from "@/lib/orders-list-refresh-bus";
import { computeOrderCaptureMoneyBreakdown } from "@/lib/order-usd-payment-model";
import {
  type OrderCapturePaymentLineCurrency,
  type OrderCapturePaymentRow,
} from "@/components/admin/OrderCapturePaymentsSection";
import {
  CalendarDays,
  DollarSign,
  FileText,
  Globe2,
  Hash,
  Lock,
  Percent,
  Phone,
  Plus,
  Save,
  Search,
  User,
} from "lucide-react";
import {
  getOrderForWorkPanelAction,
  listCustomersForOrderQuickPickAction,
  submitOrderUpdateRequestAction,
  type CaptureState,
  type CustomerSearchRow,
  type OrderWorkPanelPayload,
} from "@/app/admin/capture/actions";
import type { ClientCreateResult } from "@/app/admin/customers/ledger-types";
import type { CustomerExtrasPayload } from "@/app/api/customers/extras/route";
import { OrderEditRequestStatus } from "@prisma/client";
import { useAdminWindows } from "@/components/admin/AdminWindowProvider";
import type { AdminToastFn } from "@/components/admin/AdminNavShell";
import { useAdminGlobal } from "@/components/admin/AdminGlobalContext";
import Card from "@/components/ui/Card";
import { MoneyInput } from "@/components/ui/MoneyInput";
import { AnimatedMoneyValue } from "@/components/ui/AnimatedMoneyValue";
import { CustomerBalanceView } from "@/components/ui/CustomerBalanceView";
import { balanceAmountClass, balanceToneFromOpenRemaining } from "@/lib/balance-color";
import { parseBalanceAmountString } from "@/lib/customer-balance";
import { formatMoneyAmount, formatUsdDisplay, parseMoneyString } from "@/lib/money-format";
import type { OrderCaptureWindowProps } from "@/lib/admin-windows";
import { attachDraftDocumentsAction, discardDraftDocumentsAction } from "@/app/admin/documents/actions";
import { DocumentAttachActions } from "@/components/admin/DocumentAttachActions";
import { canAttachDraftDocuments } from "@/lib/documents/source";
import { shouldAttachDraftDocumentsAfterSave } from "@/lib/order-intake-new-capture";
import { newWindowId } from "@/lib/admin-windows";

import { orderCountryLabel, ORDER_COUNTRY_CODES, coerceOrderCountryForForm, type OrderCountryCode } from "@/lib/order-countries";
import { workCountryFromOrderSourceCountry } from "@/lib/work-country";
import { buildCaptureFinancialSnapshot } from "@/lib/capture-form-snapshot.shared";
import {
  computeOrderEditDiff,
  snapshotFromUpdateForm,
  snapshotFromWorkPanel,
  type OrderEditSnapshot,
} from "@/lib/order-edit-snapshot";
import { orderEditDiffRequiresApproval } from "@/lib/order-edit-approval";
import { IntakeLocationCombobox } from "@/components/admin/IntakeLocationCombobox";
import { ErpSearchCombobox } from "@/components/admin/ErpCreatableCombobox";
import { loadFinancialSettingsForCaptureAction } from "@/app/admin/financial/actions";
import {
  WEGO_FINANCIAL_SETTINGS_SAVED,
  applyFinancialSettingsToCaptureUi,
} from "@/lib/financial-settings-bus";
import type { SerializedFinancial } from "@/lib/financial-settings.shared";
import { FINANCE_DEFAULTS_CLIENT } from "@/lib/finance-settings-client";
import { VAT_RATE, VAT_RATE_PERCENT, formatVatPercentLabel } from "@/lib/vat";
import {
  commissionPercentFromOrderAmounts,
  formatCommissionPercentValue,
  parseCommissionPercentString,
  sanitizeCommissionPercentInput,
} from "@/lib/commission-percent";
import { primaryCustomerDisplayName } from "@/lib/customer-names";
import {
  DEFAULT_WEEK_CODE,
  formatLocalHm,
  formatYmdJerusalem,
  getAhWeekRange,
} from "@/lib/work-week";
import { isValidYmd } from "@/lib/weeks/ah-week";
import {
  defaultDateInWeekRange,
  deriveAhWeekCodeFromOrderDateYmd,
  formatYmdSlash,
} from "@/lib/weeks/order-week-dates";
import {
  HISTORICAL_OPEN_ORDER_NOT_SAVED_MESSAGE,
  shouldRejectNewOpenOrderInClosedWeek,
} from "@/lib/historical-week-order-status";
import { goToNextWeekNumber, goToPrevWeekNumber } from "@/lib/weeks/ah-week-nav";
import { AhWeekNavNextButton, AhWeekNavPrevButton } from "@/components/admin/AhWeekNavButtons";
import { useOrderStatusCatalog } from "@/components/admin/OrderStatusCatalogProvider";
import { usePaymentMethodCatalog } from "@/components/admin/PaymentMethodCatalogProvider";
import OrderPaymentBreakdownModal from "@/components/admin/OrderPaymentBreakdownModal";
import {
  COMPOSITE_PM,
  COMPOSITE_PM_LABEL,
  isCompositePaymentMethod,
  paymentBreakdownForSave,
  validateBreakdown,
  type BreakdownCurrency,
  type OrderBreakdownLineInput,
} from "@/lib/payment-breakdown-shared";
import { OrderStatusSelect } from "@/components/admin/OrderStatusSelect";

function toWeekCode(n: number): string {
  const nn = Math.max(1, Math.floor(n));
  return `AH-${nn}`;
}

function parseWeekNumber(raw: string): number | null {
  const t = raw.trim().toUpperCase();
  if (!t) return null;
  const m = t.match(/^AH-(\d{1,4})$/);
  if (m?.[1]) {
    const n = Number(m[1]);
    return Number.isFinite(n) ? n : null;
  }
  if (/^\d{1,4}$/.test(t)) {
    const n = Number(t);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

type ComboField = "code" | "nameAr" | "nameEn";

function parseNum(s: string): number {
  const n = parseMoneyString(s);
  return n === null ? NaN : n;
}

function roundMoney2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

function paymentRowUsdEquivalent(r: OrderCapturePaymentRow, nisPerUsd: number): number {
  const v = parseNum(r.amount);
  if (!Number.isFinite(v) || v <= 0) return 0;
  const cur: OrderCapturePaymentLineCurrency = r.currency ?? "USD";
  if (cur === "ILS") {
    if (!Number.isFinite(nisPerUsd) || nisPerUsd <= 0) return NaN;
    return roundMoney2(v / nisPerUsd);
  }
  return roundMoney2(v);
}

async function loadCustomerExtrasFast(
  customerId: string,
  workCountry: string,
): Promise<CustomerExtrasPayload | null> {
  const q = new URLSearchParams({
    id: customerId,
    country: workCountry,
  });
  const res = await fetch(`/api/customers/extras?${q.toString()}`, {
    credentials: "include",
  });
  if (!res.ok) throw new Error("טעינת פרטי לקוח נכשלה");
  return (await res.json()) as CustomerExtrasPayload | null;
}

import {
  prependCustomerToCaptureIndex,
  isCustomerCaptureIndexReady,
  preloadCustomerCaptureIndex,
  searchCustomerCaptureIndexLocal,
} from "@/lib/customer-capture-index";
import { prefetchNextCustomerCode } from "@/lib/customer-code-prefetch.client";
import {
  invalidateCustomerSearchClientCache,
  CUSTOMER_CODE_SEARCH_DEBOUNCE_MS,
  CUSTOMER_NAME_SEARCH_DEBOUNCE_MS,
  prioritizeCustomerSearchRows,
  resolveOrderIntakeCustomerCodeEnter,
  searchCustomerSuggestionsClient,
} from "@/lib/customer-search-client";
import { CUSTOMER_SEARCH_UUID_RE } from "@/lib/customer-search-shared";

type OrderBootPayload = { countries: string[] };

type NextOrderNumberPayload = { weekCode: string; nextOrderNumber: string };

/** placeholder מיידי — המשתמש יכול להמשיך להזין בלי להמתין ל-API */
export function formatOrderNumberPlaceholder(weekCode: string): string {
  const wc = weekCode.trim() || DEFAULT_WEEK_CODE;
  const m = wc.match(/^AH-(\d{1,4})$/i);
  if (m) return `AH-${m[1]}-XXXX`;
  return `${wc}-XXXX`;
}

async function fetchOrderBootCountries(): Promise<OrderCountryCode[]> {
  const res = await fetch("/api/orders/boot", { credentials: "include" });
  if (!res.ok) return [];
  const data = (await res.json()) as OrderBootPayload;
  return Array.isArray(data.countries) ? (data.countries as OrderCountryCode[]) : [];
}

const nextNumberInflight = new Map<string, Promise<NextOrderNumberPayload | null>>();
const nextNumberCache = new Map<string, NextOrderNumberPayload>();

function nextNumberCacheKey(weekCode: string, workCountry: string): string {
  return `${workCountry}|${weekCode.trim() || DEFAULT_WEEK_CODE}`;
}

function rememberNextOrderNumber(weekCode: string, workCountry: string, nextOrderNumber: string): void {
  const orderNumber = nextOrderNumber.trim();
  if (!orderNumber) return;
  const wc = weekCode.trim() || DEFAULT_WEEK_CODE;
  nextNumberCache.set(nextNumberCacheKey(wc, workCountry), { weekCode: wc, nextOrderNumber: orderNumber });
}

function peekCachedNextOrderNumber(weekCode: string, workCountry: string): string | null {
  return nextNumberCache.get(nextNumberCacheKey(weekCode, workCountry))?.nextOrderNumber ?? null;
}

async function fetchNextOrderNumber(
  weekCode: string,
  workCountry: string,
): Promise<NextOrderNumberPayload | null> {
  const wc = weekCode.trim() || DEFAULT_WEEK_CODE;
  const cacheKey = nextNumberCacheKey(wc, workCountry);
  const existing = nextNumberInflight.get(cacheKey);
  if (existing) return existing;

  const promise = (async () => {
    const q = new URLSearchParams({ weekCode: wc, country: workCountry });
    const res = await fetch(`/api/orders/next-number?${q.toString()}`, {
      credentials: "include",
    });
    if (!res.ok) return null;
    const payload = (await res.json()) as NextOrderNumberPayload;
    if (payload?.nextOrderNumber) rememberNextOrderNumber(wc, workCountry, payload.nextOrderNumber);
    return payload;
  })().finally(() => {
    nextNumberInflight.delete(cacheKey);
  });

  nextNumberInflight.set(cacheKey, promise);
  return promise;
}

function captureExtrasFromPanel(
  financial: SerializedFinancial | null,
  displayFinalRate: number,
  cust: CustomerSearchRow,
  enabledCountries: OrderCountryCode[],
) {
  return {
    financialSnapshot: buildCaptureFinancialSnapshot(financial, displayFinalRate),
    customerSnapshot: {
      id: cust.id,
      customerCode: cust.code,
      displayName: cust.label,
      customerType: cust.customerType,
      nameAr: cust.nameAr ?? null,
      nameEn: cust.nameEn ?? null,
    },
    enabledCountries: enabledCountries.length > 0 ? enabledCountries : undefined,
  };
}

async function saveCaptureFast(payload: Record<string, unknown>): Promise<CaptureState> {
  const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
  const t0 = now();
  const res = await fetch("/api/orders/capture", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(payload),
  });
  const fetchMs = Math.round(now() - t0);
  const serverActionMs = Number(res.headers.get("X-Capture-Action-Ms") ?? "");
  const serverResponseSentAt = res.headers.get("X-Capture-Response-Sent-At");
  const jsonT0 = now();
  const data = (await res.json().catch(() => null)) as CaptureState | null;
  const jsonMs = Math.round(now() - jsonT0);
  const totalMs = Math.round(now() - t0);
  const clientOverServerMs =
    Number.isFinite(serverActionMs) && serverActionMs > 0 ? fetchMs - serverActionMs : undefined;
  if (process.env.NODE_ENV === "development" || totalMs > 500) {
    console.log("[capture.client]", {
      mode: payload.mode,
      status: res.status,
      fetchMs,
      jsonMs,
      totalMs,
      serverActionMs: Number.isFinite(serverActionMs) ? serverActionMs : undefined,
      serverResponseSentAt,
      clientOverServerMs,
      afterFetchMs: totalMs - fetchMs,
      hint: "clientOverServerMs ≈ network+TLS; fetchMs should ≈ server apiMs",
    });
  }
  return data ?? { ok: false, error: "שגיאה בשמירה" };
}

function defaultCommissionPercentStr(f: SerializedFinancial | null): string {
  return formatCommissionPercentValue(parseCommissionPercentString(f?.defaultCommissionPercent ?? "0"));
}

function customerDisplayCode(c: CustomerSearchRow): string {
  const code = c.code?.trim();
  if (code) return code;
  return c.id.length > 14 ? `${c.id.slice(0, 10)}…` : c.id;
}

type Props = {
  windowId: string;
  financial: SerializedFinancial | null;
  onToast: AdminToastFn;
  canCreateOrders: boolean;
  canEditOrders: boolean;
  target: OrderCaptureWindowProps;
  onClose: () => void;
  /** נקרא רק אחרי שמירה מוצלחת (לפני onClose) — לדוגמה רענון רשימה במסך הקליטה */
  onSaved?: () => void;
};

export function OrderCreatePanel({
  windowId,
  financial,
  onToast,
  canCreateOrders,
  canEditOrders,
  target,
  onClose,
  onSaved,
}: Props) {
  const { openWindow, openCreateCustomerForOrder, isWindowTypeOpen } = useAdminWindows();
  const { globalWeek, globalCountry } = useAdminGlobal();
  useOrderStatusCatalog();
  const { optionsForValue } = usePaymentMethodCatalog();
  const idp = (s: string) => `${windowId}-${s}`;

  const isEdit = target.mode === "edit";

  /** מקור אמת: FinancialSettings מהשרת — לא layout/cache */
  const [financeLive, setFinanceLive] = useState<SerializedFinancial | null>(null);
  const financeEffective = financeLive ?? financial;

  useEffect(() => {
    let cancelled = false;
    void loadFinancialSettingsForCaptureAction().then((data) => {
      if (!cancelled) setFinanceLive(data);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onSaved = (ev: Event) => {
      const data = (ev as CustomEvent<SerializedFinancial>).detail;
      if (!data) return;
      applyFinancialSettingsToCaptureUi(data, {
        isEdit,
        finalRateTouched: finalRateTouchedRef.current,
        commissionTouched: commissionPercentTouchedRef.current,
        setFinanceLive,
        setFinalRateStr,
        setCommissionPercentStr,
        formatCommission: defaultCommissionPercentStr,
      });
    };
    window.addEventListener(WEGO_FINANCIAL_SETTINGS_SAVED, onSaved);
    return () => window.removeEventListener(WEGO_FINANCIAL_SETTINGS_SAVED, onSaved);
  }, [isEdit]);

  const initialHm = useMemo(() => formatLocalHm(new Date()), []);

  const initialWeekCode = globalWeek || DEFAULT_WEEK_CODE;
  const initialWeekRange = useMemo(() => getAhWeekRange(initialWeekCode), [initialWeekCode]);

  const [orderExecutionDateYmd, setOrderExecutionDateYmd] = useState(() => {
    const today = formatYmdJerusalem();
    if (initialWeekRange) return defaultDateInWeekRange(initialWeekRange.from, initialWeekRange.to, today);
    return today;
  });
  const [intakeDateYmd, setIntakeDateYmd] = useState(() => formatYmdJerusalem());
  const [intakeTimeHm, setIntakeTimeHm] = useState(initialHm);
  const [executionDateErr, setExecutionDateErr] = useState<string | null>(null);
  const [intakeDateErr, setIntakeDateErr] = useState<string | null>(null);
  const [weekDraft, setWeekDraft] = useState(globalWeek || DEFAULT_WEEK_CODE);
  const [weekInputErr, setWeekInputErr] = useState<string | null>(null);
  const [commissionPercentStr, setCommissionPercentStr] = useState(() =>
    defaultCommissionPercentStr(financial),
  );
  const commissionPercentTouchedRef = useRef(false);
  const finalRateTouchedRef = useRef(false);
  const [loadOrderBusy, setLoadOrderBusy] = useState(false);
  const [loadedSourceCountry, setLoadedSourceCountry] = useState<OrderCountryCode | "">("");
  const [editGate, setEditGate] = useState<OrderWorkPanelPayload["editGate"] | null>(null);
  const [operationCompletedLocked, setOperationCompletedLocked] = useState(false);
  const [editInitialSnapshot, setEditInitialSnapshot] = useState<OrderEditSnapshot | null>(null);
  const [loadedFeeUsd, setLoadedFeeUsd] = useState<number | null>(null);
  const [loadedAmountUsd, setLoadedAmountUsd] = useState("");
  const [loadedCommissionPercentStr, setLoadedCommissionPercentStr] = useState("");
  const [loadedPaymentMethod, setLoadedPaymentMethod] = useState("");
  const [loadedFinalRateStr, setLoadedFinalRateStr] = useState("");
  const [editRequestOpen, setEditRequestOpen] = useState(false);
  const [editRequestReason, setEditRequestReason] = useState("");
  const [editRequestBusy, setEditRequestBusy] = useState(false);
  const [editRequestFlash, setEditRequestFlash] = useState<string | null>(null);
  const pendingUpdatePayloadRef = useRef<Record<string, unknown> | null>(null);
  const pendingUpdateDisplayRef = useRef<{ customerLabel: string; customerCode: string | null; locationName: string | null } | null>(null);

  function orderEditSaveRequiresApproval(
    initial: OrderEditSnapshot | null,
    proposed: {
      customerLabel: string;
      customerCode: string | null;
      amountUsd: string;
      feeUsd: string;
      commissionPercent: string;
      paymentMethod: string;
      status: string;
      notes: string;
      sourceCountry: string;
      locationName: string | null;
      orderExecutionDateYmd: string;
      intakeDateYmd: string;
      intakeTimeHm: string;
      weekCode: string;
    },
  ): boolean {
    if (!initial) return false;
    const after = snapshotFromUpdateForm(proposed);
    return orderEditDiffRequiresApproval(computeOrderEditDiff(initial, after));
  }

  const displayWeekCode = useMemo(
    () => deriveAhWeekCodeFromOrderDateYmd(orderExecutionDateYmd) ?? DEFAULT_WEEK_CODE,
    [orderExecutionDateYmd],
  );
  const weekRange = useMemo(() => getAhWeekRange(displayWeekCode), [displayWeekCode]);
  const weekRangeLabel = weekRange ? `${formatYmdSlash(weekRange.from)} – ${formatYmdSlash(weekRange.to)}` : "—";
  const currentWeekNumber = useMemo(
    () => parseWeekNumber(displayWeekCode) ?? parseWeekNumber(DEFAULT_WEEK_CODE) ?? 122,
    [displayWeekCode],
  );

  const weekOptions = useMemo(() => {
    const out: string[] = [];
    for (let n = 110; n <= 140; n++) out.push(toWeekCode(n));
    return out;
  }, []);

  const syncOrderDateToWeek = useCallback((code: string) => {
    const range = getAhWeekRange(code);
    if (!range) return;
    const def = defaultDateInWeekRange(range.from, range.to, formatYmdJerusalem());
    setOrderExecutionDateYmd(def);
    setExecutionDateErr(null);
  }, []);

  const applyWeekNumber = useCallback(
    (num: number) => {
      const nextCode = toWeekCode(num);
      setWeekDraft(nextCode);
      syncOrderDateToWeek(nextCode);
      setWeekInputErr(null);
    },
    [syncOrderDateToWeek],
  );

  const onExecutionDateChange = useCallback((ymd: string) => {
    setOrderExecutionDateYmd(ymd);
    setExecutionDateErr(ymd && !isValidYmd(ymd) ? "תאריך הזמנה לא תקין" : null);
  }, []);

  const onIntakeDateChange = useCallback((ymd: string) => {
    setIntakeDateYmd(ymd);
    setIntakeDateErr(ymd && !isValidYmd(ymd) ? "תאריך הזנה לא תקין" : null);
  }, []);

  useEffect(() => {
    setWeekDraft(displayWeekCode);
  }, [displayWeekCode]);

  const [finalRateStr, setFinalRateStr] = useState(() => {
    const f = financial?.finalDollarRate
      ? Number(String(financial.finalDollarRate).replace(",", "."))
      : NaN;
    return Number.isFinite(f) && f > 0 ? f.toFixed(4) : FINANCE_DEFAULTS_CLIENT.finalDollarRate;
  });
  const finalRate = useMemo(() => {
    const n = Number(String(finalRateStr).trim().replace(",", "."));
    return Number.isFinite(n) && n > 0 ? n : 0;
  }, [finalRateStr]);

  const systemDefaultCommissionStr = useMemo(
    () => defaultCommissionPercentStr(financeEffective),
    [financeEffective],
  );

  const commissionPct = useMemo(
    () => parseCommissionPercentString(commissionPercentStr),
    [commissionPercentStr],
  );

  const commissionPercentCustomized = useMemo(() => {
    const cur = formatCommissionPercentValue(commissionPct);
    return cur !== systemDefaultCommissionStr;
  }, [commissionPct, systemDefaultCommissionStr]);

  useEffect(() => {
    if (isEdit || commissionPercentTouchedRef.current) return;
    setCommissionPercentStr(systemDefaultCommissionStr);
  }, [isEdit, systemDefaultCommissionStr]);

  /** עדכון שער דולר כשנטענו FinancialSettings — רק אם המשתמש לא ערך ידנית */
  useEffect(() => {
    if (isEdit || finalRateTouchedRef.current || !financeLive) return;
    const raw = financeLive.finalDollarRate;
    const f = Number(String(raw).replace(",", "."));
    if (Number.isFinite(f) && f > 0) setFinalRateStr(f.toFixed(4));
  }, [isEdit, financeLive]);

  const [orderNumberPreview, setOrderNumberPreview] = useState(() =>
    formatOrderNumberPlaceholder(globalWeek || DEFAULT_WEEK_CODE),
  );

  /** שלושת שדות החיפוש + שורה ראשית — קוד משותף */
  const [codeStr, setCodeStr] = useState("");
  const [nameArStr, setNameArStr] = useState("");
  const [nameEnStr, setNameEnStr] = useState("");

  const [hits, setHits] = useState<CustomerSearchRow[]>([]);
  const [dropdownField, setDropdownField] = useState<ComboField | null>(null);
  const [activeHitIndex, setActiveHitIndex] = useState(-1);
  const hitsRef = useRef<CustomerSearchRow[]>([]);
  hitsRef.current = hits;
  const dropdownFieldRef = useRef<ComboField | null>(null);
  dropdownFieldRef.current = dropdownField;
  const activeHitIndexRef = useRef(-1);
  activeHitIndexRef.current = activeHitIndex;
  const focusedComboRef = useRef<ComboField>("code");
  const skipSearchRef = useRef(false);
  const searchGenRef = useRef(0);
  const customerExtrasReqRef = useRef(0);
  const codeStrRef = useRef("");
  codeStrRef.current = codeStr;
  const selectedCustomerRef = useRef<CustomerSearchRow | null>(null);
  const customerCodeEnterBusyRef = useRef(false);
  const customerCodeEnterGenRef = useRef(0);
  const createCustomerRequestedRef = useRef(false);
  const createCustomerWasOpenRef = useRef(false);

  const [selectedCustomer, setSelectedCustomer] = useState<CustomerSearchRow | null>(null);
  selectedCustomerRef.current = selectedCustomer;
  const [extras, setExtras] = useState<CustomerExtrasPayload | null>(null);

  const [phoneStr, setPhoneStr] = useState("");
  const [orderStatus, setOrderStatus] = useState<string>(OS.OPEN);
  const [paymentMethod, setPaymentMethod] = useState<string>(PM.CASH);
  /** חלוקת תשלום מורכב — ממלאת שורות תשלום דרך Modal */
  const [paymentBreakdown, setPaymentBreakdown] = useState<OrderBreakdownLineInput[]>([]);
  const [breakdownModalOpen, setBreakdownModalOpen] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  /** אחרי חיפוש קוד שלא נמצא — הצעה להוספת לקוח */
  const [customerCodeMissing, setCustomerCodeMissing] = useState(false);

  const customerCodeInputRef = useRef<HTMLInputElement | null>(null);
  const usdInputRef = useRef<HTMLInputElement | null>(null);
  const [paymentPointId, setPaymentPointId] = useState("");
  const [paymentPointQuery, setPaymentPointQuery] = useState("");
  const [notes, setNotes] = useState("");

  const [dealUsdStr, setDealUsdStr] = useState("");
  const [paymentRows, setPaymentRows] = useState<OrderCapturePaymentRow[]>([]);
  const [editPaidUsd, setEditPaidUsd] = useState(0);

  const [isSaving, setIsSaving] = useState(false);
  const saveLockRef = useRef(false);
  const [err, setErr] = useState<string | null>(null);
  const [docLinkStatus, setDocLinkStatus] = useState<string | null>(null);
  const [docDraftKey, setDocDraftKey] = useState(() => `draft-${crypto.randomUUID()}`);
  const docDraftKeyRef = useRef(docDraftKey);
  docDraftKeyRef.current = docDraftKey;
  const orderDocsLinkedRef = useRef(isEdit);
  const draftDocCountRef = useRef(0);
  const nextNumberGenRef = useRef(0);
  const newCaptureLockRef = useRef(false);
  const pendingCodeFocusRef = useRef(false);

  const [orderCountries, setOrderCountries] = useState<OrderCountryCode[]>([]);
  const [sourceCountry, setSourceCountry] = useState<OrderCountryCode | "">(() =>
    target.mode === "create" ? (globalCountry as OrderCountryCode) : "",
  );

  const countrySelectOptions = useMemo(() => [...ORDER_COUNTRY_CODES] as OrderCountryCode[], []);

  const countryComboboxOptions = useMemo(
    () =>
      countrySelectOptions
        .filter((c) => orderCountries.length === 0 || orderCountries.includes(c))
        .map((c) => ({ id: c, label: orderCountryLabel(c) })),
    [countrySelectOptions, orderCountries],
  );

  const previewWorkCountry = workCountryFromOrderSourceCountry(
    sourceCountry || globalCountry,
  );

  useEffect(() => {
    if (orderCountries.length === 0) return;
    if (isEdit) return;
    setSourceCountry((cur) =>
      cur && orderCountries.includes(cur) ? cur : orderCountries[0] ?? (ORDER_COUNTRY_CODES[0] as OrderCountryCode),
    );
  }, [orderCountries, isEdit, globalWeek]);

  // מדינות + אינדקס לקוחות — פעם אחת בפתיחה (לא תלוי בלקוח / שבוע)
  useEffect(() => {
    let cancelled = false;
    void fetchOrderBootCountries().then((countries) => {
      if (cancelled || countries.length === 0) return;
      setOrderCountries(countries);
    });
    void preloadCustomerCaptureIndex(previewWorkCountry);
    prefetchNextCustomerCode();
    return () => {
      cancelled = true;
    };
  }, [previewWorkCountry]);

  // מספר הזמנה — placeholder מיידי, עדכון ברקע לפי מדינת עבודה (לא קשור לבחירת לקוח)
  useEffect(() => {
    if (isEdit) return;
    const cached = peekCachedNextOrderNumber(displayWeekCode, previewWorkCountry);
    setOrderNumberPreview(cached || formatOrderNumberPlaceholder(displayWeekCode));
    const gen = ++nextNumberGenRef.current;
    let cancelled = false;
    void fetchNextOrderNumber(displayWeekCode, previewWorkCountry).then((payload) => {
      if (cancelled || gen !== nextNumberGenRef.current || !payload?.nextOrderNumber) return;
      setOrderNumberPreview(payload.nextOrderNumber);
    });
    return () => {
      cancelled = true;
    };
  }, [isEdit, displayWeekCode, previewWorkCountry]);

  useEffect(() => {
    if (!isEdit) setLoadedSourceCountry("");
  }, [isEdit]);

  useEffect(() => {
    if (!isEdit) {
      setEditGate(null);
      setOperationCompletedLocked(false);
      setEditInitialSnapshot(null);
      setEditRequestFlash(null);
    }
  }, [isEdit]);

  const editOrderId = isEdit ? target.orderId : "";
  const documentEntityId = isEdit && editOrderId ? editOrderId : docDraftKey;

  useEffect(() => {
    return () => {
      const key = docDraftKeyRef.current;
      if (orderDocsLinkedRef.current || isEdit || !key.startsWith("draft-")) return;
      void discardDraftDocumentsAction(key, "ORDER");
    };
  }, [isEdit]);

  useEffect(() => {
    if (!isEdit || !editOrderId) return;
    let cancelled = false;
    setLoadOrderBusy(true);
    setErr(null);
    setEditGate(null);
    setOperationCompletedLocked(false);
    setEditInitialSnapshot(null);
    void getOrderForWorkPanelAction(editOrderId).then((row) => {
      if (cancelled) return;
      setLoadOrderBusy(false);
      if (!row) {
        setErr("לא ניתן לטעון את ההזמנה");
        return;
      }
      setEditGate(row.editGate);
      setOperationCompletedLocked(isOrderOperationCompleted(row));
      setEditInitialSnapshot(snapshotFromWorkPanel(row));
      skipSearchRef.current = true;
      setOrderExecutionDateYmd(row.orderExecutionDateYmd);
      setIntakeDateYmd(row.intakeDateYmd);
      setIntakeTimeHm(row.intakeTimeHm);
      setExecutionDateErr(null);
      setIntakeDateErr(null);
      setWeekDraft(
        deriveAhWeekCodeFromOrderDateYmd(row.orderExecutionDateYmd) ??
          (row.weekCode.trim() || DEFAULT_WEEK_CODE),
      );
      setOrderNumberPreview(row.orderNumber);
      setOrderStatus(row.status);
      setPaymentMethod(row.paymentMethod);
      setPaymentBreakdown(
        row.paymentBreakdown.map((b) => ({
          paymentMethod: b.paymentMethod,
          amount: b.amount,
          currency: b.currency,
        })),
      );
      setPaymentRows([]);
      setPaymentPointId(row.locationId ?? row.paymentPointId ?? "");
      setPaymentPointQuery(row.locationName ?? "");
      setNotes(row.notes);
      setDealUsdStr(row.amountUsd);
      setEditPaidUsd(parseNum(row.existingPaymentsUsdSum) ?? 0);
      const savedRate = row.usdRateUsed?.trim() ?? "";
      setFinalRateStr(savedRate || "0.0000");
      setLoadedFinalRateStr(savedRate || "0.0000");
      finalRateTouchedRef.current = false;
      const savedCommissionPercent = row.commissionPercent?.trim() ? row.commissionPercent.trim() : "0.00";
      setCommissionPercentStr(savedCommissionPercent);
      setLoadedCommissionPercentStr(savedCommissionPercent);
      setLoadedAmountUsd(roundMoney2(parseNum(row.amountUsd) ?? 0).toFixed(2));
      setLoadedFeeUsd(roundMoney2(parseNum(row.feeUsd) ?? 0));
      setLoadedPaymentMethod(row.paymentMethod?.trim() ?? "");
      commissionPercentTouchedRef.current = true;
      setSelectedCustomer({
        id: row.customerId,
        label: row.customerLabel,
        code: row.customerCode,
        customerType: null,
        city: null,
        phone: null,
      });
      setCodeStr(
        row.customerCode?.trim()
          ? row.customerCode.trim()
          : row.customerId.length > 14
            ? `${row.customerId.slice(0, 10)}…`
            : row.customerId,
      );
      setHits([]);
      setDropdownField(null);
      const coerced = coerceOrderCountryForForm(row.sourceCountry);
      setLoadedSourceCountry(coerced);
      setSourceCountry(coerced);
      queueMicrotask(() => {
        skipSearchRef.current = false;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [isEdit, editOrderId]);

  useEffect(() => {
    if (!isEdit || !editOrderId) return;
    const onCompletionChanged = (event: Event) => {
      const detail = (event as CustomEvent<OrderCompletionChangedDetail>).detail;
      if (!detail || detail.orderId !== editOrderId) return;
      void getOrderForWorkPanelAction(editOrderId).then((row) => {
        if (!row) return;
        setOperationCompletedLocked(isOrderOperationCompleted(row));
        setOrderStatus(row.status);
      });
    };
    window.addEventListener(WEGO_ORDER_COMPLETION_CHANGED_EVENT, onCompletionChanged);
    return () => window.removeEventListener(WEGO_ORDER_COMPLETION_CHANGED_EVENT, onCompletionChanged);
  }, [isEdit, editOrderId]);

  const applyExtras = useCallback((ex: CustomerExtrasPayload) => {
    skipSearchRef.current = true;
    setExtras(ex);
    setNameArStr(ex.nameAr ?? "");
    setNameEnStr(ex.nameEn ?? "");
    setPhoneStr(ex.phone ?? "");
    queueMicrotask(() => {
      skipSearchRef.current = false;
    });
  }, []);

  const loadCustomerExtras = useCallback(
    async (customerId: string) => {
      if (isSaving) return;
      const req = ++customerExtrasReqRef.current;
      try {
        const ex = await loadCustomerExtrasFast(customerId, previewWorkCountry);
        if (customerExtrasReqRef.current !== req) return;
        if (!ex) {
          setExtras(null);
          setPhoneStr("");
          return;
        }
        applyExtras(ex);
      } catch {
        if (customerExtrasReqRef.current !== req) return;
        setExtras(null);
        setPhoneStr("");
        setErr("טעינת נתונים נכשלה");
      }
    },
    [applyExtras, isSaving, previewWorkCountry],
  );

  useEffect(() => {
    if (!selectedCustomer) {
      setExtras(null);
      setPhoneStr("");
      return;
    }
    void loadCustomerExtras(selectedCustomer.id);
  }, [selectedCustomer, loadCustomerExtras]);

  useEffect(() => {
    const onBalancesRefresh = () => {
      if (isSaving) return;
      const cid = selectedCustomer?.id?.trim();
      if (cid) void loadCustomerExtras(cid);
    };
    window.addEventListener("wego:balances-refresh", onBalancesRefresh);
    return () => window.removeEventListener("wego:balances-refresh", onBalancesRefresh);
  }, [isSaving, selectedCustomer?.id, loadCustomerExtras]);

  const openCustomerCard = useCallback(() => {
    if (!selectedCustomer) return;
    openWindow({
      type: "customerCard",
      props: {
        customerId: selectedCustomer.id,
        customerName: selectedCustomer.label,
        initialTab: "details",
      },
    });
  }, [openWindow, selectedCustomer]);

  const dealUsdNum = useMemo(() => parseNum(dealUsdStr), [dealUsdStr]);

  const safeRate = useMemo(() => (Number.isFinite(finalRate) && finalRate > 0 ? finalRate : 0), [finalRate]);
  const usdInput = useMemo(() => (Number.isFinite(dealUsdNum) && dealUsdNum > 0 ? dealUsdNum : 0), [dealUsdNum]);

  /** סכום עסקה ב-USD — מקור האמת ליצירת הזמנה */
  const dealUsdTotal = useMemo(() => usdInput, [usdInput]);

  const commissionUsdCalc = useMemo(() => {
    if (!Number.isFinite(dealUsdTotal) || dealUsdTotal <= 0) return 0;
    return roundMoney2(dealUsdTotal * (commissionPct / 100));
  }, [dealUsdTotal, commissionPct]);

  const commissionUsdEffective = useMemo(() => {
    if (
      isEdit &&
      loadedFeeUsd != null &&
      roundMoney2(dealUsdTotal).toFixed(2) === loadedAmountUsd &&
      commissionPercentStr.trim() === loadedCommissionPercentStr.trim()
    ) {
      return loadedFeeUsd;
    }
    return commissionUsdCalc;
  }, [
    commissionPercentStr,
    commissionUsdCalc,
    dealUsdTotal,
    isEdit,
    loadedAmountUsd,
    loadedCommissionPercentStr,
    loadedFeeUsd,
  ]);

  const totalUsdCalc = useMemo(() => {
    if (!Number.isFinite(dealUsdTotal) || dealUsdTotal <= 0) return 0;
    return roundMoney2(dealUsdTotal + commissionUsdEffective);
  }, [dealUsdTotal, commissionUsdEffective]);

  const referenceIlsTotal = useMemo(
    () => (safeRate > 0 && totalUsdCalc > 0 ? roundMoney2(totalUsdCalc * safeRate) : 0),
    [safeRate, totalUsdCalc],
  );

  const balanceBeforeCaptureUsd = useMemo(() => {
    const paid = isEdit ? editPaidUsd : 0;
    if (totalUsdCalc <= 0) return 0;
    return roundMoney2(Math.max(0, totalUsdCalc - paid));
  }, [totalUsdCalc, editPaidUsd, isEdit]);

  const referenceIlsRemaining = useMemo(
    () =>
      safeRate > 0 && balanceBeforeCaptureUsd > 0
        ? roundMoney2(balanceBeforeCaptureUsd * safeRate)
        : 0,
    [safeRate, balanceBeforeCaptureUsd],
  );

  const formPaymentsUsd = useMemo(
    () =>
      paymentRows.reduce((acc, r) => {
        const eq = paymentRowUsdEquivalent(r, safeRate);
        if (Number.isNaN(eq)) return acc;
        return acc + eq;
      }, 0),
    [paymentRows, safeRate],
  );

  const capturePaymentMethodOptions = useMemo(() => {
    const base = optionsForValue(paymentMethod).filter((o) => !isCompositePaymentMethod(o.value));
    if (base.some((o) => o.value === COMPOSITE_PM)) return base;
    return [...base, { value: COMPOSITE_PM, label: COMPOSITE_PM_LABEL }];
  }, [optionsForValue, paymentMethod]);

  const breakdownMethodOptions = useMemo(
    () => capturePaymentMethodOptions.filter((o) => !isCompositePaymentMethod(o.value)),
    [capturePaymentMethodOptions],
  );

  const paymentMethodSelectValue = isCompositePaymentMethod(paymentMethod)
    ? COMPOSITE_PM
    : paymentMethod;

  const compositeSummaryUsd = useMemo(() => {
    if (!isCompositePaymentMethod(paymentMethod) || paymentBreakdown.length === 0) return 0;
    if (totalUsdCalc <= 0) return 0;
    return validateBreakdown(paymentBreakdown, totalUsdCalc, safeRate).sumUsd;
  }, [paymentMethod, paymentBreakdown, totalUsdCalc, safeRate]);

  const paymentRowParseError = useMemo(() => {
    for (const r of paymentRows) {
      if (!r.amount.trim()) continue;
      const v = parseNum(r.amount);
      if (!Number.isFinite(v) || v <= 0) return "סכום בשורת תשלום לא תקין.";
      if ((r.currency ?? "USD") === "ILS" && safeRate <= 0) {
        return "שער דולר חיובי נדרש לשורות תשלום בשקלים.";
      }
    }
    return null;
  }, [paymentRows, safeRate]);

  const paymentTotalError = useMemo(() => {
    if (isCompositePaymentMethod(paymentMethod)) {
      if (paymentBreakdown.length === 0) {
        return "יש להגדיר חלוקת תשלום מורכב לפני שמירה";
      }
      if (totalUsdCalc <= 0) {
        return "יש להזין סכום USD תקין בהזמנה כדי לשמור תשלום מורכב";
      }
      const v = validateBreakdown(paymentBreakdown, totalUsdCalc, safeRate);
      if (!v.ok) {
        return "חלוקת התשלום המורכב חייבת להיות שווה לסה״כ ההזמנה";
      }
    }
    const hasRowAmount = paymentRows.some((r) => r.amount.trim().length > 0);
    if (hasRowAmount && totalUsdCalc <= 0) {
      return "יש להזין סכום USD תקין בהזמנה כדי לשמור שורות תשלום.";
    }
    if (totalUsdCalc <= 0) return null;
    const totalPaid = (isEdit ? editPaidUsd : 0) + formPaymentsUsd;
    if (totalPaid > totalUsdCalc + 1e-6) {
      return `סכום התשלומים (${totalPaid.toFixed(2)}) חורג מסה״כ ההזמנה (${totalUsdCalc.toFixed(2)}) USD.`;
    }
    if (!isEdit && hasRowAmount && totalPaid < totalUsdCalc - 0.01) {
      return `חסר תשלום: סה״כ השורות חייב לסגור את ${totalUsdCalc.toFixed(2)} USD (נותר ${(totalUsdCalc - totalPaid).toFixed(2)}).`;
    }
    return null;
  }, [
    paymentMethod,
    paymentBreakdown,
    safeRate,
    paymentRows,
    formPaymentsUsd,
    editPaidUsd,
    isEdit,
    totalUsdCalc,
  ]);

  const paymentBlockError = paymentRowParseError || paymentTotalError;

  const paymentRemainingUsd = useMemo(() => {
    if (totalUsdCalc <= 0) return null;
    return Math.max(0, totalUsdCalc - (isEdit ? editPaidUsd : 0) - formPaymentsUsd);
  }, [totalUsdCalc, editPaidUsd, formPaymentsUsd, isEdit]);

  const projectedPaidUsd = useMemo(
    () => roundMoney2((isEdit ? editPaidUsd : 0) + formPaymentsUsd),
    [formPaymentsUsd, editPaidUsd, isEdit],
  );

  const projectedRemainingUsd = useMemo(() => {
    if (totalUsdCalc <= 0) return 0;
    return roundMoney2(Math.max(0, totalUsdCalc - projectedPaidUsd));
  }, [totalUsdCalc, projectedPaidUsd]);

  const moneyBreakdown = useMemo(
    () =>
      computeOrderCaptureMoneyBreakdown({
        dealUsd: dealUsdTotal,
        commissionUsd: commissionUsdEffective,
        commissionPct: commissionPct,
        rate: safeRate,
        paidUsd: projectedPaidUsd,
        remainingUsd: projectedRemainingUsd,
        vatPercent: VAT_RATE_PERCENT,
      }),
    [
      commissionPct,
      commissionUsdEffective,
      dealUsdTotal,
      projectedPaidUsd,
      projectedRemainingUsd,
      safeRate,
    ],
  );

  const isDebtWithdrawalCapture = isDebtWithdrawalOrderStatus(orderStatus);
  const displayTotalUsd = isDebtWithdrawalCapture ? -Math.abs(totalUsdCalc) : totalUsdCalc;

  const pickCustomer = useCallback((row: CustomerSearchRow) => {
    skipSearchRef.current = true;
    setErr(null);
    setCustomerCodeMissing(false);
    setSelectedCustomer(row);
    setCodeStr(row.code?.trim() ? row.code.trim() : row.id);
    if (row.nameAr != null) setNameArStr(row.nameAr);
    if (row.nameEn != null) setNameEnStr(row.nameEn);
    setPhoneStr(row.phone ?? row.phone2 ?? "");
    setHits([]);
    setDropdownField(null);
    setActiveHitIndex(-1);
    setIsSearching(false);
    window.setTimeout(() => {
      skipSearchRef.current = false;
      const el = usdInputRef.current;
      if (el) {
        el.focus();
        try {
          el.select();
        } catch {
          /* noop */
        }
      }
    }, 0);
  }, [applyExtras]);

  const clearSelectedCustomerFromTyping = useCallback((field: ComboField, value: string) => {
    setSelectedCustomer(null);
    setExtras(null);
    setPhoneStr("");
    setHits([]);
    setDropdownField(field);
    setActiveHitIndex(-1);
    if (field === "code") {
      setCodeStr(value);
      setNameArStr("");
      setNameEnStr("");
    } else if (field === "nameAr") {
      setCodeStr("");
      setNameArStr(value);
      setNameEnStr("");
    } else {
      setCodeStr("");
      setNameArStr("");
      setNameEnStr(value);
    }
  }, []);

  const applyCreatedCustomer = useCallback(
    (client: ClientCreateResult) => {
      const row: CustomerSearchRow = {
        id: client.customerId,
        label: client.customerNameAr,
        code: client.customerCode,
        customerType: null,
        city: null,
        phone: client.phone,
        nameAr: client.customerNameAr,
        nameEn: client.customerNameEn,
      };
      skipSearchRef.current = true;
      setErr(null);
      setCustomerCodeMissing(false);
      setSelectedCustomer(row);
      setCodeStr(client.customerCode);
      setNameArStr(client.customerNameAr);
      setNameEnStr(client.customerNameEn ?? "");
      setPhoneStr(client.phone ?? "");
      setHits([]);
      setDropdownField(null);
      applyExtras({
        nameAr: client.customerNameAr,
        nameEn: client.customerNameEn,
        phone: client.phone,
        indexLabel: client.customerCode,
        city: null,
        address: null,
        balanceUsdDisplay: "0.00",
        balanceUsdNegative: false,
        openDebtUsd: 0,
        customerCreditUsd: 0,
        feeBalanceUsd: 0,
        financialStatus: "BALANCED",
      });
      invalidateCustomerSearchClientCache();
      prependCustomerToCaptureIndex(row);
      prefetchNextCustomerCode();
      queueMicrotask(() => {
        skipSearchRef.current = false;
      });
      createCustomerRequestedRef.current = false;
      createCustomerWasOpenRef.current = false;
      onToast("הלקוח נוסף וחובר להזמנה בהצלחה", { variant: "success" });
      window.setTimeout(() => {
        const el = usdInputRef.current;
        if (el) {
          el.focus();
          try {
            el.select();
          } catch {
            /* noop */
          }
        }
      }, 0);
    },
    [applyExtras, onToast],
  );

  const focusUsdAfterCustomer = useCallback(() => {
    window.setTimeout(() => {
      const el = usdInputRef.current;
      if (el) {
        el.focus();
        try {
          el.select();
        } catch {
          /* noop */
        }
      }
    }, 0);
  }, []);

  const openNewCustomerModal = useCallback(
    (presetCode?: string) => {
      if (!canCreateOrders) return;
      if (customerCodeEnterBusyRef.current) return;
      if (createCustomerRequestedRef.current || isWindowTypeOpen("createCustomer")) return;
      const code = (presetCode ?? codeStrRef.current).trim();
      setErr(null);
      createCustomerRequestedRef.current = true;
      prefetchNextCustomerCode();
      openCreateCustomerForOrder(applyCreatedCustomer, code ? { initialCustomerCode: code } : undefined);
    },
    [canCreateOrders, openCreateCustomerForOrder, applyCreatedCustomer, isWindowTypeOpen],
  );

  const commitCustomerCodeFromEnter = useCallback(async () => {
    const query = codeStrRef.current.trim();
    if (!query) return;
    if (customerCodeEnterBusyRef.current) return;
    if (createCustomerRequestedRef.current || isWindowTypeOpen("createCustomer")) return;

    const already = selectedCustomerRef.current;
    const immediate = resolveOrderIntakeCustomerCodeEnter({
      query,
      rows: [],
      alreadySelected: already ? { id: already.id, code: already.code } : null,
    });
    if (immediate.action === "advance") {
      focusUsdAfterCustomer();
      return;
    }

    customerCodeEnterBusyRef.current = true;
    const enterGen = ++customerCodeEnterGenRef.current;
    setIsSearching(true);
    try {
      const localRows = searchCustomerCaptureIndexLocal(query, "code");
      const remoteRows =
        localRows.length > 0
          ? []
          : await searchCustomerSuggestionsClient(query, {
              field: "code",
              workCountry: previewWorkCountry,
              limit: 10,
            });
      if (enterGen !== customerCodeEnterGenRef.current) return;
      if (codeStrRef.current.trim() !== query) return;

      const rows = prioritizeCustomerSearchRows([...localRows, ...remoteRows], query, 10);
      const decision = resolveOrderIntakeCustomerCodeEnter({
        query,
        rows,
        alreadySelected: selectedCustomerRef.current
          ? { id: selectedCustomerRef.current.id, code: selectedCustomerRef.current.code }
          : null,
      });
      if (decision.action === "pick") {
        pickCustomer(decision.row);
        return;
      }
      if (decision.action === "advance") {
        focusUsdAfterCustomer();
        return;
      }
      if (decision.action === "create") {
        setHits([]);
        setDropdownField(null);
        setCustomerCodeMissing(true);
        if (canCreateOrders) {
          customerCodeEnterBusyRef.current = false;
          openNewCustomerModal(decision.code);
        }
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      if (enterGen === customerCodeEnterGenRef.current) {
        setErr("טעינת נתונים נכשלה");
      }
    } finally {
      if (enterGen === customerCodeEnterGenRef.current) {
        customerCodeEnterBusyRef.current = false;
        setIsSearching(false);
      }
    }
  }, [
    canCreateOrders,
    focusUsdAfterCustomer,
    isWindowTypeOpen,
    openNewCustomerModal,
    pickCustomer,
    previewWorkCountry,
  ]);

  useEffect(() => {
    const open = isWindowTypeOpen("createCustomer");
    if (open) {
      createCustomerWasOpenRef.current = true;
      createCustomerRequestedRef.current = true;
      return;
    }
    if (createCustomerWasOpenRef.current) {
      createCustomerWasOpenRef.current = false;
      createCustomerRequestedRef.current = false;
    }
  }, [isWindowTypeOpen]);

  /** חיפוש לקוח בלבד — לא טוען הזמנות / יתרות מחושבות / דוחות */
  useEffect(() => {
    if (skipSearchRef.current) return;
    const field = focusedComboRef.current;
    const q = field === "code" ? codeStr : field === "nameAr" ? nameArStr : nameEnStr;
    const trimmed = q.trim();
    const isUuid = CUSTOMER_SEARCH_UUID_RE.test(trimmed);
    const isNumericCode = field === "code" && /^\d+$/.test(trimmed);
    if (!trimmed || (!isUuid && !isNumericCode && trimmed.length < 2)) {
      setHits([]);
      setIsSearching(false);
      return;
    }

    const debounceMs = isCustomerCaptureIndexReady(previewWorkCountry)
      ? 0
      : field === "code"
        ? CUSTOMER_CODE_SEARCH_DEBOUNCE_MS
        : CUSTOMER_NAME_SEARCH_DEBOUNCE_MS;
    const gen = ++searchGenRef.current;
    const abort = new AbortController();
    setIsSearching(true);

    const t = window.setTimeout(() => {
      void (async () => {
        const useConsoleTimer = typeof console !== "undefined" && typeof console.time === "function";
        if (useConsoleTimer) console.time("customer-search");
        try {
          const localRows: CustomerSearchRow[] = searchCustomerCaptureIndexLocal(trimmed, field);
          if (localRows.length > 0) {
            if (searchGenRef.current !== gen) return;
            setHits(prioritizeCustomerSearchRows(localRows, trimmed, 10));
            setActiveHitIndex(-1);
            setDropdownField(field);
            setCustomerCodeMissing(false);
            setIsSearching(false);
            return;
          }

          const searchWc = previewWorkCountry;
          const remoteRows = await searchCustomerSuggestionsClient(trimmed, {
            field: field === "code" ? "code" : "text",
            signal: abort.signal,
            workCountry: searchWc,
            limit: 10,
          });
          const rows = prioritizeCustomerSearchRows([...localRows, ...remoteRows], trimmed, 10);

          if (searchGenRef.current !== gen) return;

          setHits(rows);
          setActiveHitIndex(-1);
          setDropdownField(field);
          setCustomerCodeMissing(field === "code" && rows.length === 0);
        } catch (error) {
          if (error instanceof DOMException && error.name === "AbortError") return;
          if (searchGenRef.current !== gen) return;
          setErr("טעינת נתונים נכשלה");
          setHits([]);
        } finally {
          if (useConsoleTimer) console.timeEnd("customer-search");
          if (searchGenRef.current === gen) setIsSearching(false);
        }
      })();
    }, debounceMs);

    return () => {
      abort.abort();
      window.clearTimeout(t);
    };
  }, [codeStr, nameArStr, nameEnStr, pickCustomer, previewWorkCountry]);

  const openFullList = useCallback(async (field: ComboField) => {
    focusedComboRef.current = field;
    const rows = await listCustomersForOrderQuickPickAction(previewWorkCountry);
    setHits(rows.slice(0, 10));
    setDropdownField(field);
    setActiveHitIndex(-1);
  }, [previewWorkCountry]);

  const resetFormForNew = useCallback(() => {
    const nextDraft = `draft-${crypto.randomUUID()}`;
    docDraftKeyRef.current = nextDraft;
    setDocDraftKey(nextDraft);
    orderDocsLinkedRef.current = false;
    draftDocCountRef.current = 0;
    setDocLinkStatus(null);
    skipSearchRef.current = true;
    customerExtrasReqRef.current += 1;
    setSelectedCustomer(null);
    setExtras(null);
    setCodeStr("");
    setNameArStr("");
    setNameEnStr("");
    setPhoneStr("");
    setCustomerCodeMissing(false);
    setNotes("");
    setDealUsdStr("");
    setPaymentRows([]);
    setEditPaidUsd(0);
    setCommissionPercentStr(systemDefaultCommissionStr);
    commissionPercentTouchedRef.current = false;
    finalRateTouchedRef.current = false;
    setHits([]);
    setDropdownField(null);
    setActiveHitIndex(-1);
    setIsSearching(false);
    setErr(null);
    setPaymentMethod(PM.CASH);
    setPaymentBreakdown([]);
    setBreakdownModalOpen(false);
    setOrderStatus(OS.OPEN);
    setPaymentPointId("");
    setPaymentPointQuery("");
    {
      const code = globalWeek || DEFAULT_WEEK_CODE;
      const range = getAhWeekRange(code);
      if (range) {
        const def = defaultDateInWeekRange(range.from, range.to, formatYmdJerusalem());
        setOrderExecutionDateYmd(def);
      }
      setIntakeDateYmd(formatYmdJerusalem());
      setIntakeTimeHm(formatLocalHm(new Date()));
      setExecutionDateErr(null);
      setIntakeDateErr(null);
    }
    pendingCodeFocusRef.current = true;
    const focusCode = () => {
      skipSearchRef.current = false;
      const el = customerCodeInputRef.current;
      if (!el || el.disabled) return;
      el.focus();
      try {
        el.select();
      } catch {
        /* noop */
      }
      if (document.activeElement === el) pendingCodeFocusRef.current = false;
    };
    queueMicrotask(focusCode);
    window.setTimeout(focusCode, 0);
    window.requestAnimationFrame(() => {
      focusCode();
      window.requestAnimationFrame(focusCode);
    });
  }, [globalWeek, systemDefaultCommissionStr]);

  const refreshNextOrderNumberPreview = useCallback(() => {
    const gen = ++nextNumberGenRef.current;
    void fetchNextOrderNumber(displayWeekCode, previewWorkCountry).then((payload) => {
      if (gen !== nextNumberGenRef.current || !payload?.nextOrderNumber) return;
      setOrderNumberPreview(payload.nextOrderNumber);
    });
  }, [displayWeekCode, previewWorkCountry]);

  // Latest state ref — read at save time only. Lets performSave stay stable
  // across renders so the global keydown listener (Ctrl+Enter / Ctrl+N) doesn't
  // unbind/rebind on every keystroke in money/notes/customer fields.
  const performSaveStateRef = useRef({
    isSaving,
    isEdit,
    editGate,
    editInitialSnapshot,
    selectedCustomer,
    codeStr,
    dealUsdTotal,
    sourceCountry,
    loadedSourceCountry,
    canEditOrders,
    canCreateOrders,
    editOrderId,
    paymentPointId,
    paymentPointQuery,
    commissionUsdEffective,
    commissionUsdCalc,
    commissionPercentStr,
    loadedFeeUsd,
    loadedAmountUsd,
    loadedCommissionPercentStr,
    loadedPaymentMethod,
    loadedFinalRateStr,
    orderExecutionDateYmd,
    intakeDateYmd,
    intakeTimeHm,
    paymentMethod,
    paymentBreakdown,
    paymentRows,
    paymentBlockError,
    orderStatus,
    notes,
    nameArStr,
    nameEnStr,
    financial: financeEffective,
    orderCountries,
    finalRate,
    displayWeekCode,
    isDebtWithdrawalCapture,
  });
  performSaveStateRef.current = {
    isSaving,
    isEdit,
    editGate,
    editInitialSnapshot,
    selectedCustomer,
    codeStr,
    dealUsdTotal,
    sourceCountry,
    loadedSourceCountry,
    canEditOrders,
    canCreateOrders,
    editOrderId,
    paymentPointId,
    paymentPointQuery,
    commissionUsdEffective,
    commissionUsdCalc,
    commissionPercentStr,
    loadedFeeUsd,
    loadedAmountUsd,
    loadedCommissionPercentStr,
    loadedPaymentMethod,
    loadedFinalRateStr,
    orderExecutionDateYmd,
    intakeDateYmd,
    intakeTimeHm,
    paymentMethod,
    paymentBreakdown,
    paymentRows,
    paymentBlockError,
    orderStatus,
    notes,
    nameArStr,
    nameEnStr,
    financial: financeEffective,
    orderCountries,
    finalRate,
    displayWeekCode,
    isDebtWithdrawalCapture,
  };

  const saveNeedsSensitiveApproval = useMemo(() => {
    if (!isEdit || editGate?.viewerIsAdmin || !editInitialSnapshot) return false;
    return orderEditSaveRequiresApproval(editInitialSnapshot, {
      customerLabel: selectedCustomer?.label ?? editInitialSnapshot.customerLabel,
      customerCode: selectedCustomer?.code ?? editInitialSnapshot.customerCode,
      amountUsd: roundMoney2(dealUsdTotal).toFixed(2),
      feeUsd: commissionUsdEffective.toFixed(2),
      commissionPercent: commissionPercentStr,
      paymentMethod: isCompositePaymentMethod(paymentMethod) ? COMPOSITE_PM : paymentMethod,
      status: orderStatus,
      notes: notes.trim(),
      sourceCountry:
        coerceOrderCountryForForm(sourceCountry) ||
        coerceOrderCountryForForm(loadedSourceCountry) ||
        editInitialSnapshot.sourceCountry,
      locationName: paymentPointQuery.trim() || null,
      orderExecutionDateYmd,
      intakeDateYmd,
      intakeTimeHm,
      weekCode: displayWeekCode,
    });
  }, [
    isEdit,
    editGate?.viewerIsAdmin,
    editInitialSnapshot,
    selectedCustomer,
    dealUsdTotal,
    commissionUsdEffective,
    commissionPercentStr,
    paymentRows,
    orderStatus,
    notes,
    sourceCountry,
    loadedSourceCountry,
    paymentPointQuery,
    orderExecutionDateYmd,
    intakeDateYmd,
    intakeTimeHm,
    displayWeekCode,
  ]);

  const performSave = useCallback(
    async (keepOpen: boolean) => {
      const s = performSaveStateRef.current;
      if (saveLockRef.current || s.isSaving) return;
      if (s.isEdit && s.editGate?.hasPendingEditRequest) {
        setErr("קיימת בקשת עדכון ממתינה — לא ניתן לשלוח בקשה נוספת עד לטיפול מנהל.");
        return;
      }

      const cust = s.selectedCustomer;
      if (!cust) {
        setErr("יש לבחור לקוח מהרשימה");
        return;
      }

      if (!Number.isFinite(s.dealUsdTotal) || s.dealUsdTotal <= 0) {
        setErr("יש להזין סכום עסקה (₪ או $)");
        return;
      }
      const countryForSave =
        coerceOrderCountryForForm(s.sourceCountry) ||
        (s.isEdit ? coerceOrderCountryForForm(s.loadedSourceCountry) : "");
      if (!countryForSave) {
        setErr("יש לבחור מדינת מקור");
        return;
      }

      if (s.isEdit && (!s.canEditOrders || !s.editOrderId)) {
        setErr("אין הרשאה לעריכה");
        return;
      }
      if (!s.isEdit && !s.canCreateOrders) {
        setErr("אין הרשאה ליצירת הזמנה");
        return;
      }

      const intakeDraft =
        !s.paymentPointId.trim() && s.paymentPointQuery.trim() ? s.paymentPointQuery.trim() : "";
      if (intakeDraft && intakeDraft.length < 2) {
        setErr("מקום תשלום: יש לבחור מהרשימה או להזין לפחות שני תווים");
        return;
      }

      if (!s.orderExecutionDateYmd.trim() || !isValidYmd(s.orderExecutionDateYmd)) {
        setExecutionDateErr("יש להזין תאריך הזמנה תקין");
        setErr("יש להזין תאריך הזמנה תקין");
        return;
      }
      if (
        !s.isEdit &&
        shouldRejectNewOpenOrderInClosedWeek({
          status: s.orderStatus,
          orderWeekCode: s.displayWeekCode,
        })
      ) {
        setErr(HISTORICAL_OPEN_ORDER_NOT_SAVED_MESSAGE);
        return;
      }
      if (!s.intakeDateYmd.trim() || !isValidYmd(s.intakeDateYmd)) {
        setIntakeDateErr("יש להזין תאריך הזנה תקין");
        setErr("יש להזין תאריך הזנה תקין");
        return;
      }

      if (s.paymentBlockError && !s.isDebtWithdrawalCapture) {
        setErr(s.paymentBlockError);
        return;
      }

      saveLockRef.current = true;
      try {
        setIsSaving(true);
        setErr(null);

        const extras = captureExtrasFromPanel(s.financial, s.finalRate, cust, s.orderCountries);

        const payable = roundMoney2(s.dealUsdTotal + s.commissionUsdEffective);
        const primaryPaymentMethod = isCompositePaymentMethod(s.paymentMethod)
          ? COMPOSITE_PM
          : s.isEdit
            ? s.paymentMethod.trim()
            : (s.paymentMethod.trim() || PM.CASH);
        const breakdownForSave = isCompositePaymentMethod(s.paymentMethod)
          ? s.paymentBreakdown
          : primaryPaymentMethod
            ? paymentBreakdownForSave(primaryPaymentMethod, [], payable, finalRate)
            : [];

        const savePayload = (feeStr: string) =>
          s.isEdit
            ? {
                mode: "update" as const,
                orderId: s.editOrderId,
                ...extras,
                orderExecutionDateYmd: s.orderExecutionDateYmd,
                intakeDateYmd: s.intakeDateYmd,
                intakeTimeHm: s.intakeTimeHm,
                customerId: cust.id,
                amountUsd: roundMoney2(s.dealUsdTotal).toFixed(2),
                feeUsd: feeStr,
                commissionPercent: s.commissionPercentStr,
                finalRateOverride: s.finalRate > 0 ? String(s.finalRate) : null,
                keepExistingOrderRates: !finalRateTouchedRef.current,
                paymentMethod: primaryPaymentMethod,
                paymentBreakdown: breakdownForSave,
                status: s.orderStatus,
                notes: s.notes.trim() || undefined,
                paymentPointId: s.paymentPointId.trim() || null,
                locationId: s.paymentPointId.trim() || null,
                intakeLocationDraftName:
                  !s.paymentPointId.trim() && s.paymentPointQuery.trim() ? s.paymentPointQuery.trim() : undefined,
                sourceCountry: countryForSave,
                draftNameAr: s.nameArStr.trim() || null,
                draftNameEn: s.nameEnStr.trim() || null,
              }
            : {
                mode: "create" as const,
                ...extras,
                orderExecutionDateYmd: s.orderExecutionDateYmd,
                intakeDateYmd: s.intakeDateYmd,
                intakeTimeHm: s.intakeTimeHm,
                customerId: cust.id,
                amountUsd: roundMoney2(s.dealUsdTotal).toFixed(2),
                feeUsd: feeStr,
                commissionPercent: s.commissionPercentStr,
                finalRateOverride: s.finalRate > 0 ? String(s.finalRate) : null,
                paymentMethod: primaryPaymentMethod,
                paymentBreakdown: breakdownForSave,
                status: s.orderStatus,
                notes: s.notes.trim() || undefined,
                paymentPointId: s.paymentPointId.trim() || null,
                locationId: s.paymentPointId.trim() || null,
                intakeLocationDraftName:
                  !s.paymentPointId.trim() && s.paymentPointQuery.trim() ? s.paymentPointQuery.trim() : undefined,
                vatPercent: String(VAT_RATE_PERCENT),
                sourceCountry: countryForSave,
                draftNameAr: s.nameArStr.trim() || null,
                draftNameEn: s.nameEnStr.trim() || null,
              };

        if (s.isEdit) {
          const feeStr = s.commissionUsdEffective.toFixed(2);
          const payload = savePayload(feeStr);

          const needsApproval =
            !s.editGate?.viewerIsAdmin &&
            orderEditSaveRequiresApproval(s.editInitialSnapshot, {
              customerLabel: cust.label,
              customerCode: cust.code ?? null,
              amountUsd: roundMoney2(s.dealUsdTotal).toFixed(2),
              feeUsd: feeStr,
              commissionPercent: s.commissionPercentStr,
              paymentMethod: isCompositePaymentMethod(s.paymentMethod) ? COMPOSITE_PM : s.paymentMethod,
              status: s.orderStatus,
              notes: s.notes.trim(),
              sourceCountry: countryForSave,
              locationName: s.paymentPointQuery.trim() || null,
              orderExecutionDateYmd: s.orderExecutionDateYmd,
              intakeDateYmd: s.intakeDateYmd,
              intakeTimeHm: s.intakeTimeHm,
              weekCode: s.displayWeekCode,
            });

          if (needsApproval) {
            pendingUpdatePayloadRef.current = payload;
            pendingUpdateDisplayRef.current = {
              customerLabel: cust.label,
              customerCode: cust.code ?? null,
              locationName: s.paymentPointQuery.trim() || null,
            };
            setEditRequestReason("");
            setEditRequestFlash(null);
            setEditRequestOpen(true);
            setIsSaving(false);
            return;
          }

          const res = await saveCaptureFast(payload);
          if (!res.ok) throw new Error(res.error);
          const draftKey = docDraftKeyRef.current;
          const savedOrderId = res.saved?.orderId;
          if (res.notice) {
            orderDocsLinkedRef.current = true;
            setIsSaving(false);
            onToast(res.notice);
            onClose();
            queueMicrotask(() => {
              window.dispatchEvent(new CustomEvent("wego:balances-refresh"));
              dispatchOrdersListRefresh({
                orderId: s.editOrderId ?? undefined,
                orderNumber: res.orderNumber ?? undefined,
              });
              onSaved?.();
            });
            return;
          }
          if (savedOrderId && savedOrderId !== s.editOrderId) {
            throw new Error("השמירה יצרה הזמנה אחרת במקום לעדכן את ההזמנה הקיימת");
          }
          orderDocsLinkedRef.current = true;
          setIsSaving(false);
          onToast("ההזמנה נשמרה");
          if (canAttachDraftDocuments(draftKey, savedOrderId)) {
            setDocLinkStatus("משייך מסמכים…");
            void attachDraftDocumentsAction(draftKey, savedOrderId!, "ORDER").then((linked) => {
              setDocLinkStatus(linked.ok ? "המסמכים שויכו להזמנה" : "שיוך המסמכים נכשל");
            });
          }
          if (keepOpen) {
            /* stay open */
          } else {
            onClose();
          }
          queueMicrotask(() => {
            window.dispatchEvent(new CustomEvent("wego:balances-refresh"));
            dispatchOrdersListRefresh({
              orderId: res.saved?.orderId,
              orderNumber: res.orderNumber ?? undefined,
            });
            onSaved?.();
          });
        } else {
          const feeStr = s.commissionUsdCalc.toFixed(2);
          const res = await saveCaptureFast(savePayload(feeStr));
          if (!res.ok) throw new Error(res.error);
          const draftKey = docDraftKeyRef.current;
          const savedOrderId = res.saved?.orderId;
          const shouldAttach =
            shouldAttachDraftDocumentsAfterSave(draftDocCountRef.current) &&
            canAttachDraftDocuments(draftKey, savedOrderId);
          orderDocsLinkedRef.current = true;
          setIsSaving(false);
          onToast("ההזמנה נשמרה");
          if (shouldAttach) {
            setDocLinkStatus("משייך מסמכים…");
            void attachDraftDocumentsAction(draftKey, savedOrderId!, "ORDER").then((linked) => {
              setDocLinkStatus(linked.ok ? "המסמכים שויכו להזמנה" : "שיוך המסמכים נכשל");
            });
          }
          if (res.notice) {
            onToast(res.notice);
          }
          const workCountryForNext = workCountryFromOrderSourceCountry(countryForSave);
          if (res.nextOrderNumberPreview) {
            rememberNextOrderNumber(s.displayWeekCode, workCountryForNext, res.nextOrderNumberPreview);
            setOrderNumberPreview(res.nextOrderNumberPreview);
          }
          if (keepOpen) {
            resetFormForNew();
            if (!res.nextOrderNumberPreview) {
              const cached = peekCachedNextOrderNumber(s.displayWeekCode, workCountryForNext);
              if (cached) setOrderNumberPreview(cached);
              const gen = ++nextNumberGenRef.current;
              void fetchNextOrderNumber(s.displayWeekCode, workCountryForNext).then((payload) => {
                if (gen !== nextNumberGenRef.current || !payload?.nextOrderNumber) return;
                setOrderNumberPreview(payload.nextOrderNumber);
              });
            }
          } else {
            onClose();
          }
          queueMicrotask(() => {
            window.dispatchEvent(new CustomEvent("wego:balances-refresh"));
            dispatchOrdersListRefresh({
              orderId: res.saved?.orderId,
              orderNumber: res.orderNumber ?? undefined,
            });
            onSaved?.();
          });
        }
        return;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "שגיאה בשמירה";
        setErr(msg);
        onToast("שגיאה בשמירה");
      } finally {
        saveLockRef.current = false;
        setIsSaving(false);
      }
    },
    [pickCustomer, onToast, onSaved, onClose, resetFormForNew],
  );

  const captureDirtyRef = useRef(false);
  captureDirtyRef.current =
    !isEdit &&
    (Boolean(selectedCustomer) ||
      codeStr.trim() !== "" ||
      nameArStr.trim() !== "" ||
      nameEnStr.trim() !== "" ||
      phoneStr.trim() !== "" ||
      notes.trim() !== "" ||
      dealUsdTotal > 0 ||
      paymentRows.length > 0 ||
      paymentBreakdown.length > 0 ||
      paymentMethod !== PM.CASH ||
      orderStatus !== OS.OPEN ||
      commissionPercentTouchedRef.current ||
      finalRateTouchedRef.current);

  const requestNewCapture = useCallback(() => {
    const state = performSaveStateRef.current;
    if (state.isEdit || state.isSaving || saveLockRef.current || newCaptureLockRef.current) return;
    newCaptureLockRef.current = true;
    if (!captureDirtyRef.current) {
      resetFormForNew();
      refreshNextOrderNumberPreview();
      newCaptureLockRef.current = false;
      return;
    }
    void performSave(true).finally(() => {
      newCaptureLockRef.current = false;
    });
  }, [performSave, resetFormForNew, refreshNextOrderNumberPreview]);

  const onSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      if (operationCompletedLocked || editGate?.editAllowed === false) {
        setErr(editGate?.readOnlyReason ?? ORDER_OPERATION_COMPLETED_READONLY_ERROR);
        return;
      }
      void performSave(false);
    },
    [operationCompletedLocked, performSave],
  );

  /** Initial focus on customer code input (create mode) + keyboard shortcuts */
  useEffect(() => {
    if (target.mode !== "create") return;
    const t = window.setTimeout(() => {
      customerCodeInputRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(t);
  }, [target.mode]);

  useEffect(() => {
    if (isSaving || !pendingCodeFocusRef.current) return;
    const focusCode = () => {
      const el = customerCodeInputRef.current;
      if (!el || el.disabled) return;
      skipSearchRef.current = false;
      el.focus();
      try {
        el.select();
      } catch {
        /* noop */
      }
      if (document.activeElement === el) pendingCodeFocusRef.current = false;
    };
    focusCode();
    const t = window.setTimeout(focusCode, 0);
    return () => window.clearTimeout(t);
  }, [isSaving]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isSaving) return;
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        void performSave(false);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === "n" || e.key === "N")) {
        if (isEdit) return;
        e.preventDefault();
        requestNewCapture();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [performSave, requestNewCapture, isSaving, isEdit]);

  const customerMiniLine = useMemo(() => {
    if (!selectedCustomer || !extras) return "";
    const name = primaryCustomerDisplayName({
      nameAr: nameArStr.trim() || null,
      nameEn: nameEnStr.trim() || null,
      displayName: selectedCustomer.label,
    });
    const phone = (phoneStr || extras.phone || "").trim();
    const place = [extras.city, extras.address].filter(Boolean).join(" · ");
    const parts = [name, phone, place].filter((p) => p.length > 0);
    return parts.join(" | ");
  }, [selectedCustomer, extras, nameEnStr, nameArStr, phoneStr]);

  function blurCloseDropdown() {
    window.setTimeout(() => {
      setDropdownField(null);
      setActiveHitIndex(-1);
    }, 180);
  }

  const closeCustomerDropdown = useCallback(() => {
    setDropdownField(null);
    setHits([]);
    setActiveHitIndex(-1);
  }, []);

  const handleCustomerSearchKeyDown = useCallback((field: ComboField, e: ReactKeyboardEvent<HTMLInputElement>) => {
    const hitsCount = hitsRef.current.length;
    if (e.key === "Escape") {
      e.preventDefault();
      closeCustomerDropdown();
      return;
    }
    if (e.key === "ArrowDown") {
      if (hitsCount === 0) return;
      e.preventDefault();
      setDropdownField(field);
      const nextIndex = Math.min(activeHitIndexRef.current + 1, hitsCount - 1);
      activeHitIndexRef.current = nextIndex;
      setActiveHitIndex(nextIndex);
      return;
    }
    if (e.key === "ArrowUp") {
      if (hitsCount === 0) return;
      e.preventDefault();
      setDropdownField(field);
      const nextIndex = activeHitIndexRef.current <= 0 ? -1 : activeHitIndexRef.current - 1;
      activeHitIndexRef.current = nextIndex;
      setActiveHitIndex(nextIndex);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      if (field === "code") {
        void commitCustomerCodeFromEnter();
        return;
      }
      if (
        dropdownFieldRef.current === field &&
        activeHitIndexRef.current >= 0 &&
        hitsRef.current[activeHitIndexRef.current]
      ) {
        pickCustomer(hitsRef.current[activeHitIndexRef.current]!);
      }
    }
  }, [closeCustomerDropdown, commitCustomerCodeFromEnter, pickCustomer]);

  const handlePaymentMethodChange = useCallback(
    (method: string) => {
      closeCustomerDropdown();
      if (!method.trim()) return;
      if (isCompositePaymentMethod(method)) {
        setBreakdownModalOpen(true);
        return;
      }
      setPaymentMethod(method);
      setPaymentBreakdown([]);
      setPaymentRows([]);
    },
    [closeCustomerDropdown],
  );

  if (target.mode === "create" && !canCreateOrders) return null;
  if (target.mode === "edit" && !canEditOrders) return null;

  if (isEdit && loadOrderBusy) {
    return (
      <div className="adm-order-create-legacy-wrap">
        <p className="adm-order-work-panel-loading">טוען…</p>
      </div>
    );
  }

  const editDenied = Boolean(isEdit && editGate && editGate.editAllowed === false);
  const formLocked = Boolean(isEdit && (editGate?.hasPendingEditRequest || operationCompletedLocked || editDenied));
  const fieldDisabled = isSaving || formLocked;
  const readOnlyReason =
    editGate?.readOnlyReason ??
    (operationCompletedLocked ? ORDER_OPERATION_COMPLETED_READONLY_ERROR : null);


  return (
    <div className="adm-order-create-legacy-wrap adm-oc-pro-wrap">
      <form
        className="adm-order-create adm-order-create--legacy adm-capture-order-shell adm-oc-pro"
        onSubmit={onSubmit}
        dir="rtl"
      >
        <header className="adm-oc-pro-header adm-oc-intake-row1" dir="rtl">
          <div className="adm-oc-pro-header__title">
            <span className="adm-oc-pro-header__icon" aria-hidden>
              <FileText size={18} strokeWidth={2.2} />
            </span>
            <h2>{isEdit ? (formLocked ? "צפייה בהזמנה" : "עריכת הזמנה") : "קליטת הזמנה"}</h2>
            {isEdit && (operationCompletedLocked || editDenied) && readOnlyReason ? (
              <span className="adm-order-update-req-badge adm-order-update-req-badge--pending">
                {operationCompletedLocked ? <Lock size={13} strokeWidth={2.2} aria-hidden /> : null}
                {readOnlyReason}
              </span>
            ) : null}
            {isEdit && editGate?.latestUpdateRequestStatus === OrderEditRequestStatus.PENDING ? (
              <span className="adm-order-update-req-badge adm-order-update-req-badge--pending">ממתין לאישור עדכון</span>
            ) : null}
            {isEdit && editGate?.latestUpdateRequestStatus === OrderEditRequestStatus.APPROVED ? (
              <span className="adm-order-update-req-badge adm-order-update-req-badge--approved">מאושר</span>
            ) : null}
            {isEdit && editGate?.latestUpdateRequestStatus === OrderEditRequestStatus.REJECTED ? (
              <span className="adm-order-update-req-badge adm-order-update-req-badge--rejected">נדחה</span>
            ) : null}
          </div>
          <DocumentAttachActions
            entityType="ORDER"
            entityId={documentEntityId}
            disabled={fieldDisabled}
            onUploaded={(docs) => {
              draftDocCountRef.current += docs.length;
            }}
          />
          {docLinkStatus ? <p className="adm-win-meta">{docLinkStatus}</p> : null}
        <div className="adm-oc-legacy-topbar adm-oc-pro-topbar">
          <span className="adm-oc-legacy-topbar-item adm-oc-pro-item adm-oc-pro-week-cell">
            <label htmlFor={idp("week-inp")} className="adm-oc-legacy-micro-label adm-oc-pro-mlbl">
              <CalendarDays size={12} strokeWidth={2.2} aria-hidden /> שבוע עבודה
            </label>
            <div className="adm-oc-pro-week-line" dir="ltr">
            <div className="adm-oc-week-row adm-oc-pro-week" dir="ltr">
              <AhWeekNavPrevButton
                className="adm-oc-week-arrow"
                variant="angle"
                disabled={fieldDisabled}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  applyWeekNumber(goToPrevWeekNumber(currentWeekNumber));
                  setWeekInputErr(null);
                }}
              />
              <input
                id={idp("week-inp")}
                type="text"
                className={weekInputErr ? "adm-oc-legacy-top-inp adm-oc-week-inp--err" : "adm-oc-legacy-top-inp"}
                value={weekDraft}
                dir="ltr"
                list={idp("week-list")}
                disabled={fieldDisabled}
                title={weekInputErr || "משנה את תאריך ההזמנה — השבוע מחושב אוטומטית"}
                onChange={(e) => {
                  const up = e.target.value.trim().toUpperCase();
                  setWeekDraft(up);

                  const num = parseWeekNumber(up);
                  if (num == null) {
                    setWeekInputErr(up ? "שבוע לא תקין" : null);
                    return;
                  }
                  setWeekInputErr(null);
                  applyWeekNumber(num);
                }}
                onBlur={() => {
                  const num = parseWeekNumber(weekDraft.trim().toUpperCase());
                  if (num == null) {
                    setWeekInputErr(null);
                    setWeekDraft(displayWeekCode);
                    return;
                  }
                  setWeekDraft(toWeekCode(num));
                }}
              />
              <AhWeekNavNextButton
                className="adm-oc-week-arrow"
                variant="angle"
                disabled={fieldDisabled}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  applyWeekNumber(goToNextWeekNumber(currentWeekNumber));
                  setWeekInputErr(null);
                }}
              />
              <button
                type="button"
                className="adm-oc-week-dd"
                disabled={fieldDisabled}
                aria-label="רשימת שבועות"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  const el = document.getElementById(idp("week-inp")) as HTMLInputElement | null;
                  el?.focus();
                }}
              >
                ▼
              </button>
              <datalist id={idp("week-list")}>
                {weekOptions.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </div>
            </div>
          </span>
          <span className="adm-oc-legacy-topbar-item adm-oc-pro-item">
            <label htmlFor={idp("ordnum-top")} className="adm-oc-legacy-micro-label adm-oc-pro-mlbl">
              <Hash size={12} strokeWidth={2.2} aria-hidden /> מספר הזמנה
            </label>
            <input
              id={idp("ordnum-top")}
              type="text"
              readOnly
              className="adm-oc-legacy-top-inp adm-oc-pro-inp--ro"
              value={orderNumberPreview}
              dir="ltr"
            />
          </span>
          <span className="adm-oc-legacy-topbar-item adm-oc-pro-item">
            <label htmlFor={idp("country")} className="adm-oc-legacy-micro-label adm-oc-pro-mlbl">
              <Globe2 size={12} strokeWidth={2.2} aria-hidden /> מדינה
            </label>
            <ErpSearchCombobox
              id={idp("country")}
              className="adm-oc-country-combo"
              inputClassName="adm-oc-legacy-top-sel"
              value={sourceCountry}
              label={sourceCountry ? orderCountryLabel(sourceCountry) : ""}
              disabled={fieldDisabled}
              entityName="מדינה"
              placeholder="בחרו או חפשו מדינה…"
              options={countryComboboxOptions}
              onChange={(id) => {
                closeCustomerDropdown();
                setSourceCountry(id as OrderCountryCode);
              }}
            />
          </span>
          <span className="adm-oc-legacy-topbar-item adm-oc-pro-item">
            <label className="adm-oc-legacy-micro-label adm-oc-pro-mlbl">
              <DollarSign size={12} strokeWidth={2.2} aria-hidden /> שער דולר
            </label>
            <input
              type="text"
              inputMode="decimal"
              className="adm-oc-legacy-top-inp adm-oc-pro-inp"
              value={finalRateStr}
              dir="ltr"
              disabled={fieldDisabled}
              title="שער דולר להזמנה זו (ננעל לאחר שמירה)"
              onChange={(e) => { finalRateTouchedRef.current = true; setFinalRateStr(e.target.value); }}
            />
          </span>
          <span className="adm-oc-legacy-topbar-item adm-oc-pro-item">
            <label className="adm-oc-legacy-micro-label adm-oc-pro-mlbl">
              <Percent size={12} strokeWidth={2.2} aria-hidden /> אחוז עמלה
            </label>
            <input
              type="text"
              inputMode="decimal"
              className={
                commissionPercentCustomized
                  ? "adm-oc-legacy-top-inp adm-oc-pro-inp adm-oc-pro-inp--commission-override"
                  : "adm-oc-legacy-top-inp adm-oc-pro-inp"
              }
              value={commissionPercentStr}
              dir="ltr"
              disabled={fieldDisabled}
              title={
                commissionPercentCustomized
                  ? "עמלה מותאמת להזמנה זו (ברירת מחדל מערכת: " + systemDefaultCommissionStr + "%)"
                  : "אחוז עמלה — ברירת מחדל מערכת: " + systemDefaultCommissionStr + "%"
              }
              onChange={(e) => {
                commissionPercentTouchedRef.current = true;
                setCommissionPercentStr(sanitizeCommissionPercentInput(e.target.value));
              }}
            />
          </span>
          <span className="adm-oc-legacy-topbar-item adm-oc-pro-item">
            <label htmlFor={idp("phone-top")} className="adm-oc-legacy-micro-label adm-oc-pro-mlbl">
              <Phone size={12} strokeWidth={2.2} aria-hidden /> טלפון
            </label>
            <input
              id={idp("phone-top")}
              type="text"
              readOnly
              className="adm-oc-legacy-top-inp adm-oc-pro-inp--ro"
              value={phoneStr}
              dir="ltr"
              placeholder="—"
              title="מתמלא אוטומטית לפי הלקוח"
            />
          </span>
        </div>
        </header>

        <div
          className="order-top-toolbar adm-oc-intake-row2"
          dir="rtl"
          aria-label={isEdit ? "תאריכי קליטה וביצוע" : "פעולות מהירות ותאריכי קליטה"}
        >
          <div
            className="order-top-toolbar__range"
            role="group"
            aria-label="טווח שבוע"
            title="שבוע AH מחושב מתאריך הזמנה"
          >
            <span className="order-top-toolbar__range-lbl">טווח שבוע</span>
            <span className="order-top-toolbar__range-dates" dir="ltr">
              {weekRangeLabel}
            </span>
            <span className="order-top-toolbar__range-sep" aria-hidden>
              ·
            </span>
            <span className="order-top-toolbar__range-code" dir="ltr">
              {displayWeekCode}
            </span>
          </div>
          <div className="order-top-toolbar__item">
            <label htmlFor={idp("intake-time")} className="order-top-toolbar__lbl">
              שעת הזנה
            </label>
            <input
              id={idp("intake-time")}
              type="time"
              className={
                intakeDateErr
                  ? "order-top-toolbar__inp order-top-toolbar__inp--time is-err"
                  : "order-top-toolbar__inp order-top-toolbar__inp--time"
              }
              disabled={fieldDisabled}
              dir="ltr"
              value={intakeTimeHm}
              onChange={(e) => setIntakeTimeHm(e.target.value)}
            />
          </div>
          <div className="order-top-toolbar__item">
            <label htmlFor={idp("intake-date")} className="order-top-toolbar__lbl">
              תאריך הזנה
            </label>
            <input
              id={idp("intake-date")}
              type="date"
              className={intakeDateErr ? "order-top-toolbar__inp is-err" : "order-top-toolbar__inp"}
              disabled={fieldDisabled}
              dir="ltr"
              value={intakeDateYmd}
              title="מתי ההזמנה נכנסה למערכת — לא משפיע על שבוע או דוחות"
              onChange={(e) => onIntakeDateChange(e.target.value)}
            />
          </div>
          <div className="order-top-toolbar__item">
            <label htmlFor={idp("exec-date")} className="order-top-toolbar__lbl">
              תאריך הזמנה
            </label>
            <input
              id={idp("exec-date")}
              type="date"
              className={executionDateErr ? "order-top-toolbar__inp is-err" : "order-top-toolbar__inp"}
              disabled={fieldDisabled}
              dir="ltr"
              value={orderExecutionDateYmd}
              title="תאריך עסקי — קובע שבוע AH, דוחות וסינונים"
              onChange={(e) => onExecutionDateChange(e.target.value)}
            />
          </div>
          {!isEdit ? (
            <div className="order-top-toolbar__actions">
              {canCreateOrders ? (
                <button
                  type="button"
                  className="adm-oc-pro-new-customer"
                  disabled={fieldDisabled}
                  title="יצירת לקוח חדש ומילוי אוטומטי בטופס"
                  onClick={() => openNewCustomerModal()}
                >
                  <Plus size={15} strokeWidth={2.4} aria-hidden />
                  <span>לקוח חדש</span>
                </button>
              ) : null}
            </div>
          ) : null}
          {executionDateErr || intakeDateErr ? (
            <p className="order-top-toolbar__errs">
              {[executionDateErr, intakeDateErr].filter(Boolean).join(" · ")}
            </p>
          ) : null}
        </div>

        <div className="adm-oc-pro-scroll">
        {err ? <div className="adm-error adm-error--compact adm-oc-legacy-err">{err}</div> : null}

        {isEdit && formLocked ? (
          <div className="adm-oc-edit-lock-banner" role="status">
            <p>קיימת בקשת עדכון ממתינה להזמנה זו. ההזמנה במערכת לא תשתנה עד אישור מנהל.</p>
            {editGate?.pendingEditRequestOwnedByMe ? (
              <p style={{ marginTop: "0.35rem", fontWeight: 700 }}>הבקשה שלך ממתינה לאישור.</p>
            ) : (
              <p style={{ marginTop: "0.35rem", fontWeight: 700 }}>בקשה ממתינה (מעובד אחר).</p>
            )}
          </div>
        ) : null}

        {isEdit && !editGate?.viewerIsAdmin && !formLocked ? (
          <div className="adm-oc-edit-unlock-hint" role="status">
            שינוי בסכום, עמלה, לקוח, שבוע, מדינה, תשלום, הערות או מקום תשלום — יישלח לאישור מנהל.
          </div>
        ) : null}

        <div className="modal-container adm-oc-pro-grid">
          <div className="modal-main adm-oc-pro-main">
            <Card className="adm-oc-pro-card adm-oc-pro-card--general adm-oc-intake-row3">
              <div className="adm-oc-pro-section adm-oc-pro-section--customer">
                <h3 className="adm-oc-pro-section-title adm-oc-pro-section-title--customer">
                  <Search size={12} strokeWidth={2.4} aria-hidden />
                  <span>לקוח</span>
                </h3>
        {/* שורה ראשית — גדולה */}
        <div className="adm-oc-legacy-mainrow adm-oc-pro-mainrow">
          <div className={`adm-oc-legacy-main-field adm-oc-pro-field--code${dropdownField === "code" && hits.length > 0 ? " adm-oc-legacy-main-field--open" : ""}`}>
            <label htmlFor={idp("code-main")} className="adm-oc-pro-lbl adm-oc-pro-lbl--code">
              <Search size={12} strokeWidth={2.4} aria-hidden /> קוד לקוח
            </label>
            <div className="adm-oc-legacy-main-code-with-icon">
              <div className="adm-oc-legacy-main-code-wrap adm-oc-pro-code-wrap">
                <span className="adm-oc-pro-code-search" aria-hidden>
                  <Search size={14} strokeWidth={2.4} />
                </span>
                <input
                  id={idp("code-main")}
                  ref={customerCodeInputRef}
                  type="text"
                  autoComplete="off"
                  className="adm-oc-legacy-main-inp adm-oc-pro-code-inp"
                  disabled={fieldDisabled}
                  dir="ltr"
                  value={codeStr}
                  placeholder="קוד / שם / טלפון"
                  onChange={(e) => {
                    const v = e.target.value;
                    setCustomerCodeMissing(false);
                    const curCode = selectedCustomer?.code?.trim() || "";
                    if (selectedCustomer && v.trim() !== curCode && v.trim() !== selectedCustomer.id) {
                      clearSelectedCustomerFromTyping("code", v);
                    } else {
                      setCodeStr(v);
                    }
                  }}
                  onFocus={() => {
                    focusedComboRef.current = "code";
                  }}
                  onBlur={() => {
                    blurCloseDropdown();
                  }}
                  onKeyDown={(e) => handleCustomerSearchKeyDown("code", e)}
                />
                {isSearching ? <span className="adm-oc-inline-spinner" aria-hidden /> : null}
                <button
                  type="button"
                  className="adm-oc-legacy-main-arrow"
                  disabled={fieldDisabled}
                  aria-label="רשימה מלאה"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void openFullList("code")}
                >
                  ▼
                </button>
                {dropdownField === "code" && hits.length > 0 ? (
                  <ul className="adm-oc-legacy-dd adm-oc-legacy-dd--main" role="listbox">
                    {hits.map((row, idx) => (
                      <li key={row.id}>
                        <button
                          type="button"
                          className={`adm-oc-legacy-dd-item${idx === activeHitIndex ? " is-active" : ""}`}
                          aria-selected={idx === activeHitIndex}
                          onMouseEnter={() => setActiveHitIndex(idx)}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            pickCustomer(row);
                          }}
                          onClick={() => pickCustomer(row)}
                        >
                          <span>{row.label}</span>
                          <span dir="ltr" className="adm-oc-legacy-dd-meta">
                            {customerDisplayCode(row)}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
              <button
                type="button"
                className="adm-oc-legacy-customer-card-btn"
                disabled={fieldDisabled || !selectedCustomer}
                title="פתח כרטסת לקוח"
                aria-label="פתח כרטסת לקוח"
                onClick={openCustomerCard}
              >
                <User size={16} strokeWidth={2} aria-hidden />
              </button>
            </div>
            {!isEdit && customerCodeMissing && codeStr.trim() && !selectedCustomer && canCreateOrders ? (
              <div className="adm-oc-missing-customer" role="status" aria-live="polite">
                <p className="adm-oc-missing-customer__msg">לא נמצאו לקוחות מתאימים. להוסיף לקוח חדש?</p>
                <button
                  type="button"
                  className="adm-oc-missing-customer__btn"
                  disabled={fieldDisabled}
                  onClick={() => openNewCustomerModal()}
                >
                  <Plus size={15} strokeWidth={2.4} aria-hidden />
                  <span>לקוח חדש</span>
                </button>
              </div>
            ) : null}
          </div>
        </div>

            <div className="adm-oc-legacy-center adm-oc-pro-customer-center">
            <div className="adm-oc-legacy-search-row">
              {/* ערבית */}
              <div className="adm-oc-legacy-field-wrap">
                <label htmlFor={idp("c-ar")}>שם ערבית</label>
                <div className="adm-oc-legacy-input-row">
                  <input
                    id={idp("c-ar")}
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    disabled={fieldDisabled}
                    dir="rtl"
                    className="adm-oc-legacy-combo-inp"
                    placeholder="הזן שם בערבית"
                    value={nameArStr}
                    onChange={(e) => {
                      if (selectedCustomer && e.target.value !== nameArStr) {
                        clearSelectedCustomerFromTyping("nameAr", e.target.value);
                      } else {
                        setNameArStr(e.target.value);
                      }
                    }}
                    onFocus={() => {
                      focusedComboRef.current = "nameAr";
                    }}
                    onBlur={blurCloseDropdown}
                    onKeyDown={(e) => handleCustomerSearchKeyDown("nameAr", e)}
                  />
                  <button
                    type="button"
                    data-oc-arrow
                    className="adm-oc-legacy-arrow"
                    disabled={fieldDisabled}
                    aria-label="רשימה מלאה"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => void openFullList("nameAr")}
                  >
                    ▼
                  </button>
                </div>
                {dropdownField === "nameAr" && hits.length > 0 ? (
                  <ul className="adm-oc-legacy-dd" role="listbox">
                    {hits.map((row, idx) => (
                      <li key={row.id}>
                        <button
                          type="button"
                          className={`adm-oc-legacy-dd-item${idx === activeHitIndex ? " is-active" : ""}`}
                          aria-selected={idx === activeHitIndex}
                          onMouseEnter={() => setActiveHitIndex(idx)}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            pickCustomer(row);
                          }}
                          onClick={() => pickCustomer(row)}
                        >
                          <span>{row.label}</span>
                          <span dir="ltr" className="adm-oc-legacy-dd-meta">
                            {customerDisplayCode(row)}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>

              {/* אנגלית */}
              <div className="adm-oc-legacy-field-wrap">
                <div className="adm-oc-legacy-label-with-action">
                  <label htmlFor={idp("c-en")}>שם באנגלית</label>
                  <button
                    type="button"
                    className="adm-oc-legacy-customer-card-btn adm-oc-legacy-customer-card-btn--inline"
                    disabled={fieldDisabled || !selectedCustomer}
                    title="פתח כרטסת לקוח"
                    aria-label="פתח כרטסת לקוח"
                    onClick={openCustomerCard}
                  >
                    <User size={16} strokeWidth={2} aria-hidden />
                  </button>
                </div>
                <div className="adm-oc-legacy-input-row">
                  <input
                    id={idp("c-en")}
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    disabled={fieldDisabled}
                    dir="ltr"
                    className="adm-oc-legacy-combo-inp"
                    placeholder="Enter English name"
                    value={nameEnStr}
                    onChange={(e) => {
                      if (selectedCustomer && e.target.value !== nameEnStr) {
                        clearSelectedCustomerFromTyping("nameEn", e.target.value);
                      } else {
                        setNameEnStr(e.target.value);
                      }
                    }}
                    onFocus={() => {
                      focusedComboRef.current = "nameEn";
                    }}
                    onBlur={blurCloseDropdown}
                    onKeyDown={(e) => handleCustomerSearchKeyDown("nameEn", e)}
                  />
                  <button
                    type="button"
                    data-oc-arrow
                    className="adm-oc-legacy-arrow"
                    disabled={fieldDisabled}
                    aria-label="רשימה מלאה"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => void openFullList("nameEn")}
                  >
                    ▼
                  </button>
                </div>
                {dropdownField === "nameEn" && hits.length > 0 ? (
                  <ul className="adm-oc-legacy-dd" role="listbox">
                    {hits.map((row, idx) => (
                      <li key={row.id}>
                        <button
                          type="button"
                          className={`adm-oc-legacy-dd-item${idx === activeHitIndex ? " is-active" : ""}`}
                          aria-selected={idx === activeHitIndex}
                          onMouseEnter={() => setActiveHitIndex(idx)}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            pickCustomer(row);
                          }}
                          onClick={() => pickCustomer(row)}
                        >
                          <span>{row.label}</span>
                          <span dir="ltr" className="adm-oc-legacy-dd-meta">
                            {customerDisplayCode(row)}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>

            </div>

            <div className="adm-oc-legacy-notes adm-oc-pro-notes-wrap">
              <label htmlFor={idp("notes")} className="adm-oc-pro-lbl">
                <FileText size={12} strokeWidth={2.2} aria-hidden /> הערות קצרות
              </label>
              <textarea
                id={idp("notes")}
                className="adm-oc-legacy-notes-ta adm-oc-pro-notes-ta"
                rows={1}
                disabled={fieldDisabled}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="הערות קצרות…"
              />
            </div>
            <div className="adm-oc-legacy-customer-mini adm-oc-intake-balance" dir="rtl">
              <span className="adm-oc-legacy-customer-mini-text">{customerMiniLine || "חוב / יתרת זכות"}</span>
              {extras ? (
                <span dir="ltr" className="adm-oc-legacy-customer-mini-bal">
                  <CustomerBalanceView
                    openDebtUsd={extras.openDebtUsd ?? 0}
                    customerCreditUsd={extras.customerCreditUsd ?? 0}
                    currency="USD"
                  />
                </span>
              ) : (
                <span className="adm-oc-intake-balance__empty">—</span>
              )}
            </div>
          </div>

              </div>
            </Card>

            <Card className="adm-oc-pay-card adm-oc-pro-card adm-oc-pro-card--payment">
              <h3 className="adm-oc-pro-card-title adm-oc-pro-card-title--payment">פרטי תשלום</h3>
              <aside className="adm-oc-legacy-side adm-oc-pro-pay" aria-label="סטטוס ותשלום">
                <div className="adm-oc-legacy-side-field">
                  <label htmlFor={idp("ord-st")}>סטטוס הזמנה</label>
                  <OrderStatusSelect
                    id={idp("ord-st")}
                    className="adm-oc-legacy-side-sel"
                    disabled={fieldDisabled}
                    value={orderStatus}
                    includeCurrentValue
                    onChange={(v) => {
                      closeCustomerDropdown();
                      setOrderStatus(v);
                    }}
                  />
                  {isDebtWithdrawalCapture ? (
                    <p className="adm-oc-debt-withdrawal-hint" role="note">
                      משיכה מחוב — הסכום יירשם כזיכוי ויקטין את חוב הלקוח (לא כחיוב).
                    </p>
                  ) : null}
                </div>
                <div className="adm-oc-legacy-side-field">
                  <label htmlFor={idp("pay-pt")}>מקום תשלום</label>
                  <IntakeLocationCombobox
                    id={idp("pay-pt")}
                    className="adm-oc-intake-combobox"
                    inputClassName="adm-oc-legacy-side-sel adm-oc-intake-combobox-input"
                    disabled={fieldDisabled}
                    value={paymentPointId}
                    label={paymentPointQuery}
                    onChange={(id, locLabel) => {
                      closeCustomerDropdown();
                      setPaymentPointId(id);
                      setPaymentPointQuery(locLabel);
                    }}
                  />
                </div>
                {!isDebtWithdrawalCapture ? (
                <div className="adm-oc-legacy-side-field">
                  <label htmlFor={idp("pay-pm")}>צורת תשלום</label>
                  <select
                    id={idp("pay-pm")}
                    className="adm-oc-legacy-side-sel"
                    disabled={fieldDisabled}
                    value={paymentMethodSelectValue}
                    onChange={(e) => handlePaymentMethodChange(e.target.value)}
                  >
                    <option value="">בחר צורת תשלום</option>
                    {capturePaymentMethodOptions.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                  {isCompositePaymentMethod(paymentMethod) && paymentBreakdown.length > 0 ? (
                    <div className="adm-oc-composite-summary">
                      <div className="adm-oc-composite-summary__head">
                        <span>{COMPOSITE_PM_LABEL}</span>
                        <span className="adm-oc-composite-summary__check" aria-hidden>
                          ✓
                        </span>
                      </div>
                      <div className="adm-oc-composite-summary__meta" dir="ltr">
                        {paymentBreakdown.length} אמצעי תשלום · {formatUsdDisplay(compositeSummaryUsd)}
                      </div>
                      <button
                        type="button"
                        className="adm-oc-pbd-edit"
                        disabled={fieldDisabled}
                        onClick={() => setBreakdownModalOpen(true)}
                      >
                        עריכת חלוקה
                      </button>
                    </div>
                  ) : null}
                  {paymentBlockError ? (
                    <div className="adm-error adm-error--compact adm-pay-err">{paymentBlockError}</div>
                  ) : null}
                </div>
                ) : null}
              </aside>
            </Card>
          </div>

          <div className="modal-summary adm-oc-pro-money adm-oc-usd-model" dir="ltr">
            <Card className="summary-success adm-oc-legacy-card adm-oc-card--usd adm-oc-pro-card adm-oc-pro-card--usd adm-oc-pro-card--order-total">
              <div className="adm-oc-card-title adm-oc-pro-card-title adm-oc-pro-card-title--usd">סכום הזמנה ($)</div>
              <div className="adm-field adm-oc-field adm-oc-legacy-fin-field">
                <label htmlFor={idp("dusd")}>סכום לפני עמלה</label>
                <MoneyInput
                  id={idp("dusd")}
                  ref={usdInputRef}
                  className="adm-oc-inp adm-oc-legacy-fin-inp"
                  disabled={fieldDisabled}
                  placeholder="120.00"
                  value={(() => {
                    const n = parseNum(dealUsdStr);
                    return Number.isFinite(n) ? n : null;
                  })()}
                  onChange={(n) => setDealUsdStr(n == null ? "" : String(n))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                    }
                  }}
                />
              </div>
              <div className="adm-oc-line adm-oc-money-line adm-oc-money-line--tier-2 adm-oc-money-line--commission">
                <span className="adm-oc-money-label commission-label">
                  עמלה
                  {commissionPct > 0 ? (
                    <span className="adm-oc-money-pct" dir="ltr">
                      {commissionPct}%
                    </span>
                  ) : null}
                </span>
                <AnimatedMoneyValue
                  className="adm-oc-money-value adm-oc-money-value--usd commission-value"
                  dir="ltr"
                  value={`$${formatMoneyAmount(commissionUsdEffective)}`}
                />
              </div>
              {moneyBreakdown ? (
                <>
                  <div className="adm-oc-line adm-oc-money-line adm-oc-money-line--tier-2 adm-oc-money-line--pretax">
                    <span className="adm-oc-money-label">סה״כ לפני מע״מ</span>
                    <AnimatedMoneyValue
                      className="adm-oc-money-value adm-oc-money-value--usd"
                      dir="ltr"
                      value={`$${formatMoneyAmount(moneyBreakdown.totalUsd)}`}
                    />
                  </div>
                  <div className="adm-oc-line adm-oc-money-line adm-oc-money-line--tier-2 adm-oc-money-line--vat">
                    <span className="adm-oc-money-label">
                      {formatVatPercentLabel()}
                    </span>
                    <AnimatedMoneyValue
                      className="adm-oc-money-value adm-oc-money-value--usd adm-oc-money-value--vat"
                      dir="ltr"
                      value={`$${formatMoneyAmount(moneyBreakdown.vatUsd)}`}
                    />
                  </div>
                  <div className="adm-oc-line adm-oc-money-line adm-oc-money-line--tier-2 adm-oc-money-line--gross">
                    <span className="adm-oc-money-label">סה״כ כולל מע״מ</span>
                    <AnimatedMoneyValue
                      className="adm-oc-money-value adm-oc-money-value--usd adm-oc-money-value--gross"
                      dir="ltr"
                      value={`$${formatMoneyAmount(moneyBreakdown.totalUsd)}`}
                    />
                  </div>
                </>
              ) : (
                <div className="adm-oc-line adm-oc-money-line adm-oc-money-line--tier-2">
                  <span className="adm-oc-money-label">סה״כ $</span>
                  <AnimatedMoneyValue
                    className="adm-oc-money-value adm-oc-money-value--usd"
                    dir="ltr"
                    value={`$${formatMoneyAmount(displayTotalUsd)}`}
                  />
                </div>
              )}
              <div className="adm-oc-line adm-oc-money-line adm-oc-money-line--tier-2">
                <span className="adm-oc-money-label">שולם $</span>
                <AnimatedMoneyValue
                  className="adm-oc-money-value adm-oc-money-value--usd"
                  dir="ltr"
                  value={`$${formatMoneyAmount(projectedPaidUsd)}`}
                />
              </div>
              <div
                className={[
                  "adm-oc-line adm-oc-line--total adm-oc-money-line adm-oc-money-line--hero",
                  projectedRemainingUsd <= 0 ? "adm-oc-money-line--balance-zero" : "adm-oc-money-line--balance-due",
                ].join(" ")}
              >
                <span className="adm-oc-money-label summary-total-label">יתרה $</span>
                <AnimatedMoneyValue
                  className={balanceAmountClass(
                    balanceToneFromOpenRemaining(projectedRemainingUsd),
                    "adm-oc-money-value adm-oc-money-value--usd summary-total-value",
                  )}
                  dir="ltr"
                  value={`$${formatMoneyAmount(projectedRemainingUsd)}`}
                />
              </div>
            </Card>

            <Card className="summary-success adm-oc-legacy-card adm-oc-card--ils adm-oc-pro-card adm-oc-pro-card--ils adm-oc-ils-converter">
              <div className="adm-oc-card-title adm-oc-pro-card-title adm-oc-pro-card-title--ils">
                המרה / תשלום בשקלים (₪)
              </div>
              <p className="adm-oc-ils-converter__hint" dir="rtl">
                פירוט ההזמנה בשקלים לפי שער הדולר הנוכחי
              </p>

              <div className="adm-oc-line adm-oc-money-line adm-oc-money-line--tier-2 adm-oc-ils-rate">
                <span className="adm-oc-money-label">שער דולר</span>
                <AnimatedMoneyValue
                  className="adm-oc-money-value adm-oc-xrate-val"
                  dir="ltr"
                  value={safeRate > 0 ? formatMoneyAmount(safeRate) : "—"}
                />
              </div>

              {moneyBreakdown ? (
                <div className="adm-oc-ils-breakdown" dir="rtl">
                  <div className="adm-oc-ils-breakdown__title">שווי ההזמנה בשקלים</div>
                  <div className="adm-oc-line adm-oc-money-line adm-oc-money-line--tier-2 adm-oc-money-line--base">
                    <span className="adm-oc-money-label">סכום לפני עמלה</span>
                    <AnimatedMoneyValue
                      className="adm-oc-money-value adm-oc-money-value--ils"
                      dir="ltr"
                      value={`₪${formatMoneyAmount(moneyBreakdown.dealIls)}`}
                    />
                  </div>
                  <div className="adm-oc-line adm-oc-money-line adm-oc-money-line--tier-2 adm-oc-money-line--commission">
                    <span className="adm-oc-money-label commission-label">
                      עמלה
                      {moneyBreakdown.commissionPct > 0 ? (
                        <span className="adm-oc-money-pct" dir="ltr">
                          {moneyBreakdown.commissionPct}%
                        </span>
                      ) : null}
                    </span>
                    <AnimatedMoneyValue
                      className="adm-oc-money-value adm-oc-money-value--ils commission-value"
                      dir="ltr"
                      value={`₪${formatMoneyAmount(moneyBreakdown.commissionIls)}`}
                    />
                  </div>
                  <div className="adm-oc-line adm-oc-money-line adm-oc-money-line--tier-2 adm-oc-money-line--pretax">
                    <span className="adm-oc-money-label">סה״כ אחרי עמלה / לפני מע״מ</span>
                    <AnimatedMoneyValue
                      className="adm-oc-money-value adm-oc-money-value--ils"
                      dir="ltr"
                      value={`₪${formatMoneyAmount(moneyBreakdown.afterCommissionIls)}`}
                    />
                  </div>
                  <div className="adm-oc-line adm-oc-money-line adm-oc-money-line--tier-2 adm-oc-money-line--vat">
                    <span className="adm-oc-money-label">{formatVatPercentLabel()}</span>
                    <AnimatedMoneyValue
                      className="adm-oc-money-value adm-oc-money-value--ils adm-oc-money-value--vat"
                      dir="ltr"
                      value={`₪${formatMoneyAmount(moneyBreakdown.vatIls)}`}
                    />
                  </div>
                  <div className="adm-oc-line adm-oc-money-line adm-oc-money-line--tier-2 adm-oc-money-line--gross">
                    <span className="adm-oc-money-label">סה״כ כולל מע״מ</span>
                    <AnimatedMoneyValue
                      className="adm-oc-money-value adm-oc-money-value--ils adm-oc-money-value--gross"
                      dir="ltr"
                      value={`₪${formatMoneyAmount(moneyBreakdown.totalWithVatIls)}`}
                    />
                  </div>
                  <div className="adm-oc-line adm-oc-money-line adm-oc-money-line--tier-2">
                    <span className="adm-oc-money-label">שולם בשקלים</span>
                    <AnimatedMoneyValue
                      className="adm-oc-money-value adm-oc-money-value--ils"
                      dir="ltr"
                      value={`₪${formatMoneyAmount(moneyBreakdown.paidIls)}`}
                    />
                  </div>
                  <div
                    className={[
                      "adm-oc-line adm-oc-money-line adm-oc-money-line--tier-2",
                      moneyBreakdown.remainingIls <= 0
                        ? "adm-oc-money-line--balance-zero"
                        : "adm-oc-money-line--balance-due",
                    ].join(" ")}
                  >
                    <span className="adm-oc-money-label">יתרה לתשלום בשקלים</span>
                    <AnimatedMoneyValue
                      className={balanceAmountClass(
                        balanceToneFromOpenRemaining(moneyBreakdown.remainingIls),
                        "adm-oc-money-value adm-oc-money-value--ils",
                      )}
                      dir="ltr"
                      value={`₪${formatMoneyAmount(moneyBreakdown.remainingIls)}`}
                    />
                  </div>
                </div>
              ) : null}
            </Card>
          </div>

        </div>
        </div>

        <div className="adm-modal-actions adm-modal-actions--capture adm-oc-legacy-actions adm-oc-pro-actions">
          <div className="adm-oc-pro-actions__primary">
            <button
              type="submit"
              className={`adm-oc-pro-save${isSaving ? " is-loading" : ""}`}
              disabled={isSaving || (isEdit ? !canEditOrders : !canCreateOrders) || formLocked || operationCompletedLocked}
              title="שמירה (Ctrl+Enter)"
            >
              <Save size={15} strokeWidth={2.2} aria-hidden />
              <span>{isSaving ? "שולח…" : isEdit ? (saveNeedsSensitiveApproval ? "שליחה לאישור" : "עדכון") : "שמור"}</span>
            </button>
            {!isEdit ? (
              <button
                type="button"
                className="adm-oc-pro-new"
                disabled={isSaving || !canCreateOrders || formLocked}
                title="שמירת ההזמנה ופתיחת קליטה חדשה (Ctrl+N)"
                onClick={requestNewCapture}
              >
                <Plus size={15} strokeWidth={2.4} aria-hidden />
                <span>חדש</span>
              </button>
            ) : null}
          </div>
          <span className="adm-oc-pro-shortcut-hint" aria-hidden>
            <kbd>Ctrl</kbd>
            <span>+</span>
            <kbd>Enter</kbd>
            <span>לשמירה מהירה</span>
          </span>
          <span className="adm-oc-pro-actions__spacer" />
          <button
            type="button"
            className="adm-btn adm-btn--ghost adm-btn--dense adm-oc-pro-cancel"
            disabled={isSaving}
            onClick={onClose}
          >
            ביטול
          </button>
        </div>

        {editRequestOpen ? (
          <div
            className="adm-oc-edit-request-backdrop"
            role="presentation"
            onClick={() => {
              if (!editRequestBusy) setEditRequestOpen(false);
            }}
          >
            <div
              className="adm-oc-edit-request-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby={idp("edit-req-title")}
              onClick={(e) => e.stopPropagation()}
              dir="rtl"
            >
              <h4 id={idp("edit-req-title")}>סיבת העדכון</h4>
              <p className="adm-oc-edit-request-modal__hint">
                חובה לציין סיבה. ההזמנה המקורית לא תשתנה עד אישור מנהל.
              </p>
              <label className="adm-field" htmlFor={idp("edit-req-reason")}>
                סיבת העדכון
                <textarea
                  id={idp("edit-req-reason")}
                  value={editRequestReason}
                  disabled={editRequestBusy}
                  onChange={(e) => setEditRequestReason(e.target.value)}
                  placeholder="לדוגמה: הלקוח ביקש שינוי מחיר · טעות בהקלדה · עדכון עמלה · עדכון כמות · עדכון מקום · תיקון נתונים"
                  required
                />
              </label>
              <div className="adm-oc-edit-request-modal-actions">
                <button
                  type="button"
                  className="adm-btn adm-btn--ghost adm-btn--dense"
                  disabled={editRequestBusy}
                  onClick={() => setEditRequestOpen(false)}
                >
                  ביטול
                </button>
                <button
                  type="button"
                  className={`adm-btn adm-btn--primary adm-btn--dense${editRequestBusy ? " loading" : ""}`}
                  disabled={editRequestBusy || editRequestReason.trim().length < 3}
                  onClick={() => {
                    if (editRequestBusy || !editOrderId) return;
                    const payload = pendingUpdatePayloadRef.current;
                    const display = pendingUpdateDisplayRef.current;
                    if (!payload) {
                      setErr("שגיאה פנימית — נסו לשמור שוב");
                      setEditRequestOpen(false);
                      return;
                    }
                    setEditRequestBusy(true);
                    setErr(null);
                    void submitOrderUpdateRequestAction(
                      payload as Parameters<typeof submitOrderUpdateRequestAction>[0],
                      editRequestReason,
                      display ?? undefined,
                    ).then((res) => {
                      setEditRequestBusy(false);
                      if (!res.ok) {
                        setErr(res.error);
                        return;
                      }
                      setEditRequestOpen(false);
                      pendingUpdatePayloadRef.current = null;
                      pendingUpdateDisplayRef.current = null;
                      setEditRequestFlash("הבקשה נשלחה לאישור מנהל");
                      onToast("הבקשה נשלחה לאישור מנהל");
                      void getOrderForWorkPanelAction(editOrderId).then((row) => {
                        if (row) setEditGate(row.editGate);
                      });
                    });
                  }}
                >
                  {editRequestBusy ? "שולח…" : "שליחה לאישור"}
                </button>
              </div>
            </div>
          </div>
        ) : null}

        <OrderPaymentBreakdownModal
          open={breakdownModalOpen}
          payableTotalUsd={roundMoney2(dealUsdTotal + commissionUsdEffective)}
          nisPerUsd={finalRate}
          availableUsd={totalUsdCalc > 0 ? totalUsdCalc : 0}
          availableIls={referenceIlsTotal > 0 ? referenceIlsTotal : 0}
          methodOptions={breakdownMethodOptions.map((o) => ({ value: o.value, label: o.label }))}
          initialLines={paymentBreakdown}
          idPrefix={windowId}
          onClose={() => {
            setBreakdownModalOpen(false);
          }}
          onConfirm={(lines) => {
            setPaymentBreakdown(lines);
            setPaymentMethod(COMPOSITE_PM);
            if (!isEdit) {
              setPaymentRows(
                lines.map((line) => ({
                  id: `pay-${newWindowId()}`,
                  paymentMethod: line.paymentMethod,
                  currency: line.currency,
                  amount: line.amount,
                })),
              );
            } else {
              setPaymentRows([]);
            }
            setBreakdownModalOpen(false);
          }}
        />

        {isEdit && editRequestFlash ? (
          <div className="adm-settings-toast adm-oc-edit-request-sent-flash" role="status">
            {editRequestFlash}
          </div>
        ) : null}
      </form>
    </div>
  );
}
