/**
 * הפרשי שער ממומשים: שער קליטת התשלום מול שער רכישת המט״ח בפועל.
 * החישוב חל רק על שקלים ששויכו לרכישה. אינו משנה חוב, זכות, עמלה, תקבול או קופה.
 *
 * ReferenceUsd = AllocatedIls / PaymentExchangeRate
 * PurchasedUsd = AllocatedIls / PurchaseExchangeRate
 * ExchangeProfitUsd = PurchasedUsd - ReferenceUsd
 * ExchangeProfitIls = ExchangeProfitUsd * PurchaseExchangeRate
 *
 * שיוך: אם לרכישה יש intakeAllocations שמורים — משתמשים בהם.
 * אחרת FIFO לפי מדינה וקופה (PS מזומן / IL בנק), לפי סדר קליטה ואז סדר רכישה.
 * אין שימוש בשער הדולר הכללי הנוכחי, ואין המצאת שער חסר.
 */

import { paymentIntakeCaptureKey, captureKeysWithMethodAllocations, shouldContributePaymentToFlowIntake } from "@/lib/payment-intake-capture-key";
import { getDailyPaymentContributions, paymentDayKeyJerusalem } from "@/lib/cash-control-daily";
import { roundFxMoney } from "@/lib/payment-fx-difference";
import { formatYmdJerusalem } from "@/lib/weeks/ah-week";
import type { FxPurchaseIntakeAllocation, FxPurchaseRecord, FxPurchaseTrack } from "@/app/admin/cash-flow/flow-types";

export const REALIZED_FX_EPS = 0.001;
export const REALIZED_FX_FIFO_NOTE =
  "שיוך FIFO לפי מדינה וקופה: תשלומי שקלים לפי תאריך קליטה, רכישות לפי מועד השמירה. כל שקל משויך פעם אחת.";

export type RealizedFxTrack = FxPurchaseTrack;

export type RealizedFxPayment = {
  id: string;
  paymentCode: string | null;
  paymentNumber: number | null;
  customerId: string | null;
  customerCode: string | null;
  customerName: string | null;
  orderId: string | null;
  orderNumber: string | null;
  weekCode: string | null;
  paymentDate: Date | null;
  intakeDate: Date | null;
  createdAt: Date;
  amountIls: number | null;
  amountUsd: number | null;
  exchangeRate: number | null;
  snapshotFinalDollarRate: number | null;
  paymentMethod: string | null;
  usdPaymentMethod: string | null;
  ilsPaymentMethod: string | null;
  status: string | null;
  businessType: string | null;
  countryCode: string | null;
  methodAllocations: Array<{ method: string; currency: string; sourceAmount: number; amountUsd?: number }>;
  orderRate: number | null;
};

export type RealizedFxPurchase = {
  id: string;
  weekCode: string;
  countryCode: string;
  track: RealizedFxTrack;
  ilsAmount: number;
  usdReceived: number;
  rate: number;
  createdAt: string;
  intakeAllocations?: FxPurchaseIntakeAllocation[];
};

export type RealizedFxMissing = {
  purchaseId: string;
  weekCode: string;
  track: RealizedFxTrack;
  allocatedIls: number;
  reason: string;
};

export type RealizedFxDifferenceRow = {
  id: string;
  purchaseDateYmd: string;
  weekCode: string;
  countryCode: string;
  track: RealizedFxTrack;
  customerId: string;
  customerCode: string;
  customerName: string;
  orderId: string;
  orderNumber: string;
  paymentId: string;
  paymentCode: string;
  paymentNumber: number | null;
  purchaseId: string;
  allocatedIls: number;
  paymentRate: number;
  orderRate: number | null;
  purchaseRate: number;
  referenceUsd: number;
  purchasedUsd: number;
  rateDiff: number;
  differenceUsd: number;
  differenceIls: number;
  missingReason: string;
};

const PS_COLUMNS = ["CASH_ILS"] as const;
const IL_COLUMNS = ["BANK_TRANSFER_ILS", "CREDIT_CARD_ILS", "CHECK_ILS", "OTHER_ILS"] as const;

export function realizedFxRateDiff(paymentRate: number, purchaseRate: number): number {
  return Number((paymentRate - purchaseRate).toFixed(4));
}

export function realizedFxFromAllocatedIls(
  allocatedIls: number,
  paymentRate: number,
  purchaseRate: number,
): { referenceUsd: number; purchasedUsd: number; differenceUsd: number; differenceIls: number; rateDiff: number } {
  if (!(allocatedIls > REALIZED_FX_EPS) || !(paymentRate > 0) || !(purchaseRate > 0)) {
    return { referenceUsd: 0, purchasedUsd: 0, differenceUsd: 0, differenceIls: 0, rateDiff: 0 };
  }
  const referenceUsd = roundFxMoney(allocatedIls / paymentRate);
  const purchasedUsd = roundFxMoney(allocatedIls / purchaseRate);
  const differenceUsd = roundFxMoney(purchasedUsd - referenceUsd);
  const differenceIls = roundFxMoney(differenceUsd * purchaseRate);
  return {
    referenceUsd,
    purchasedUsd,
    differenceUsd,
    differenceIls,
    rateDiff: realizedFxRateDiff(paymentRate, purchaseRate),
  };
}

export function paymentIntakeRate(row: Pick<RealizedFxPayment, "snapshotFinalDollarRate" | "exchangeRate">): number | null {
  for (const value of [row.snapshotFinalDollarRate, row.exchangeRate]) {
    const n = Number(value);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}

function ymd(row: Pick<RealizedFxPayment, "intakeDate" | "paymentDate" | "createdAt">): string {
  return paymentDayKeyJerusalem(row);
}

function purchaseDateYmd(createdAt: string): string {
  const dt = new Date(createdAt);
  if (Number.isNaN(dt.getTime())) return createdAt.slice(0, 10);
  return formatYmdJerusalem(dt);
}

function isActiveReceipt(row: RealizedFxPayment): boolean {
  const status = (row.status ?? "ACTIVE").trim().toUpperCase();
  if (status === "CANCELLED") return false;
  const business = (row.businessType ?? "STANDARD").trim().toUpperCase();
  return business !== "CUSTOMER_CREDIT" && business !== "CREDIT_APPLICATION" && business !== "BALANCE_RESET";
}

function columnsForTrack(track: RealizedFxTrack) {
  return track === "IL" ? IL_COLUMNS : PS_COLUMNS;
}

export function paymentIlsForTrack(row: RealizedFxPayment, track: RealizedFxTrack): number {
  const columns = new Set<string>(columnsForTrack(track));
  const fromColumns = getDailyPaymentContributions({
    amountIls: row.amountIls,
    amountUsd: row.amountUsd,
    paymentMethod: row.paymentMethod,
    usdPaymentMethod: row.usdPaymentMethod,
    ilsPaymentMethod: row.ilsPaymentMethod,
    exchangeRate: row.exchangeRate,
    methodAllocations: row.methodAllocations,
  })
    .filter((part) => columns.has(part.column))
    .reduce((sum, part) => sum + part.amount, 0);
  if (fromColumns > REALIZED_FX_EPS) return roundFxMoney(fromColumns);
  return 0;
}

type ReceiptLot = {
  payment: RealizedFxPayment;
  remainingIls: number;
  paymentRate: number | null;
  dateYmd: string;
};

function sortPayments(a: RealizedFxPayment, b: RealizedFxPayment): number {
  const da = ymd(a);
  const db = ymd(b);
  if (da !== db) return da.localeCompare(db);
  const ta = a.createdAt.getTime() - b.createdAt.getTime();
  if (ta !== 0) return ta;
  return a.id.localeCompare(b.id);
}

function sortPurchases(a: RealizedFxPurchase, b: RealizedFxPurchase): number {
  const ta = a.createdAt.localeCompare(b.createdAt);
  if (ta !== 0) return ta;
  return a.id.localeCompare(b.id);
}

export function buildTrackReceiptLots(payments: RealizedFxPayment[], track: RealizedFxTrack): ReceiptLot[] {
  const active = payments.filter(isActiveReceipt);
  const withAlloc = captureKeysWithMethodAllocations(active);
  const lots: ReceiptLot[] = [];
  for (const payment of [...active].sort(sortPayments)) {
    if (!shouldContributePaymentToFlowIntake(payment, withAlloc)) continue;
    const ils = paymentIlsForTrack(payment, track);
    if (!(ils > REALIZED_FX_EPS)) continue;
    lots.push({
      payment,
      remainingIls: ils,
      paymentRate: paymentIntakeRate(payment),
      dateYmd: ymd(payment),
    });
  }
  return lots;
}

function consumeLot(lots: ReceiptLot[], paymentId: string, ilsAmount: number): void {
  const lot = lots.find((row) => row.payment.id === paymentId);
  if (!lot) return;
  lot.remainingIls = roundFxMoney(Math.max(0, lot.remainingIls - ilsAmount));
}

function rowFromMatch(params: {
  purchase: RealizedFxPurchase;
  payment: RealizedFxPayment | null;
  allocatedIls: number;
  paymentRate: number | null;
  purchaseRate: number;
  missingReason: string;
}): RealizedFxDifferenceRow {
  const { purchase, payment, allocatedIls, paymentRate, purchaseRate, missingReason } = params;
  const calc =
    !missingReason && paymentRate != null
      ? realizedFxFromAllocatedIls(allocatedIls, paymentRate, purchaseRate)
      : { referenceUsd: 0, purchasedUsd: 0, differenceUsd: 0, differenceIls: 0, rateDiff: 0 };
  return {
    id: `rfx-${purchase.id}-${payment?.id ?? "missing"}-${allocatedIls}`,
    purchaseDateYmd: purchaseDateYmd(purchase.createdAt),
    weekCode: purchase.weekCode,
    countryCode: purchase.countryCode,
    track: purchase.track,
    customerId: payment?.customerId ?? "",
    customerCode: payment?.customerCode ?? "",
    customerName: payment?.customerName ?? "",
    orderId: payment?.orderId ?? "",
    orderNumber: payment?.orderNumber ?? "",
    paymentId: payment?.id ?? "",
    paymentCode: (payment?.paymentCode ?? "").trim() || (payment?.id ? payment.id.slice(0, 8) : ""),
    paymentNumber: payment?.paymentNumber ?? null,
    purchaseId: purchase.id,
    allocatedIls: roundFxMoney(allocatedIls),
    paymentRate: paymentRate ?? 0,
    orderRate: payment?.orderRate ?? null,
    purchaseRate,
    referenceUsd: calc.referenceUsd,
    purchasedUsd: calc.purchasedUsd,
    rateDiff: calc.rateDiff,
    differenceUsd: calc.differenceUsd,
    differenceIls: calc.differenceIls,
    missingReason,
  };
}

function savedAllocationsUsable(purchase: RealizedFxPurchase): FxPurchaseIntakeAllocation[] {
  return (purchase.intakeAllocations ?? []).filter((line) => line.ilsAmount > REALIZED_FX_EPS);
}

/**
 * בונה שורות דוח מרכישות ותשלומים של מדינה אחת.
 * רכישות וקופות IL/PS נשארות נפרדות. תשלום דולרי אינו נכנס לחישוב.
 */
export function projectRealizedFxDifferences(input: {
  countryCode: string;
  payments: RealizedFxPayment[];
  purchases: RealizedFxPurchase[];
}): { rows: RealizedFxDifferenceRow[]; missing: RealizedFxMissing[] } {
  const country = input.countryCode.trim();
  const payments = input.payments.filter((row) => !row.countryCode || row.countryCode === country);
  const purchases = input.purchases
    .filter((row) => row.countryCode === country)
    .slice()
    .sort(sortPurchases);

  const lotsByTrack: Record<RealizedFxTrack, ReceiptLot[]> = {
    PS: buildTrackReceiptLots(payments, "PS"),
    IL: buildTrackReceiptLots(payments, "IL"),
  };
  const paymentById = new Map(payments.map((row) => [row.id, row]));
  const rows: RealizedFxDifferenceRow[] = [];
  const missing: RealizedFxMissing[] = [];

  for (const purchase of purchases) {
    const purchaseRate = Number(purchase.rate);
    const purchaseIls = roundFxMoney(Number(purchase.ilsAmount) || 0);
    if (!(purchaseIls > REALIZED_FX_EPS) || !(purchaseRate > 0)) {
      missing.push({
        purchaseId: purchase.id,
        weekCode: purchase.weekCode,
        track: purchase.track,
        allocatedIls: purchaseIls,
        reason: "חסר שער רכישה או סכום שקלים שמור",
      });
      continue;
    }

    const lots = lotsByTrack[purchase.track];
    const saved = savedAllocationsUsable(purchase);
    let allocated = 0;

    if (saved.length > 0) {
      for (const line of saved) {
        const take = roundFxMoney(line.ilsAmount);
        allocated = roundFxMoney(allocated + take);
        consumeLot(lots, line.paymentId, take);
        const payment = paymentById.get(line.paymentId) ?? null;
        const savedRate = Number(line.intakeRate);
        const paymentRate = savedRate > 0 ? savedRate : payment ? paymentIntakeRate(payment) : null;
        const pool = line.paymentId.startsWith("cash-control:");
        if (pool || paymentRate == null) {
          const reason = pool
            ? "הרכישה שויכה למאגר קופה בלי תשלום לקוח ובלי שער קליטה"
            : "חסר שער קליטת תשלום שמור";
          missing.push({
            purchaseId: purchase.id,
            weekCode: purchase.weekCode,
            track: purchase.track,
            allocatedIls: take,
            reason,
          });
          rows.push(
            rowFromMatch({
              purchase,
              payment,
              allocatedIls: take,
              paymentRate,
              purchaseRate: Number(line.purchaseRate) > 0 ? Number(line.purchaseRate) : purchaseRate,
              missingReason: reason,
            }),
          );
          continue;
        }
        rows.push(
          rowFromMatch({
            purchase,
            payment,
            allocatedIls: take,
            paymentRate,
            purchaseRate: Number(line.purchaseRate) > 0 ? Number(line.purchaseRate) : purchaseRate,
            missingReason: "",
          }),
        );
      }
    } else {
      const purchaseDay = purchaseDateYmd(purchase.createdAt);
      let left = purchaseIls;
      for (const lot of lots) {
        if (left <= REALIZED_FX_EPS) break;
        if (lot.remainingIls <= REALIZED_FX_EPS) continue;
        if (lot.dateYmd && purchaseDay && lot.dateYmd > purchaseDay) continue;
        const take = roundFxMoney(Math.min(left, lot.remainingIls));
        if (!(take > REALIZED_FX_EPS)) continue;
        lot.remainingIls = roundFxMoney(lot.remainingIls - take);
        left = roundFxMoney(left - take);
        allocated = roundFxMoney(allocated + take);
        if (lot.paymentRate == null) {
          const reason = "חסר שער קליטת תשלום שמור";
          missing.push({
            purchaseId: purchase.id,
            weekCode: purchase.weekCode,
            track: purchase.track,
            allocatedIls: take,
            reason,
          });
          rows.push(
            rowFromMatch({
              purchase,
              payment: lot.payment,
              allocatedIls: take,
              paymentRate: null,
              purchaseRate,
              missingReason: reason,
            }),
          );
          continue;
        }
        rows.push(
          rowFromMatch({
            purchase,
            payment: lot.payment,
            allocatedIls: take,
            paymentRate: lot.paymentRate,
            purchaseRate,
            missingReason: "",
          }),
        );
      }
      if (left > REALIZED_FX_EPS) {
        const reason = "אין שיוך מאומת לתשלום שקלים עם שער קליטה שמור";
        missing.push({
          purchaseId: purchase.id,
          weekCode: purchase.weekCode,
          track: purchase.track,
          allocatedIls: left,
          reason,
        });
        rows.push(
          rowFromMatch({
            purchase,
            payment: null,
            allocatedIls: left,
            paymentRate: null,
            purchaseRate,
            missingReason: reason,
          }),
        );
      }
    }

    if (saved.length > 0 && allocated + REALIZED_FX_EPS < purchaseIls) {
      const left = roundFxMoney(purchaseIls - allocated);
      const reason = "השיוך השמור אינו מכסה את כל שקלי הרכישה";
      missing.push({
        purchaseId: purchase.id,
        weekCode: purchase.weekCode,
        track: purchase.track,
        allocatedIls: left,
        reason,
      });
    }
  }

  return { rows, missing };
}

export function realizedFxRowsForReport(rows: RealizedFxDifferenceRow[]): RealizedFxDifferenceRow[] {
  return rows.filter((row) => !row.missingReason);
}

export function purchaseRecordToRealized(
  purchase: FxPurchaseRecord,
  weekCode: string,
  countryCode: string,
): RealizedFxPurchase {
  return {
    id: purchase.id,
    weekCode,
    countryCode,
    track: purchase.track === "IL" ? "IL" : "PS",
    ilsAmount: Number(purchase.ilsAmount) || 0,
    usdReceived: Number(purchase.usdReceived) || 0,
    rate: Number(purchase.rate) || 0,
    createdAt: purchase.createdAt,
    intakeAllocations: purchase.intakeAllocations,
  };
}

export function captureKeyForPayment(row: Pick<RealizedFxPayment, "id" | "paymentCode" | "paymentNumber">): string {
  return paymentIntakeCaptureKey(row);
}
