/**
 * הפרשי שער בין שער הייחוס לשער שנשמר בקליטת התשלום.
 * החישוב נגזר מהקצאות התשלום השמורות. אינו משנה חוב, זכות, עמלה או תקבול.
 *
 * הפרש שער בשקלים = סכום הדולרים ששולם בשקלים × (שער תשלום − שער ייחוס)
 */

import { paymentIntakeCaptureKey } from "@/lib/payment-intake-capture-key";
import { resolvePaymentIntakeAccountingPeriod } from "@/lib/payment-intake-accounting-period";
import { roundOrderMoney2 } from "@/lib/order-remaining-debt";
import { formatYmdJerusalem } from "@/lib/weeks/ah-week";

export const FX_DIFFERENCE_TYPE_LABEL = "הפרשי שער";
export const FX_DIFFERENCE_EPS = 0.001;
export const FX_RATE_EPS = 0.00005;
export const FX_INTAKE_ORDER_LABEL = "קליטת תשלום";

export type FxDifferenceTone = "credit" | "debt" | "balanced";

export type FxDifferenceAllocation = {
  method: string;
  currency: string;
  sourceAmount: number;
  amountUsd: number;
};

export type FxDifferenceOrderRef = {
  id: string;
  orderNumber: string | null;
  customerCode: string | null;
  usdRateUsed: number | null;
  snapshotFinalDollarRate: number | null;
  exchangeRate: number | null;
};

export type FxDifferencePaymentRow = {
  id: string;
  paymentCode: string | null;
  paymentNumber: number | null;
  customerId: string | null;
  customerCode: string | null;
  orderId: string | null;
  weekCode: string | null;
  paymentDate: Date | null;
  intakeDate: Date | null;
  createdAt: Date;
  amountUsd: number;
  amountIls: number | null;
  exchangeRate: number | null;
  snapshotBaseDollarRate: number | null;
  snapshotDollarFee: number | null;
  snapshotFinalDollarRate: number | null;
  status: string | null;
  businessType: string | null;
  methodAllocations: FxDifferenceAllocation[];
  order: FxDifferenceOrderRef | null;
};

export type FxDifferenceMovement = {
  id: string;
  customerId: string;
  customerCode: string;
  orderId: string;
  orderNumber: string;
  paymentId: string;
  paymentCode: string;
  paymentNumber: number | null;
  dateYmd: string;
  weekCode: string;
  financialWeek: string;
  orderRate: number;
  paymentRate: number;
  rateDiff: number;
  paidUsd: number;
  paidIlsUsd: number;
  differenceIls: number;
  differenceUsd: number;
};

export function roundFxMoney(n: number): number {
  return roundOrderMoney2(n);
}

export function fxDifferenceTone(amountIls: number): FxDifferenceTone {
  if (amountIls > 0.001) return "credit";
  if (amountIls < -0.001) return "debt";
  return "balanced";
}

export function fxRatesDiffer(referenceRate: number | null | undefined, paymentRate: number | null | undefined): boolean {
  const reference = Number(referenceRate);
  const payment = Number(paymentRate);
  if (!(reference > 0) || !(payment > 0)) return false;
  return Math.abs(payment - reference) > FX_RATE_EPS;
}

export function fxRateDiff(paymentRate: number, referenceRate: number): number {
  return Number((paymentRate - referenceRate).toFixed(4));
}

export function orderDollarRate(order: FxDifferenceOrderRef | null | undefined): number | null {
  if (!order) return null;
  for (const value of [order.usdRateUsed, order.snapshotFinalDollarRate, order.exchangeRate]) {
    const n = Number(value);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}

export function paymentDollarRate(
  row: Pick<FxDifferencePaymentRow, "snapshotFinalDollarRate" | "exchangeRate">,
): number | null {
  for (const value of [row.snapshotFinalDollarRate, row.exchangeRate]) {
    const n = Number(value);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}

/** שער ברירת המחדל שנשמר בעת הקליטה: בסיס + עמלה. בלי שער בסיס שמור אין המצאה. */
export function captureDefaultDollarRate(
  row: Pick<FxDifferencePaymentRow, "snapshotBaseDollarRate" | "snapshotDollarFee">,
): number | null {
  const base = Number(row.snapshotBaseDollarRate);
  if (!(base > 0)) return null;
  const fee = Number(row.snapshotDollarFee);
  const feeN = Number.isFinite(fee) ? fee : 0;
  const rate = Number((base + feeN).toFixed(4));
  return rate > 0 ? rate : null;
}

/** דולרים ששולמו בשקלים — מהקצאות ILS, לפי שער התשלום שכבר נשמר. */
export function ilsPaidUsdFromCapture(primary: FxDifferencePaymentRow, paymentRate: number): number {
  const ilsAlloc = primary.methodAllocations.filter((row) => row.currency.trim().toUpperCase() === "ILS");
  if (ilsAlloc.length > 0) {
    return roundFxMoney(ilsAlloc.reduce((sum, row) => sum + (Number(row.amountUsd) || 0), 0));
  }
  const usdAlloc = primary.methodAllocations.filter((row) => row.currency.trim().toUpperCase() === "USD");
  if (usdAlloc.length > 0) return 0;
  const ils = Number(primary.amountIls) || 0;
  if (!(ils > FX_DIFFERENCE_EPS) || !(paymentRate > 0)) return 0;
  return roundFxMoney(ils / paymentRate);
}

export function usdPaidFromCapture(primary: FxDifferencePaymentRow, captureUsd: number, ilsUsd: number): number {
  const usdAlloc = primary.methodAllocations.filter((row) => row.currency.trim().toUpperCase() === "USD");
  if (usdAlloc.length > 0) {
    return roundFxMoney(usdAlloc.reduce((sum, row) => sum + (Number(row.amountUsd) || 0), 0));
  }
  return roundFxMoney(Math.max(0, captureUsd - ilsUsd));
}

export function fxDifferenceIls(paidIlsUsd: number, paymentRate: number, orderRate: number): number {
  if (!(paidIlsUsd > FX_DIFFERENCE_EPS) || !(paymentRate > 0) || !(orderRate > 0)) return 0;
  return roundFxMoney(paidIlsUsd * (paymentRate - orderRate));
}

export function fxDifferenceUsd(differenceIls: number, paymentRate: number): number {
  if (!(paymentRate > 0) || !Number.isFinite(differenceIls)) return 0;
  return roundFxMoney(differenceIls / paymentRate);
}

export function paymentFinancialWeek(weekCode: string | null | undefined): string {
  const intake = (weekCode ?? "").trim();
  return resolvePaymentIntakeAccountingPeriod(intake)?.financialWeek ?? intake;
}

function ymd(value: Date | null | undefined): string {
  if (!value) return "";
  return formatYmdJerusalem(value);
}

function isActiveReceipt(row: FxDifferencePaymentRow): boolean {
  const status = (row.status ?? "ACTIVE").trim().toUpperCase();
  if (status === "CANCELLED") return false;
  const business = (row.businessType ?? "STANDARD").trim().toUpperCase();
  return business !== "CUSTOMER_CREDIT" && business !== "CREDIT_APPLICATION" && business !== "BALANCE_RESET";
}

function primaryOf(rows: FxDifferencePaymentRow[]): FxDifferencePaymentRow {
  return rows.find((row) => (row.paymentCode ?? "").trim()) ?? rows.find((row) => row.methodAllocations.length > 0) ?? rows[0]!;
}

function movementBase(params: {
  primary: FxDifferencePaymentRow;
  row: FxDifferencePaymentRow;
  paymentRate: number;
  referenceRate: number;
  paidUsd: number;
  paidIlsUsd: number;
  orderId: string;
  orderNumber: string;
}): FxDifferenceMovement {
  const { primary, row, paymentRate, referenceRate, paidUsd, paidIlsUsd, orderId, orderNumber } = params;
  const differenceIls = fxDifferenceIls(paidIlsUsd, paymentRate, referenceRate);
  const weekCode = (row.weekCode ?? primary.weekCode ?? "").trim();
  const customerCode =
    row.customerCode?.trim() ||
    row.order?.customerCode?.trim() ||
    primary.customerCode?.trim() ||
    "";
  return {
    id: `fx-${primary.id}-${orderId || "intake"}`,
    customerId: row.customerId ?? primary.customerId ?? "",
    customerCode,
    orderId,
    orderNumber,
    paymentId: primary.id,
    paymentCode: (primary.paymentCode ?? row.paymentCode ?? "").trim() || primary.id.slice(0, 8),
    paymentNumber: primary.paymentNumber ?? row.paymentNumber,
    dateYmd: ymd(row.paymentDate ?? row.intakeDate ?? row.createdAt ?? primary.paymentDate ?? primary.intakeDate ?? primary.createdAt),
    weekCode,
    financialWeek: paymentFinancialWeek(weekCode),
    orderRate: referenceRate,
    paymentRate,
    rateDiff: fxRateDiff(paymentRate, referenceRate),
    paidUsd: roundFxMoney(paidUsd),
    paidIlsUsd,
    differenceIls,
    differenceUsd: fxDifferenceUsd(differenceIls, paymentRate),
  };
}

/**
 * מקצה את רכיב השקלים לכל הזמנה לפי הסכום שהוקצה לה.
 * עודף או קליטה בלי הזמנה נרשמים כ"קליטת תשלום" מול שער ברירת המחדל שנשמר בקליטה.
 * תשלום בדולרים בלבד אינו יוצר הפרש כספי. אותו תשלום נספר פעם אחת.
 */
export function projectFxDifferenceMovements(rows: FxDifferencePaymentRow[]): FxDifferenceMovement[] {
  const groups = new Map<string, FxDifferencePaymentRow[]>();
  for (const row of rows) {
    if (!isActiveReceipt(row)) continue;
    const key = paymentIntakeCaptureKey(row);
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }

  const movements: FxDifferenceMovement[] = [];
  for (const group of groups.values()) {
    const ordered = [...group].sort((a, b) => {
      const dt = a.createdAt.getTime() - b.createdAt.getTime();
      return dt !== 0 ? dt : a.id.localeCompare(b.id);
    });
    const primary = primaryOf(ordered);
    const paymentRate = paymentDollarRate(primary);
    if (paymentRate == null) continue;
    const ilsUsd = ilsPaidUsdFromCapture(primary, paymentRate);
    if (!(ilsUsd > FX_DIFFERENCE_EPS)) continue;

    const orderRows = ordered.filter((row) => row.orderId && row.amountUsd > FX_DIFFERENCE_EPS && row.order);
    let ilsLeft = ilsUsd;

    for (const row of orderRows) {
      const allocated = roundFxMoney(row.amountUsd);
      const fromIls = roundFxMoney(Math.min(allocated, Math.max(0, ilsLeft)));
      ilsLeft = roundFxMoney(ilsLeft - fromIls);
      if (!(fromIls > FX_DIFFERENCE_EPS)) continue;

      const orderRate = orderDollarRate(row.order);
      if (orderRate == null) continue;
      if (!fxRatesDiffer(orderRate, paymentRate)) continue;

      movements.push(
        movementBase({
          primary,
          row,
          paymentRate,
          referenceRate: orderRate,
          paidUsd: allocated,
          paidIlsUsd: fromIls,
          orderId: row.orderId!,
          orderNumber: row.order?.orderNumber?.trim() || row.orderId!.slice(0, 8),
        }),
      );
    }

    if (ilsLeft > FX_DIFFERENCE_EPS) {
      const defaultRate = captureDefaultDollarRate(primary);
      if (defaultRate != null && fxRatesDiffer(defaultRate, paymentRate)) {
        movements.push(
          movementBase({
            primary,
            row: primary,
            paymentRate,
            referenceRate: defaultRate,
            paidUsd: ilsLeft,
            paidIlsUsd: ilsLeft,
            orderId: "",
            orderNumber: FX_INTAKE_ORDER_LABEL,
          }),
        );
      }
    }
  }

  movements.sort((a, b) => {
    const week = a.weekCode.localeCompare(b.weekCode);
    if (week !== 0) return week;
    const date = a.dateYmd.localeCompare(b.dateYmd);
    if (date !== 0) return date;
    return a.id.localeCompare(b.id);
  });
  return movements;
}

export function sumFxDifferenceIls(movements: FxDifferenceMovement[]): number {
  return roundFxMoney(movements.reduce((sum, row) => sum + row.differenceIls, 0));
}

export function fxDifferenceMovementsForWeeks(
  movements: FxDifferenceMovement[],
  weeks: string[],
): FxDifferenceMovement[] {
  const set = new Set(weeks.map((week) => week.trim()).filter(Boolean));
  return movements.filter((row) => set.has(row.weekCode));
}

export type IntakeFxPreviewOrder = {
  id: string;
  orderRate: number;
  remainingUsd: number;
};

/**
 * תצוגה חיה בקליטה: מקצה שקלים מומרים לפי שער התשלום לכל הזמנה,
 * ועודף מול שער ברירת המחדל. אותה נוסחה כמו אחרי השמירה.
 */
export function previewIntakeFxDifferenceIls(params: {
  paymentRate: number;
  usdPaid: number;
  ilsPaidUsd: number;
  defaultRate?: number;
  orders: IntakeFxPreviewOrder[];
}): number {
  const paymentRate = Number(params.paymentRate);
  if (!(paymentRate > 0)) return 0;
  let ilsLeft = roundFxMoney(Math.max(0, params.ilsPaidUsd));
  let total = 0;
  for (const order of params.orders) {
    const need = roundFxMoney(Math.max(0, order.remainingUsd));
    if (!(need > FX_DIFFERENCE_EPS)) continue;
    const fromIls = roundFxMoney(Math.min(need, Math.max(0, ilsLeft)));
    ilsLeft = roundFxMoney(ilsLeft - fromIls);
    if (!(fromIls > FX_DIFFERENCE_EPS) || !(order.orderRate > 0)) continue;
    if (!fxRatesDiffer(order.orderRate, paymentRate)) continue;
    total = roundFxMoney(total + fxDifferenceIls(fromIls, paymentRate, order.orderRate));
  }
  const defaultRate = Number(params.defaultRate);
  if (ilsLeft > FX_DIFFERENCE_EPS && defaultRate > 0 && fxRatesDiffer(defaultRate, paymentRate)) {
    total = roundFxMoney(total + fxDifferenceIls(ilsLeft, paymentRate, defaultRate));
  }
  return total;
}

export function fxDifferenceReason(row: FxDifferenceMovement): string {
  const ils = `${row.differenceIls >= 0 ? "+" : ""}${row.differenceIls.toFixed(2)} ₪`;
  return `שער ייחוס ${row.orderRate.toFixed(4)} · שער תשלום ${row.paymentRate.toFixed(4)} · שולם בשקלים $${row.paidIlsUsd.toFixed(2)} · הפרש ${ils} · שווי $${row.differenceUsd.toFixed(2)}`;
}
