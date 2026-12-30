import {
  paymentMethodBucketKey,
  PAYMENT_BUCKET_LABELS,
  type OrderBreakdownLineInput,
} from "@/lib/payment-breakdown-shared";
import { roundMoney2, type OrderBreakdownMethodRow, type PaymentIntakeOrderRow } from "@/lib/payment-intake";
import { buildAdjustedBreakdownForOrder } from "@/lib/payment-method-auto-adjustment";
import type { PaymentBalanceCurrency } from "@/lib/payment-method-captured-balances";
import type { PaymentMethodKpiKey } from "@/lib/payment-intake-customer-kpi";
import { PAYMENT_METHOD_KPI_META } from "@/lib/payment-intake-customer-kpi";
import {
  calculatePaymentIntentDeduction,
  effectivePaymentIntentVatMode,
} from "@/lib/payment-intent-vat";
import type { PaymentLineVatMode } from "@/lib/payment-updated";
import { convertDebtUsdToIlsIncludingVat, convertUsdToIlsNet } from "@/lib/usd-balance-ils-vat";
import { computePaymentOverpayment, type PaymentOverpaymentPreview } from "@/lib/payment-overpayment";
import { detectSameCurrencyOverpayment } from "@/lib/payment-intake-same-currency";
import { firstPaymentMethodCurrencyError, USD_CREDIT_OR_CHECK_ERROR } from "@/lib/payment-method-currency-rules";
import { paymentMethodRequiresIlsOnly, paymentMethodUsesCommissionCloaking } from "@/lib/payment-updated";

const EPS = 0.02;

export const PAYMENT_INTENT_ALREADY_MATCHED_ERROR =
  "אמצעי התשלום המתוכננים בהזמנות כבר תואמים לתשלום שהוזן — אין צורך בהתאמה. אפשר להמשיך לקליטת התשלום.";

export type PaymentIntentLine = {
  method: string;
  currency: PaymentBalanceCurrency;
  amountNative: number;
  vatMode?: PaymentLineVatMode | null;
};

export type CalculatedPaymentIntentLine = PaymentIntentLine & {
  vatMode: PaymentLineVatMode;
  amountUsd: number;
  /** ILS gross entered by the user; null for USD. */
  grossIls: number | null;
  /** Included 18% VAT removed from gross ILS; zero for USD. */
  vatIls: number;
  /** ILS before VAT; null for USD. */
  netIls: number | null;
};

export type PaymentIntentMove = {
  fromMethod: string;
  toMethod: string;
  fromLabel: string;
  toLabel: string;
  currency: PaymentBalanceCurrency;
  amountNative: number;
  amountUsd: number;
  exchangeRate: number | null;
};

export type PaymentIntentOrderChange = {
  orderId: string;
  orderNumber: string;
  dateYmd: string;
  fromMethod: string;
  fromLabel: string;
  toMethod: string;
  toLabel: string;
  moveUsd: number;
  availableUsd: number;
  partial: boolean;
  beforeBreakdown: OrderBreakdownLineInput[];
  afterBreakdown: OrderBreakdownLineInput[];
};

export type PaymentIntentMethodAllocation = {
  method: string;
  label: string;
  currency: PaymentBalanceCurrency;
  amountNative: number;
  amountUsd: number;
  appliedUsd: number;
  excessUsd: number;
  grossIls: number | null;
  vatIls: number;
  netIls: number | null;
};

export type PaymentIntentPlan =
  | {
      ok: true;
      intents: CalculatedPaymentIntentLine[];
      totalPayUsd: number;
      openDebtUsd: number;
      closesDebtUsd: number;
      overpaymentUsd: number;
      hasOverpayment: boolean;
      allocation: PaymentOverpaymentPreview;
      methodAllocation: PaymentIntentMethodAllocation[];
      moves: PaymentIntentMove[];
      orderChanges: PaymentIntentOrderChange[];
    }
  | { ok: false; error: string };

/** סדר הקצאת חוב/עודף — מזומן קודם, אחר כך העברה (כמו דוגמת SSOT). */
const DEBT_ALLOCATION_METHOD_ORDER = ["CASH", "BANK_TRANSFER", "CHECK", "CREDIT", "OTHER"] as const;

function methodLabel(method: string): string {
  return PAYMENT_BUCKET_LABELS[paymentMethodBucketKey(method)];
}

function afterBreakdownMethodLabel(lines: OrderBreakdownLineInput[], fallbackMethod: string): string {
  const methods = [...new Set(lines.map((line) => paymentMethodBucketKey(line.paymentMethod)))];
  if (methods.length > 1) return methods.map((method) => methodLabel(method)).join(" · ");
  return methodLabel(methods[0] ?? fallbackMethod);
}

function kpiOrderIndex(method: string): number {
  const key = paymentMethodBucketKey(method) as PaymentMethodKpiKey;
  const idx = PAYMENT_METHOD_KPI_META.findIndex((row) => row.key === key);
  return idx >= 0 ? idx : 999;
}

function compareTextAsc(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareOrderNumberAsc(a: string, b: string): number {
  const left = a || "";
  const right = b || "";
  const leftNum = Number(left.replace(/\D/g, ""));
  const rightNum = Number(right.replace(/\D/g, ""));
  if (Number.isFinite(leftNum) && Number.isFinite(rightNum) && leftNum !== rightNum) {
    return leftNum - rightNum;
  }
  return compareTextAsc(left, right);
}

function byOldestFirst(a: PaymentIntakeOrderRow, b: PaymentIntakeOrderRow): number {
  const byDate = compareTextAsc(a.dateYmd || "", b.dateYmd || "");
  if (byDate !== 0) return byDate;
  return compareOrderNumberAsc(a.orderNumber || "", b.orderNumber || "");
}

function intentToUsd(
  amountNative: number,
  currency: PaymentBalanceCurrency,
  rate: number | null,
  method?: string | null,
  vatMode?: PaymentLineVatMode | null,
):
  | {
      ok: true;
      amountUsd: number;
      grossIls: number | null;
      vatIls: number;
      netIls: number | null;
    }
  | { ok: false; error: string } {
  if (!(amountNative > EPS)) {
    return { ok: true, amountUsd: 0, grossIls: null, vatIls: 0, netIls: null };
  }
  const deduction = calculatePaymentIntentDeduction({
    amountNative,
    currency,
    exchangeRate: rate,
    method,
    vatMode: effectivePaymentIntentVatMode(method, vatMode),
  });
  if (deduction.amountUsd == null) {
    return { ok: false, error: "נדרש שער דולר להזנת סכום בשקלים" };
  }
  return {
    ok: true,
    amountUsd: deduction.amountUsd,
    grossIls: currency === "ILS" ? deduction.grossNative : null,
    vatIls: deduction.vatIls,
    netIls: currency === "ILS" ? deduction.netNative : null,
  };
}

function toEditableBreakdownLines(rows: OrderBreakdownMethodRow[]): OrderBreakdownLineInput[] {
  return rows.map((row) => ({
    paymentMethod: row.method,
    amount: (typeof row.planned === "number" ? row.planned : row.plannedUsd).toFixed(2),
    currency: row.currency === "ILS" ? "ILS" : "USD",
  }));
}

function breakdownLineUsdAmount(amount: number, currency: PaymentBalanceCurrency, rate: number | null): number {
  if (currency === "ILS") {
    if (!(rate && rate > 0)) return amount;
    return roundMoney2(amount / rate);
  }
  return amount;
}

function breakdownLinesToOrderRows(
  lines: OrderBreakdownLineInput[],
  rate: number | null = null,
  previous: OrderBreakdownMethodRow[] = [],
): OrderBreakdownMethodRow[] {
  const paidByKey = new Map<string, { paid: number; paidUsd: number }>();
  for (const row of previous) {
    const key = `${paymentMethodBucketKey(row.method)}:${row.currency ?? "USD"}`;
    const current = paidByKey.get(key) ?? { paid: 0, paidUsd: 0 };
    paidByKey.set(key, {
      paid: roundMoney2(current.paid + Math.max(0, row.paid ?? row.paidUsd)),
      paidUsd: roundMoney2(current.paidUsd + Math.max(0, row.paidUsd)),
    });
  }
  return lines.map((line) => {
    const amount = roundMoney2(Number(line.amount) || 0);
    const currency: PaymentBalanceCurrency = line.currency === "ILS" ? "ILS" : "USD";
    const amountUsd = breakdownLineUsdAmount(amount, currency, rate);
    const previousPaid = paidByKey.get(`${paymentMethodBucketKey(line.paymentMethod)}:${currency}`) ?? {
      paid: 0,
      paidUsd: 0,
    };
    const paidUsd = roundMoney2(Math.min(amountUsd, previousPaid.paidUsd));
    const paid = roundMoney2(Math.min(amount, previousPaid.paid));
    return {
      method: line.paymentMethod,
      label: methodLabel(line.paymentMethod),
      currency,
      planned: amount,
      plannedUsd: amountUsd,
      paid,
      paidUsd,
      remaining: roundMoney2(Math.max(0, amount - paid)),
      remainingUsd: roundMoney2(Math.max(0, amountUsd - paidUsd)),
    };
  });
}

function orderRemainingUsd(order: PaymentIntakeOrderRow): number {
  return roundMoney2(order.breakdown.reduce((sum, row) => sum + Math.max(0, row.remainingUsd), 0));
}

/**
 * מחלק כל אמצעי תשלום ל־Applied (סגירת חוב) מול Excess.
 * לא מקטינים את התשלום — העודף נשמר עם provenance של האמצעי.
 */
export function allocatePaymentIntentsAgainstDebt(
  intents: CalculatedPaymentIntentLine[],
  openDebtUsd: number,
): PaymentIntentMethodAllocation[] {
  let left = roundMoney2(Math.max(0, openDebtUsd));
  const sorted = [...intents].sort((a, b) => {
    const ia = DEBT_ALLOCATION_METHOD_ORDER.indexOf(
      paymentMethodBucketKey(a.method) as (typeof DEBT_ALLOCATION_METHOD_ORDER)[number],
    );
    const ib = DEBT_ALLOCATION_METHOD_ORDER.indexOf(
      paymentMethodBucketKey(b.method) as (typeof DEBT_ALLOCATION_METHOD_ORDER)[number],
    );
    const oa = ia >= 0 ? ia : 99;
    const ob = ib >= 0 ? ib : 99;
    if (oa !== ob) return oa - ob;
    return a.currency.localeCompare(b.currency);
  });
  return sorted.map((intent) => {
    const appliedUsd = roundMoney2(Math.min(left, Math.max(0, intent.amountUsd)));
    const excessUsd = roundMoney2(Math.max(0, intent.amountUsd - appliedUsd));
    left = roundMoney2(Math.max(0, left - appliedUsd));
    return {
      method: paymentMethodBucketKey(intent.method),
      label: methodLabel(intent.method),
      currency: intent.currency,
      amountNative: intent.amountNative,
      amountUsd: intent.amountUsd,
      appliedUsd,
      excessUsd,
      grossIls: intent.grossIls,
      vatIls: intent.vatIls,
      netIls: intent.netIls,
    };
  });
}

/** סכום מקור שסוגר חוב — העודף לא נכנס להתאמת אמצעים. */
export function appliedNativeFromAllocation(
  row: PaymentIntentMethodAllocation,
  exchangeRate?: number | null,
): number {
  if (!(row.amountUsd > EPS) || !(row.appliedUsd > EPS)) return 0;
  if (row.appliedUsd + EPS >= row.amountUsd) return roundMoney2(row.amountNative);
  if (row.currency !== "ILS") return roundMoney2(row.appliedUsd);
  const rate = exchangeRate && exchangeRate > 0 ? exchangeRate : null;
  if (!rate) return roundMoney2(row.amountNative * (row.appliedUsd / row.amountUsd));
  return row.vatIls > EPS
    ? convertDebtUsdToIlsIncludingVat(row.appliedUsd, rate)
    : convertUsdToIlsNet(row.appliedUsd, rate);
}

export function applyIntentOrderChangesToIntakeOrders<
  T extends { id: string; breakdown: PaymentIntakeOrderRow["breakdown"]; rate?: string | null },
>(orders: T[], changes: PaymentIntentOrderChange[], exchangeRate?: number | null): T[] {
  if (changes.length === 0) return orders;
  const byId = new Map(changes.map((change) => [change.orderId, change]));
  return orders.map((order) => {
    const change = byId.get(order.id);
    if (!change) return order;
    const orderRate = Number(String(order.rate ?? "").replace(",", "."));
    const rate =
      exchangeRate && exchangeRate > 0 ? exchangeRate : Number.isFinite(orderRate) && orderRate > 0 ? orderRate : null;
    return { ...order, breakdown: breakdownLinesToOrderRows(change.afterBreakdown, rate, order.breakdown) };
  });
}

/**
 * מתשלום שהלקוח רוצה לבצע עכשיו → העברות אמצעי מתוכנן בהזמנות (FIFO).
 * אמצעי התשלום שנקלטו נשמרים במלואם. תשלום מעל החוב אינו נחסם:
 * החוב נסגר עד $0 והעודף נשמר בנפרד (זכות או עמלות) לפי בחירת המשתמש.
 */
export function planPaymentIntentAdjustments(params: {
  orders: PaymentIntakeOrderRow[];
  intents: PaymentIntentLine[];
  exchangeRate?: number | null;
  /** חוב פתוח מ-getCustomerAccountBalances / getCustomerOpenDebt — לא Σ remaining */
  customerOpenDebtUsd: number;
}): PaymentIntentPlan {
  const rate = params.exchangeRate && params.exchangeRate > 0 ? params.exchangeRate : null;
  const sortedOrders = [...params.orders]
    .map((order) => ({
      ...order,
      breakdown: order.breakdown.map((row) => ({ ...row })),
    }))
    .sort(byOldestFirst);

  const openDebtUsd = roundMoney2(Math.max(0, Number(params.customerOpenDebtUsd) || 0));

  const normalized: CalculatedPaymentIntentLine[] = [];
  for (const intent of params.intents) {
    const amountNative = roundMoney2(Math.max(0, Number(intent.amountNative) || 0));
    if (!(amountNative > EPS)) continue;
    const method = intent.method.trim();
    if (!method) return { ok: false, error: "יש לבחור אמצעי תשלום לכל סכום" };
    if (paymentMethodRequiresIlsOnly(method) && intent.currency !== "ILS") {
      return { ok: false, error: USD_CREDIT_OR_CHECK_ERROR };
    }
    const usd = intentToUsd(amountNative, intent.currency, rate, method, intent.vatMode);
    if (!usd.ok) return usd;
    if (!(usd.amountUsd > EPS)) continue;
    normalized.push({
      method,
      currency: intent.currency,
      amountNative,
      vatMode: effectivePaymentIntentVatMode(method, intent.vatMode),
      amountUsd: usd.amountUsd,
      grossIls: usd.grossIls,
      vatIls: usd.vatIls,
      netIls: usd.netIls,
    });
  }

  if (normalized.length === 0) {
    return { ok: false, error: "יש להזין לפחות סכום תשלום אחד שהלקוח רוצה לשלם עכשיו" };
  }

  const totalPayUsd = roundMoney2(normalized.reduce((sum, row) => sum + row.amountUsd, 0));
  const sameCurrency = detectSameCurrencyOverpayment({
    openDebtUsd,
    intents: normalized,
    exchangeRate: rate,
  });
  const allocation = computePaymentOverpayment(
    openDebtUsd,
    sameCurrency.hasOverpayment
      ? roundMoney2(openDebtUsd + sameCurrency.overpaymentUsd)
      : totalPayUsd,
    EPS,
  );
  const closesDebtUsd = sameCurrency.hasOverpayment ? openDebtUsd : allocation.closesDebtUsd;
  const overpaymentUsd = sameCurrency.hasOverpayment
    ? sameCurrency.overpaymentUsd
    : allocation.overpaymentUsd;
  const hasOverpayment = sameCurrency.hasOverpayment || allocation.hasOverpayment;
  const methodAllocation = allocatePaymentIntentsAgainstDebt(normalized, openDebtUsd);

  // התאמה אוטומטית רק לסכום שסוגר חוב. העודף נשאר מחוץ לחלוקת ההזמנות.
  const needByTo = new Map<string, number>();
  for (const row of methodAllocation) {
    if (!(row.appliedUsd > EPS)) continue;
    needByTo.set(row.method, roundMoney2((needByTo.get(row.method) ?? 0) + row.appliedUsd));
  }

  const plannedByMethod = new Map<string, number>();
  const plannedNativeIlsByMethod = new Map<string, number>();
  for (const order of sortedOrders) {
    for (const row of order.breakdown) {
      const remUsd = roundMoney2(Math.max(0, row.remainingUsd));
      if (!(remUsd > EPS)) continue;
      const key = paymentMethodBucketKey(row.method);
      plannedByMethod.set(key, roundMoney2((plannedByMethod.get(key) ?? 0) + remUsd));
      if (!paymentMethodRequiresIlsOnly(key)) continue;
      const remNative = roundMoney2(Math.max(0, typeof row.remaining === "number" ? row.remaining : remUsd));
      const nativeIls =
        row.currency === "ILS" ? remNative : rate && rate > 0 ? roundMoney2(remUsd * rate) : remNative;
      plannedNativeIlsByMethod.set(key, roundMoney2((plannedNativeIlsByMethod.get(key) ?? 0) + nativeIls));
    }
  }

  const nativeNeedByTo = new Map<string, number>();
  for (const row of methodAllocation) {
    if (!paymentMethodRequiresIlsOnly(row.method) || row.currency !== "ILS") continue;
    const appliedNative = appliedNativeFromAllocation(row, rate);
    if (!(appliedNative > EPS)) continue;
    nativeNeedByTo.set(row.method, roundMoney2((nativeNeedByTo.get(row.method) ?? 0) + appliedNative));
  }

  const convertNeedByTo = new Map<string, number>();
  for (const [toKey, need] of needByTo) {
    const already = plannedByMethod.get(toKey) ?? 0;
    const convert = roundMoney2(Math.max(0, need - already));
    if (convert > EPS) convertNeedByTo.set(toKey, convert);
  }

  if (convertNeedByTo.size === 0) {
    if (hasOverpayment) {
      return {
        ok: true,
        intents: normalized,
        totalPayUsd,
        openDebtUsd,
        closesDebtUsd,
        overpaymentUsd,
        hasOverpayment,
        allocation,
        methodAllocation,
        moves: [],
        orderChanges: [],
      };
    }
    return {
      ok: false,
      error: PAYMENT_INTENT_ALREADY_MATCHED_ERROR,
    };
  }

  const moveAgg = new Map<string, PaymentIntentMove>();
  const orderChangeMap = new Map<string, PaymentIntentOrderChange>();

  const toKeys = [...convertNeedByTo.keys()].sort((a, b) => kpiOrderIndex(a) - kpiOrderIndex(b));

  for (const toKey of toKeys) {
    let left = convertNeedByTo.get(toKey) ?? 0;
    let leftNativeTarget = paymentMethodRequiresIlsOnly(toKey)
      ? roundMoney2(Math.max(0, (nativeNeedByTo.get(toKey) ?? 0) - (plannedNativeIlsByMethod.get(toKey) ?? 0)))
      : 0;

    for (const order of sortedOrders) {
      if (left <= EPS) break;
      const beforeBreakdown = toEditableBreakdownLines(order.breakdown);
      const availableBefore = orderRemainingUsd(order);

      // כמה אפשר לקחת מהזמנה זו מאמצעים שאינם היעד
      let orderTake = 0;
      let primaryFrom: string | null = null;

      for (const row of order.breakdown) {
        if (left <= EPS) break;
        const fromKey = paymentMethodBucketKey(row.method);
        if (fromKey === toKey) continue;
        const rem = roundMoney2(Math.max(0, row.remainingUsd));
        if (!(rem > EPS)) continue;

        // אל תיקח מיתרה שצריכה להישאר עבור תשלום לאותו אמצעי מקור
        const reservedForFrom = needByTo.get(fromKey) ?? 0;
        const plannedFrom = plannedByMethod.get(fromKey) ?? 0;
        const alreadyTakenFrom = [...moveAgg.values()]
          .filter((m) => paymentMethodBucketKey(m.fromMethod) === fromKey)
          .reduce((s, m) => s + m.amountUsd, 0);
        const surplusLeft = roundMoney2(plannedFrom - reservedForFrom - alreadyTakenFrom);
        if (!(surplusLeft > EPS)) continue;

        const take = roundMoney2(Math.min(left, rem, surplusLeft));
        if (!(take > EPS)) continue;

        primaryFrom = primaryFrom ?? fromKey;
        try {
          const sourceCurrency = row.currency === "ILS" ? "ILS" : "USD";
          const remNative =
            typeof row.remaining === "number" && Number.isFinite(row.remaining)
              ? roundMoney2(Math.max(0, row.remaining))
              : rem;
          const lastTakeFromRow = rem - take <= EPS;
          const moveNative =
            sourceCurrency === "ILS"
              ? lastTakeFromRow
                ? remNative
                : rate && rate > 0
                  ? roundMoney2(take * rate)
                  : remNative
              : take;
          const lastTakeForTarget = left - take <= EPS;
          const targetNative = paymentMethodRequiresIlsOnly(toKey)
            ? lastTakeForTarget
              ? leftNativeTarget
              : rate && rate > 0
                ? roundMoney2(take * rate)
                : null
            : null;
          const after = buildAdjustedBreakdownForOrder({
            order,
            fromMethod: fromKey,
            toMethod: toKey,
            moveUsd: take,
            sourceCurrency,
            moveNative,
            exchangeRate: rate,
            targetNative,
          });
          if (paymentMethodRequiresIlsOnly(toKey) && targetNative != null) {
            leftNativeTarget = roundMoney2(Math.max(0, leftNativeTarget - targetNative));
          }
          order.breakdown = breakdownLinesToOrderRows(after, rate, order.breakdown);
        } catch (e) {
          return { ok: false, error: e instanceof Error ? e.message : "חישוב התאמה נכשל" };
        }

        const aggKey = `${fromKey}=>${toKey}::USD`;
        const prev = moveAgg.get(aggKey);
        if (prev) {
          prev.amountUsd = roundMoney2(prev.amountUsd + take);
          prev.amountNative = prev.amountUsd;
        } else {
          moveAgg.set(aggKey, {
            fromMethod: fromKey,
            toMethod: toKey,
            fromLabel: methodLabel(fromKey),
            toLabel: methodLabel(toKey),
            currency: "USD",
            amountNative: take,
            amountUsd: take,
            exchangeRate: null,
          });
        }

        orderTake = roundMoney2(orderTake + take);
        left = roundMoney2(left - take);
      }

      if (orderTake > EPS && primaryFrom) {
        const existing = orderChangeMap.get(order.id);
        const afterBreakdown = toEditableBreakdownLines(order.breakdown);
        if (existing) {
          existing.moveUsd = roundMoney2(existing.moveUsd + orderTake);
          existing.afterBreakdown = afterBreakdown;
          existing.partial = availableBefore - existing.moveUsd > EPS;
          existing.toMethod = toKey;
          existing.toLabel = afterBreakdownMethodLabel(afterBreakdown, toKey);
        } else {
          orderChangeMap.set(order.id, {
            orderId: order.id,
            orderNumber: order.orderNumber?.trim() || "—",
            dateYmd: order.dateYmd,
            fromMethod: primaryFrom,
            fromLabel: methodLabel(primaryFrom),
            toMethod: toKey,
            toLabel: afterBreakdownMethodLabel(afterBreakdown, toKey),
            moveUsd: orderTake,
            availableUsd: availableBefore,
            partial: availableBefore - orderTake > EPS,
            beforeBreakdown,
            afterBreakdown,
          });
        }
      }
    }

    if (left > EPS) {
      // עודף מעל החוב אינו דורש יתרה מתוכננת בהזמנות — הוא יתרת זכות.
      if (left > overpaymentUsd + EPS) {
        return {
          ok: false,
          error: `אין מספיק יתרה מתוכננת באמצעים אחרים כדי להתאים ${methodLabel(toKey)} בסכום $${left.toFixed(2)}`,
        };
      }
    }
  }

  const moves = [...moveAgg.values()];
  if (moves.length === 0 && !hasOverpayment) {
    return { ok: false, error: "לא זוהתה התאמה נדרשת" };
  }

  const orderChanges = [...orderChangeMap.values()].sort(
    (a, b) => a.dateYmd.localeCompare(b.dateYmd) || a.orderNumber.localeCompare(b.orderNumber),
  );

  for (const change of orderChanges) {
    const currencyError = firstPaymentMethodCurrencyError(change.afterBreakdown);
    if (currencyError) return { ok: false, error: currencyError };
  }

  return {
    ok: true,
    intents: normalized,
    totalPayUsd,
    openDebtUsd,
    closesDebtUsd,
    overpaymentUsd,
    hasOverpayment,
    allocation,
    methodAllocation,
    moves,
    orderChanges,
  };
}

/** יתרת זכות אחרי תשלום יתר — מוסיפה לעודף החדש, לא דורסת זכות קיימת. */
export function resultingCustomerCreditUsd(
  existingCreditUsd: number,
  newSurplusUsd: number,
): number {
  return roundMoney2(Math.max(0, existingCreditUsd) + Math.max(0, newSurplusUsd));
}

/** יתרת עמלות אחרי תשלום יתר — מוסיפה לעודף החדש, לא דורסת עמלות קיימות. */
export function resultingCustomerFeeUsd(
  existingFeeUsd: number,
  newSurplusUsd: number,
): number {
  return resultingCustomerCreditUsd(existingFeeUsd, newSurplusUsd);
}

/** מאגד שורות טיוטת תשלום מטופס הקליטה ל-intents */
export function intentsFromDraftPaymentLines(
  lines: Array<{
    usdAmount?: number | "" | null;
    ilsAmount?: number | "" | null;
    usdPaymentMethod?: string | null;
    ilsPaymentMethod?: string | null;
    paymentMethod?: string | null;
    vatMode?: PaymentLineVatMode | null;
  }>,
): PaymentIntentLine[] {
  const map = new Map<string, PaymentIntentLine>();
  const add = (
    method: string | null | undefined,
    currency: PaymentBalanceCurrency,
    amount: number,
    vatMode?: PaymentLineVatMode | null,
  ) => {
    const m = (method ?? "").trim();
    if (!m || !(amount > EPS)) return;
    const bucket = paymentMethodBucketKey(m);
    const effectiveVat = effectivePaymentIntentVatMode(bucket, vatMode);
    const key = `${bucket}::${currency}::${effectiveVat}`;
    const prev = map.get(key);
    if (prev) {
      prev.amountNative = roundMoney2(prev.amountNative + amount);
      return;
    }
    map.set(key, {
      method: bucket,
      currency,
      amountNative: roundMoney2(amount),
      vatMode: effectiveVat,
    });
  };

  for (const line of lines) {
    const usd = typeof line.usdAmount === "number" ? line.usdAmount : Number(line.usdAmount);
    const ils = typeof line.ilsAmount === "number" ? line.ilsAmount : Number(line.ilsAmount);
    add(line.usdPaymentMethod ?? line.paymentMethod, "USD", Number.isFinite(usd) ? usd : 0, line.vatMode);
    add(line.ilsPaymentMethod ?? line.paymentMethod, "ILS", Number.isFinite(ils) ? ils : 0, line.vatMode);
  }
  return [...map.values()];
}
