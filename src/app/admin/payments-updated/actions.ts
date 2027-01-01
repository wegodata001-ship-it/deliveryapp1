"use server";

import { PaymentMethod, Prisma } from "@prisma/client";
import { ORDER_OPERATION_COMPLETED_READONLY_ERROR } from "@/lib/order-completion-lock";
import { assertOrdersNotOperationCompleted } from "@/lib/order-completion";
import { OS } from "@/lib/order-status-slugs";
import {
  allocatedOrderIdsFromPaymentEntries,
  completeAllocatedOpenOrdersInTx,
} from "@/lib/payment-intake-order-status";
import {
  completeFullyPaidOrdersForCustomer,
  completeFullyPaidOrdersInTx,
} from "@/lib/order-auto-completion";
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { revalidateAllKpiCaches } from "@/lib/kpi-cache-revalidate";
import { scheduleRevalidateAfterPaymentSave } from "@/lib/revalidate-after-payment-save";
import { invalidateWeekBalanceIfBalanced } from "@/lib/cash-control/week-balance-service";
import { isAdminUser, requireAuth, userHasAnyPermission } from "@/lib/admin-auth";
import { assertCreatedByUserExists, SessionUserInvalidError } from "@/lib/session-user-guard";
import { computeFromUsdAmount } from "@/lib/financial-calc";
import { loadFinanceSettingsSerialized } from "@/lib/financial-settings";
import { logFinanceSaveTarget } from "@/lib/finance-log";
import { logPaymentAllocationPreSave } from "@/lib/payment-allocation-debug";
import {
  paymentIntakeOrderRemainingUsd,
  roundMoney2,
  toPaymentIntakeBases,
} from "@/lib/payment-intake";
import { orderStatusCountsTowardCustomerDebt } from "@/lib/customer-debt-order-status";
import { computeOrderOpenDebtUsd } from "@/lib/order-remaining-debt";
import {
  invalidateCollectibleRemainingCache,
  loadCollectibleRemainingUsdByOrderId,
} from "@/lib/orders-list-collectible-remaining";
import {
  computePaymentOveragePreview,
  orderExpectedIlsValue,
  orderUsdTotal,
  paymentIlsValue,
  paymentUsdValue,
  sumOpenDebtIlsFromOrders,
} from "@/lib/customer-balance";
import type { PaymentOveragePreview } from "@/lib/customer-balance";
import {
  paymentIntakeAhWeekEndDate,
  paymentIntakeOrderDateThroughAhWeekEnd,
} from "@/lib/payment-intake-order-filter";
import { closePaymentPlansForOrdersInTx } from "@/lib/payment-plan-service";
import { writeOrderBreakdownInTx } from "@/lib/order-breakdown-write";
import { paymentMethodForBreakdown } from "@/lib/payment-method-auto-adjustment";
import {
  applyIntentOrderChangesToIntakeOrders,
  planPaymentIntentAdjustments,
  type PaymentIntentMethodAllocation,
  type PaymentIntentOrderChange,
} from "@/lib/payment-method-payment-intent";
import { isPaymentIntentAlreadyMatchedError } from "@/lib/payment-intake-auto-adjust-save";
import { collectUniquePaymentLineChecks, validatePaymentCheckLines } from "@/lib/payment-checks";
import { firstUsdCreditOrCheckLineError, USD_CREDIT_OR_CHECK_ERROR } from "@/lib/payment-method-currency-rules";
import { prisma } from "@/lib/prisma";
import { allocateNextPaymentCapture, resolvePaymentWorkCountry } from "@/lib/payment-capture-code";
import {
  loadExistingCaptureForEdit,
  removeCaptureForReplacement,
  restoreIntakeOrdersForExistingCapture,
  type ExistingCaptureForEdit,
} from "@/lib/payment-capture-edit";
import {
  DEFAULT_WORK_COUNTRY,
  normalizeWorkCountryCode,
  orderSourceCountryFromWorkCountry,
  type WorkCountryCode,
} from "@/lib/work-country";
import { assertSameCountryAllocation, countryScopeErrorMessage, requireExplicitCountryScope } from "@/lib/country-data-scope";
import {
  getCustomerInternalBalanceUsd,
  getCustomerOpenDebt,
  openDebtScopeForWorkCountry,
  persistCustomerBalanceSnapshot,
} from "@/lib/customer-open-debt";
import {
  alignAllocationToCustomerDebtSurplus,
  canSaveSurplusWithoutOrderAllocation,
} from "@/lib/payment-debt-surplus-split";
import { getCustomerCreditBalanceUsd } from "@/lib/customer-credit-balance";
import { resolvePaymentIntakeAccountingPeriod } from "@/lib/payment-intake-accounting-period";
import {
  PAYMENT_WORK_WEEK_REQUIRED_ERROR,
  resolveSubmittedPaymentWorkWeek,
} from "@/lib/payment-work-week";
import { formatLocalYmd, parseLocalDate, parseLocalDateTime } from "@/lib/work-week";
import {
  paymentIntakeWeekFinancialScope,
  toCustomerBalanceCalcScope,
} from "@/lib/customer-financial-scope";
import {
  calculatePaymentLine,
  effectiveVatModeForLine,
  paymentIntakeIlsBreakdown,
  paymentLineAppliesVat,
  calculateTotals,
  normalizePaymentLine,
  type PaymentLine,
  type PaymentLineMethod,
} from "@/lib/payment-updated";
import { aggregateLivePaymentFormKpis } from "@/lib/payment-intake-live-kpi";
import { PAYMENT_METHOD_LABELS } from "@/lib/payments-source-shared";
import {
  PAYMENT_BUCKET_LABELS,
  paymentMethodBucketKey,
  type EnteredBucketUsd,
} from "@/lib/payment-breakdown-shared";
import {
  buildIntakeBreakdownPlan,
  computePerMethodSurplus,
} from "@/lib/cash-control-intake-breakdown";
import {
  applyDualCurrencyMatching,
  methodBalanceFromBreakdownRow,
  type DualCurrencyMatchingResult,
  type EnteredBucketAmount,
  type VatModeByBucket,
} from "@/lib/payment-method-matching-engine";
import {
  canTreatMethodViolationsAsPureSurplus,
  evaluatePaymentBusinessRules,
  paymentMethodMismatchMessage,
  validatePaymentMethods,
} from "@/lib/payment-business-validation";
import {
  computePaymentOverpayment,
  paymentIntakeRequiresOverpaymentApproval,
  paymentOverpaymentApprovalMessage,
} from "@/lib/payment-overpayment";
import { computePaymentIntakePostSaveOutcome, type PaymentIntakePostSaveOutcome } from "@/lib/payment-intake-post-save";
import {
  parsePaymentIntakeDollarRate,
  PAYMENT_INTAKE_AMOUNT_ERROR,
  PAYMENT_INTAKE_RATE_ERROR,
  validatePaymentIntakeCapture,
} from "@/lib/payment-intake-dollar-rate";
import {
  allocatedOrderIdsForRateCheck,
  paymentIntakeOrderRateGate,
  paymentLinesHaveIlsAmount,
} from "@/lib/payment-intake-order-rate-match";
import { orderDollarRate } from "@/lib/payment-fx-difference";
import { loadPaymentIntakeOrdersForSave } from "@/lib/payment-intake-load";
import { restoreCollectibleDebtForExistingCapture } from "@/lib/payment-intake-preview";
import {
  matchingBalancesNeedingPersist,
  persistMatchingBreakdownBalancesInTx,
} from "@/lib/payment-intake-breakdown-persist";
import { weekCodeForPaymentIntakeOrders } from "@/lib/payment-intake-week-context";
import { VAT_RATE } from "@/lib/vat";
import { prismaVatRatePercent } from "@/lib/vat-prisma";
import { recordActivityAudit } from "@/lib/activity-audit";
import {
  activePaidPaymentWhere,
  ensurePaymentRecordStatusColumns,
  PAYMENT_RECORD_STATUS_ACTIVE,
  PAYMENT_RECORD_STATUS_CANCELLED,
} from "@/lib/payment-record-status";
import { loadOrderClosureSnapshot } from "@/lib/payment-closure-recalc";
import {
  BALANCE_RESET_TOLERANCE_USD,
  balanceResetLedgerLabel,
  buildOrderBalanceResetAuditPayload,
  calculateBalanceReset,
  isBalanceResetStillApplicable,
  pickOverpaymentCreditsToCancel,
} from "@/lib/balance-reset-calculation";
import { CUSTOMER_CREDIT_SURPLUS_NOTE_PREFIX } from "@/lib/cash-control-internal-payments";
import {
  customerCreditSourceReceiptNote,
  customerCreditUsdCashPaymentFields,
} from "@/lib/customer-credit-usd-cash";
import {
  buildBalanceResetFeeNotes,
  buildPaymentAdjustmentFeeCreateData,
  buildSurplusFeeNotes,
  PAYMENT_ADJUSTMENT_FEE_NOTE_PREFIX,
} from "@/lib/payment-adjustment-fee";
import {
  BALANCE_RESET_FROM_CREDIT_LEDGER_LABEL,
  BALANCE_RESET_LEDGER_LABEL,
  COMMISSION_DEBT_CLOSURE_LEDGER_LABEL,
  PAYMENT_SURPLUS_TO_COMMISSION_LEDGER_LABEL,
  planCommissionDebtClosure,
  planBalanceResetToZero,
} from "@/lib/commission-debt-closure";
import { applyCommissionPoolDebtClosureInTx } from "@/lib/commission-pool-closure";
import { getCustomerCommissionBalanceUsd } from "@/lib/customer-commission-balance";
import { computeCommissionResetPreviewNumbers } from "@/lib/customer-commission-reset-preview";
import { resolveSurplusFeeTargetOrderId } from "@/lib/payment-surplus-fee-order";
import {
  DIRECT_RESET_SOURCE,
  PAYMENT_CAPTURE_RESET_SOURCE,
} from "@/lib/ledger-balance-reset";

/** Reason code for audit / fee notes — overpayment added to commission pool */
const PAYMENT_OVERPAYMENT_TO_FEE_REASON = "PAYMENT_OVERPAYMENT_TO_FEE";

type FlatCheckInsert = { checkNumber: string; dueDate: Date; amount: Prisma.Decimal };

function pushChecks(out: FlatCheckInsert[], checks: PaymentLine["usdChecks"]) {
  for (const c of checks ?? []) {
    const ymd = (c.dueDateYmd || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) continue;
    const n = typeof c.amount === "number" && Number.isFinite(c.amount) ? c.amount : 0;
    if (n <= 0) continue;
    out.push({
      checkNumber: String(c.checkNumber ?? "").trim(),
      dueDate: parseLocalDate(ymd),
      amount: new Prisma.Decimal(String(n)).toDecimalPlaces(4, 4),
    });
  }
}

function flattenChecksFromPayments(payments: PaymentLine[]): FlatCheckInsert[] {
  const out: FlatCheckInsert[] = [];
  for (const raw of payments) {
    const p = normalizePaymentLine(raw);
    if (p.paymentMethod === "CHECK" || p.usdPaymentMethod === "CHECK" || p.ilsPaymentMethod === "CHECK") {
      pushChecks(out, collectUniquePaymentLineChecks(p));
    }
  }
  return out;
}

function mapMethodToPrismaFromLine(method: PaymentLineMethod): PaymentMethod {
  const m = (method ?? "").trim().toUpperCase();
  if (m === "CREDIT" || m === "CREDIT_CARD" || m === "CARD") return PaymentMethod.CREDIT;
  if (m === "BANK_TRANSFER" || m === "TRANSFER" || m === "BANK" || m === "BANK_TRANSFER_DONE") {
    return PaymentMethod.BANK_TRANSFER;
  }
  if (m === "CASH") return PaymentMethod.CASH;
  if (m === "CHECK" || m === "CHECKS" || m === "CHEQUE") return PaymentMethod.CHECK;
  if (m === "OTHER") return PaymentMethod.OTHER;
  return PaymentMethod.OTHER;
}

function summarizeDualMethods(payments: PaymentLine[]): {
  usdMethod: PaymentMethod | null;
  ilsMethod: PaymentMethod | null;
  primaryMethod: PaymentMethod;
} {
  const usdMethods = new Set<PaymentMethod>();
  const ilsMethods = new Set<PaymentMethod>();
  for (const raw of payments) {
    const p = normalizePaymentLine(raw);
    const calc = calculatePaymentLine(p, 1, VAT_RATE);
    if (calc.usd.hasAmount) usdMethods.add(mapMethodToPrismaFromLine(p.usdPaymentMethod));
    if (calc.finalIls > 0) ilsMethods.add(mapMethodToPrismaFromLine(p.ilsPaymentMethod));
  }
  const usdMethod = usdMethods.size === 1 ? [...usdMethods][0]! : usdMethods.size > 1 ? PaymentMethod.OTHER : null;
  const ilsMethod = ilsMethods.size === 1 ? [...ilsMethods][0]! : ilsMethods.size > 1 ? PaymentMethod.OTHER : null;
  const all = new Set([...usdMethods, ...ilsMethods]);
  const primaryMethod =
    all.size === 1 ? [...all][0]! : all.size === 0 ? PaymentMethod.CASH : PaymentMethod.OTHER;
  return { usdMethod, ilsMethod, primaryMethod };
}

function collectLineNotes(payments: PaymentLine[]): string | null {
  const notes: string[] = [];
  for (const raw of payments) {
    const p = normalizePaymentLine(raw);
    const t = (p.note ?? p.usdNote ?? p.ilsNote ?? "").trim();
    if (t) notes.push(t);
  }
  return notes.length ? notes.join(" · ") : null;
}

async function applyPaymentCustomerDraftsIfNeeded(params: {
  customerId: string;
  draftNameAr?: string | null;
  draftNameEn?: string | null;
  draftPhone?: string | null;
}): Promise<void> {
  const current = await prisma.customer.findFirst({
    where: { id: params.customerId, deletedAt: null, isActive: true },
    select: { nameAr: true, nameEn: true, phone: true, phone2: true },
  });
  if (!current) return;

  const nameAr = params.draftNameAr?.trim() || "";
  const nameEn = params.draftNameEn?.trim() || "";
  const phone = params.draftPhone?.trim() || "";

  const data: Prisma.CustomerUpdateInput = {};
  if (nameAr && !(current.nameAr?.trim())) data.nameAr = nameAr;
  if (nameEn && !(current.nameEn?.trim())) data.nameEn = nameEn;
  if (phone && !(current.phone?.trim()) && !(current.phone2?.trim())) data.phone = phone;
  if (Object.keys(data).length === 0) return;

  await prisma.customer.update({
    where: { id: params.customerId },
    data,
  });
}

export type PaymentUpdatedSaveInput = {
  customerId: string;
  receivedToday: boolean;
  paymentDateYmd: string;
  paymentTimeHm: string;
  /**
   * תאריך ביצוע קליטת תשלום (YYYY-MM-DD) — לבקרת קופה בלבד.
   * ברירת מחדל: שבת סגירת שבוע הקליטה. לא createdAt / לא היום.
   */
  intakeDateYmd?: string | null;
  weekCode: string | null;
  dollarRate: string;
  /**
   * אחוז עמלה כללי שנבחר בקליטה (תיעודי בלבד — לא משנה הקצאת חוב/יתרה).
   * שדה אופציונלי; ערך לא תקין → 0.
   */
  commissionPercent?: string | null;
  payments: PaymentLine[];
  includedOrderIds: string[] | null;
  /** Preview only in UI; applied only when saving payment */
  commissionResetOrderIds?: string[] | null;
  /** תצוגת "איפוס יתרה" — מיושם ב-DB רק בשמירת תשלום (באותה transaction) */
  applyCustomerBalanceReset?: boolean;
  /** הזמנות עם חוסר בלבד — איפוס עמלות באותה שמירה, בלי לגעת ביתרת זכות */
  balanceResetOrderIds?: string[] | null;
  /** איפוס יתרה מתוך יתרת זכות קיימת — במקום התאמת עמלה */
  applyCustomerBalanceResetFromCredit?: boolean;
  draftNameAr?: string | null;
  draftNameEn?: string | null;
  draftPhone?: string | null;
  /** save-first: עודף נדחה לחלון שלאחר השמירה */
  deferSurplusDisposition?: boolean;
  /** כאשר true — עודף מעל החוב הפתוח נשמר כתשלום כללי (יתרת זכות) */
  saveSurplusAsCredit?: boolean;
  /** עודף תשלום — credit = יתרת זכות; commission = הכנסה/עמלות; forfeit = ויתור */
  surplusDisposition?: "credit" | "commission" | "forfeit" | null;
  /**
   * העברות חוב בין אמצעי תשלום שאושרו במפורש ע״י המשתמש.
   * מיושמות על תכנון האמצעים לפני אכיפת החוק העסקי.
   */
  approvedDebtTransfers?: Array<{
    fromBucket: "CASH" | "BANK_TRANSFER" | "CREDIT" | "CHECK" | "OTHER";
    toBucket: "CASH" | "BANK_TRANSFER" | "CREDIT" | "CHECK" | "OTHER";
    amountUsd: number;
    fromLabel?: string;
    toLabel?: string;
  }> | null;
  /** מדינת קליטה מהמסך — מקצה TR-P / CN-P / AE-P נפרד */
  workCountry?: string | null;
  /**
   * תשלומים שהוזנו בחלון «התאמה אוטומטית» — השרת מחשב מחדש את תכנון האמצעים
   * ומיישם אותם באותה טרנזקציה עם הקליטה / העודף.
   */
  autoAdjustIntents?: Array<{
    method: string;
    currency: "USD" | "ILS";
    amountNative: number;
    vatMode?: "EXEMPT" | "BEFORE_VAT" | "INCLUDING_VAT" | null;
  }> | null;
  /** עריכת קליטה קיימת — מחליפים את אותה קליטה בלי ליצור קוד חדש */
  existingPaymentId?: string | null;
};

const ALLOC_EPS = 0.02;

async function loadOrdersForPaymentAllocation(
  customerId: string,
  weekCode: string | null,
  workCountryRaw?: string | null,
): Promise<
  Array<{
    id: string;
    totalUsd: Prisma.Decimal | null;
    amountUsd: Prisma.Decimal | null;
    commissionUsd: Prisma.Decimal | null;
    totalIlsWithVat: Prisma.Decimal | null;
    totalIls: Prisma.Decimal | null;
    paidUsd: Prisma.Decimal;
    paidIls: Prisma.Decimal;
  }>
> {
  const weekDateWhere = paymentIntakeOrderDateThroughAhWeekEnd(weekCode);
  const wc = normalizeWorkCountryCode(workCountryRaw);
  if (!wc) throw new Error("יש לבחור מדינה תקינה לפני קליטת תשלום");
  const orders = await prisma.order.findMany({
    where: {
      customerId,
      deletedAt: null,
      countryCode: wc,
      status: { notIn: [OS.DEBT_WITHDRAWAL, OS.CANCELLED] },
      ...(weekDateWhere ?? {}),
    },
    orderBy: [{ orderDate: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      totalUsd: true,
      amountUsd: true,
      commissionUsd: true,
      totalIlsWithVat: true,
      totalIls: true,
    },
  });
  const orderIds = orders.map((o) => o.id);
  const paidByOrder = new Map<string, { usd: Prisma.Decimal; ils: Prisma.Decimal }>();
  if (orderIds.length > 0) {
    const payments = await prisma.payment.findMany({
      where: { orderId: { in: orderIds }, ...activePaidPaymentWhere },
      select: {
        orderId: true,
        amountUsd: true,
        totalIlsWithVat: true,
        amountIls: true,
        exchangeRate: true,
      },
    });
    for (const p of payments) {
      if (!p.orderId) continue;
      const cur = paidByOrder.get(p.orderId) ?? { usd: new Prisma.Decimal(0), ils: new Prisma.Decimal(0) };
      cur.usd = cur.usd.add(paymentUsdValue(p));
      cur.ils = cur.ils.add(paymentIlsValue(p));
      paidByOrder.set(p.orderId, cur);
    }
  }
  return orders.map((o) => {
    const paid = paidByOrder.get(o.id) ?? { usd: new Prisma.Decimal(0), ils: new Prisma.Decimal(0) };
    return { ...o, paidUsd: paid.usd, paidIls: paid.ils };
  });
}

export async function previewCustomerPaymentOverageAction(input: {
  customerId: string;
  totalPaymentUsd: number;
  dollarRate: string;
  weekCode?: string | null;
  workCountry?: string | null;
}): Promise<{ ok: true; preview: PaymentOveragePreview } | { ok: false; error: string }> {
  const me = await requireAuth();
  if (!userHasAnyPermission(me, ["receive_payments"])) return { ok: false, error: "אין הרשאה" };

  const cid = input.customerId.trim();
  if (!cid) return { ok: false, error: "חסר לקוח" };

  const rateN = parsePaymentIntakeDollarRate(input.dollarRate);
  if (rateN == null) return { ok: false, error: PAYMENT_INTAKE_RATE_ERROR };

  const paymentUsd = roundMoney2(input.totalPaymentUsd);
  if (paymentUsd <= 0) return { ok: false, error: "סכום תשלום לא תקין" };

  const orders = await loadOrdersForPaymentAllocation(
    cid,
    input.weekCode?.trim() || null,
    input.workCountry,
  );
  const openDebtIls = sumOpenDebtIlsFromOrders(
    orders.map((o) => ({
      totalIlsWithVat: o.totalIlsWithVat,
      totalIls: o.totalIls,
      paidIls: o.paidIls,
    })),
  );
  const collectible = await loadCollectibleRemainingUsdByOrderId([cid], input.workCountry);
  let openDebtUsd = 0;
  for (const o of orders) {
    openDebtUsd += collectible.get(o.id) ?? 0;
  }
  openDebtUsd = roundMoney2(openDebtUsd);

  const paymentIls = roundMoney2(paymentUsd * rateN);
  const preview = computePaymentOveragePreview({
    openDebtIls,
    openDebtUsd,
    paymentIls,
    paymentUsd,
  });

  return { ok: true, preview };
}

export async function savePaymentUpdatedAction(
  form: PaymentUpdatedSaveInput,
): Promise<
  | {
      ok: true;
      saved: {
        primaryPaymentCode: string | null;
        primaryPaymentId: string | null;
        count: number;
        customerBalanceUsd: string;
        paymentNumber: number | null;
        postSave: PaymentIntakePostSaveOutcome & {
          targetOrderIds: string[];
          deferredSurplusUsd: number;
          paymentTotalUsd: number;
        };
      };
    }
  | { ok: false; error: string }
> {
  const me = await requireAuth();
  if (!userHasAnyPermission(me, ["receive_payments"])) return { ok: false, error: "אין הרשאה" };
  if (
    form.applyCustomerBalanceResetFromCredit ||
    (form.commissionResetOrderIds?.length ?? 0) > 0
  ) {
    return {
      ok: false,
      error:
        "פעולות טיפול בחוסר זמינות רק לאחר שמירת התשלום, דרך חלון סיכום התשלום.",
    };
  }
  if (form.applyCustomerBalanceReset) {
    const resetOrderIds = (form.balanceResetOrderIds ?? []).map((id) => id.trim()).filter(Boolean);
    if (resetOrderIds.length === 0) {
      return { ok: false, error: "לא נמצאה יתרה פתוחה לאיפוס" };
    }
  }
  const cid = form.customerId.trim();
  if (!cid) return { ok: false, error: "חסר לקוח" };

  let fin: Awaited<ReturnType<typeof loadFinanceSettingsSerialized>>;
  try {
    const [, custOk, loadedFin] = await Promise.all([
      assertCreatedByUserExists(me.id),
      prisma.customer.findFirst({
        where: { id: cid, deletedAt: null, isActive: true },
        select: { id: true, displayName: true },
      }),
      loadFinanceSettingsSerialized("payment-capture"),
      applyPaymentCustomerDraftsIfNeeded({
        customerId: cid,
        draftNameAr: form.draftNameAr,
        draftNameEn: form.draftNameEn,
        draftPhone: form.draftPhone,
      }),
    ]);
    if (!custOk) return { ok: false, error: "לקוח לא נמצא" };
    fin = loadedFin;
  } catch (e) {
    if (e instanceof SessionUserInvalidError) return { ok: false, error: "User Session Invalid" };
    throw e;
  }
  const base = new Prisma.Decimal(fin.baseDollarRate);
  const fee = new Prisma.Decimal(fin.dollarFee);

  const parsedRate = parsePaymentIntakeDollarRate(form.dollarRate);
  if (parsedRate == null) return { ok: false, error: PAYMENT_INTAKE_RATE_ERROR };
  const rateN = parsedRate;

  const totals = calculateTotals(form.payments ?? [], rateN, VAT_RATE);
  const includePaymentVat = (form.payments ?? []).some((line) => paymentLineAppliesVat(line));
  const captureIls = paymentIntakeIlsBreakdown(form.payments ?? [], rateN, VAT_RATE);
  const usdSliceIls = (sliceUsd: Prisma.Decimal, snap: {
    baseDollarRate: Prisma.Decimal;
    dollarFee: Prisma.Decimal;
    finalDollarRate: Prisma.Decimal;
    vatRate: Prisma.Decimal;
  }) => {
    const computed = computeFromUsdAmount(sliceUsd, snap, { includeVat: includePaymentVat });
    if (totals.totalIls > 0 || !(totals.totalUsd > 0)) return computed;
    const slice = Number(sliceUsd);
    const ratio = slice / totals.totalUsd;
    const totalIlsWithoutVat = new Prisma.Decimal(roundMoney2(slice * rateN).toFixed(2));
    const vatAmount = new Prisma.Decimal(roundMoney2(captureIls.vatAmount * ratio).toFixed(2));
    const totalIlsWithVat = new Prisma.Decimal(roundMoney2(Number(totalIlsWithoutVat) + Number(vatAmount)).toFixed(2));
    return { ...computed, totalIlsWithoutVat, vatAmount, totalIlsWithVat };
  };
  const captureValidation = validatePaymentIntakeCapture({
    formRate: rateN,
    totalUsd: totals.totalUsd,
    allowZeroPaymentForCommissionReset: Boolean(form.applyCustomerBalanceReset),
    eps: ALLOC_EPS,
  });
  if (!captureValidation.ok) return { ok: false, error: captureValidation.error };
  const resetOnly = captureValidation.resetOnly;
  console.log("[payment.save]", {
    customerId: cid,
    exchangeRate: rateN,
    commissionPercent: String(form.commissionPercent ?? ""),
  });

  const checkValidationErr = resetOnly ? null : validatePaymentCheckLines(form.payments ?? []);
  if (checkValidationErr) return { ok: false, error: checkValidationErr };

  if (resetOnly) {
    const weekCode = resolveSubmittedPaymentWorkWeek(form.weekCode);
    if (!weekCode) return { ok: false, error: PAYMENT_WORK_WEEK_REQUIRED_ERROR };
    if (!normalizeWorkCountryCode(form.workCountry)) {
      return { ok: false, error: "יש לבחור מדינה תקינה לפני פעולה פיננסית" };
    }
    const resetOrderIds = (form.balanceResetOrderIds ?? []).map((id) => id.trim()).filter(Boolean);
    if (resetOrderIds.length === 0) {
      return { ok: false, error: "לא נמצאה יתרה פתוחה לאיפוס" };
    }
    try {
      const resetResult = await prisma.$transaction(async (tx) => {
        const applied = await applyCustomerOutstandingBalanceResetInTx(tx, {
          customerId: cid,
          weekCode,
          userId: me.id,
          orderIds: resetOrderIds,
          allowNegativeCommission: true,
          shortfallOnly: true,
          workCountry: normalizeWorkCountryCode(form.workCountry),
        });
        if (applied.auditEntries.length > 0) {
          await tx.auditLog.createMany({ data: applied.auditEntries });
        }
        return applied;
      });
      const resetCountry = normalizeWorkCountryCode(form.workCountry);
      if (resetCountry) {
        await completeFullyPaidOrdersForCustomer({
          customerId: cid,
          workCountry: resetCountry,
          orderIds: resetResult.closedOrderIds,
          actorUserId: me.id,
          actorName: me.fullName,
        });
      }
      const customerBalanceUsd = await getCustomerInternalBalanceUsd(
        cid,
        openDebtScopeForWorkCountry(form.workCountry),
      );
      await persistCustomerBalanceSnapshot(cid, customerBalanceUsd);
      scheduleRevalidateAfterPaymentSave();
      return {
        ok: true,
        saved: {
          primaryPaymentCode: "",
          primaryPaymentId: "",
          count: 0,
          customerBalanceUsd: customerBalanceUsd.toFixed(2),
          paymentNumber: null,
          postSave: {
            remainingDebtUsd: 0,
            surplusUsd: 0,
            needsSurplusDisposition: false,
            needsShortfallResolution: false,
            targetOrderIds: resetResult.closedOrderIds,
            deferredSurplusUsd: 0,
            paymentTotalUsd: 0,
          },
        },
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : "איפוס היתרה נכשל";
      return { ok: false, error: msg };
    }
  }

  // חוק עסקי ראשון — אימות אמצעי התשלום המתוכננים לפני כל חישוב הקצאה/FIFO.
  // form.weekCode = שבוע קליטה שנבחר במסך; הזמנות מאותו שבוע.
  const ordersSourceWeek =
    weekCodeForPaymentIntakeOrders(form.weekCode) ?? form.weekCode?.trim() ?? null;
  const payCountryEarly = normalizeWorkCountryCode(form.workCountry);
  if (!payCountryEarly) return { ok: false, error: "יש לבחור מדינה תקינה לפני קליטת תשלום" };
  const saveDebtScope = toCustomerBalanceCalcScope(
    paymentIntakeWeekFinancialScope({
      selectedWeekCode: ordersSourceWeek,
      sourceCountry: orderSourceCountryFromWorkCountry(payCountryEarly),
    }),
  );
  const saveCreditScope = toCustomerBalanceCalcScope(
    paymentIntakeWeekFinancialScope({
      selectedWeekCode: resolveSubmittedPaymentWorkWeek(form.weekCode),
      sourceCountry: orderSourceCountryFromWorkCountry(payCountryEarly),
    }),
  );
  const [allSaveOrdersResult, openDebtResult, prefetchedCreditPoolUsd] = await Promise.all([
    loadPaymentIntakeOrdersForSave({
      customerId: cid,
      weekCodeForOpenBalances: ordersSourceWeek,
      paymentWorkCountryRaw: form.workCountry,
    }),
    getCustomerOpenDebt(cid, saveDebtScope),
    getCustomerCreditBalanceUsd(cid, saveCreditScope),
  ]);
  if (!allSaveOrdersResult.ok) return allSaveOrdersResult;
  const weekEnd = paymentIntakeAhWeekEndDate(ordersSourceWeek);
  const weekEndYmd = weekEnd ? formatLocalYmd(weekEnd) : null;
  const intakeOrdersResult = {
    ok: true as const,
    orders: weekEndYmd
      ? allSaveOrdersResult.orders.filter((order) => order.dateYmd === "—" || order.dateYmd <= weekEndYmd)
      : allSaveOrdersResult.orders,
  };
  const saveMatchingLines = allSaveOrdersResult.matchingLines;
  let existingCapture: ExistingCaptureForEdit | null = null;
  const existingPaymentId = form.existingPaymentId?.trim() || "";
  const ordersBeforeExistingRestore = intakeOrdersResult.orders;
  if (existingPaymentId) {
    existingCapture = await loadExistingCaptureForEdit(existingPaymentId, cid);
    if (!existingCapture) return { ok: false, error: "התשלום לעריכה לא נמצא" };
    intakeOrdersResult.orders = restoreIntakeOrdersForExistingCapture(
      intakeOrdersResult.orders,
      existingCapture.allocations,
    );
  }
  let plannedMethods = buildIntakeBreakdownPlan(
    intakeOrdersResult.orders,
    form.includedOrderIds,
  );
  const methodKpis = aggregateLivePaymentFormKpis(form.payments ?? [], rateN);
  const usdMethodError = firstUsdCreditOrCheckLineError(form.payments ?? []);
  if (usdMethodError || methodKpis.credit.enteredUsd > 0.001 || methodKpis.checks.enteredUsd > 0.001) {
    return { ok: false, error: usdMethodError ?? USD_CREDIT_OR_CHECK_ERROR };
  }
  /** הפרדת מטבעות: entered USD / entered ILS בנפרד — בלי המרה לצורך Matching */
  const enteredMethods: EnteredBucketAmount[] = [
    { bucket: "CASH", label: PAYMENT_BUCKET_LABELS.CASH, currency: "USD", entered: methodKpis.cash.enteredUsd },
    { bucket: "BANK_TRANSFER", label: PAYMENT_BUCKET_LABELS.BANK_TRANSFER, currency: "USD", entered: methodKpis.bankTransfer.enteredUsd },
    { bucket: "CREDIT", label: PAYMENT_BUCKET_LABELS.CREDIT, currency: "USD", entered: methodKpis.credit.enteredUsd },
    { bucket: "CHECK", label: PAYMENT_BUCKET_LABELS.CHECK, currency: "USD", entered: methodKpis.checks.enteredUsd },
    { bucket: "OTHER", label: PAYMENT_BUCKET_LABELS.OTHER, currency: "USD", entered: methodKpis.other.enteredUsd },
    { bucket: "CASH", label: PAYMENT_BUCKET_LABELS.CASH, currency: "ILS", entered: methodKpis.cash.enteredIls },
    { bucket: "BANK_TRANSFER", label: PAYMENT_BUCKET_LABELS.BANK_TRANSFER, currency: "ILS", entered: methodKpis.bankTransfer.enteredIls },
    { bucket: "CREDIT", label: PAYMENT_BUCKET_LABELS.CREDIT, currency: "ILS", entered: methodKpis.credit.enteredIls },
    { bucket: "CHECK", label: PAYMENT_BUCKET_LABELS.CHECK, currency: "ILS", entered: methodKpis.checks.enteredIls },
    { bucket: "OTHER", label: PAYMENT_BUCKET_LABELS.OTHER, currency: "ILS", entered: methodKpis.other.enteredIls },
  ];
  const vatModeByBucket: VatModeByBucket = {};
  for (const raw of form.payments ?? []) {
    const line = normalizePaymentLine(raw);
    if (!(typeof line.ilsAmount === "number" && line.ilsAmount > 0)) continue;
    const bucket = paymentMethodBucketKey(line.ilsPaymentMethod ?? line.paymentMethod);
    vatModeByBucket[bucket] = effectiveVatModeForLine(line);
  }
  /** לגשרים ישנים (validatePaymentMethods) — USD בלבד + המרת ILS לצורך אכיפה זמנית */
  const enteredMethodsUsdCompat: EnteredBucketUsd[] = [
    { bucket: "CASH", label: PAYMENT_BUCKET_LABELS.CASH, enteredUsd: methodKpis.cash.totalUsd },
    {
      bucket: "BANK_TRANSFER",
      label: PAYMENT_BUCKET_LABELS.BANK_TRANSFER,
      enteredUsd: methodKpis.bankTransfer.totalUsd,
    },
    { bucket: "CREDIT", label: PAYMENT_BUCKET_LABELS.CREDIT, enteredUsd: methodKpis.credit.totalUsd },
    { bucket: "CHECK", label: PAYMENT_BUCKET_LABELS.CHECK, enteredUsd: methodKpis.checks.totalUsd },
    { bucket: "OTHER", label: PAYMENT_BUCKET_LABELS.OTHER, enteredUsd: methodKpis.other.totalUsd },
  ];
  const selectedOrderIds =
    form.includedOrderIds == null ? null : new Set(form.includedOrderIds);
  if (selectedOrderIds) {
    const allowedIds = new Set(intakeOrdersResult.orders.map((order) => order.id));
    for (const orderId of selectedOrderIds) {
      if (!allowedIds.has(orderId)) {
        return { ok: false, error: "לא ניתן לשייך תשלום להזמנה שאינה בחתך השבוע שנבחר" };
      }
    }
  }
  const selectedIntakeOrders = intakeOrdersResult.orders.filter(
    (order) => selectedOrderIds == null || selectedOrderIds.has(order.id),
  );
  /** חוב SSOT של הלקוח — הזמנות שבוצעו בלבד */
  const ssotOpenDebtUsd = Number(openDebtResult.openDebtUsd.toFixed(2));
  const collectibleFromIntakeOrders = (ordersForDebt: typeof selectedIntakeOrders) => {
    const selectedOrdersRemainingUsd = roundMoney2(
      ordersForDebt.reduce((sum, order) => sum + Math.max(0, Number(order.dbRemainingUsd) || 0), 0),
    );
    const hasOperationalStatus = ordersForDebt.some((order) => Boolean((order.orderStatus ?? "").trim()));
    const nonDebtCollectibleUsd = hasOperationalStatus
      ? roundMoney2(
          ordersForDebt.reduce((sum, order) => {
            if (orderStatusCountsTowardCustomerDebt(order.orderStatus)) return sum;
            return sum + Math.max(0, Number(order.dbRemainingUsd) || 0);
          }, 0),
        )
      : ssotOpenDebtUsd <= 0.02
        ? selectedOrdersRemainingUsd
        : 0;
    /** הקצאה נשארת פתוחה גם להזמנה פתוחה שאינה עדיין בחוב הלקוח */
    return roundMoney2(Math.max(0, ssotOpenDebtUsd) + nonDebtCollectibleUsd);
  };
  const selectedOrdersBeforeRestore = existingCapture
    ? ordersBeforeExistingRestore.filter(
        (order) => selectedOrderIds == null || selectedOrderIds.has(order.id),
      )
    : selectedIntakeOrders;
  let customerOpenDebtUsd = collectibleFromIntakeOrders(selectedIntakeOrders);
  if (existingCapture) {
    customerOpenDebtUsd = restoreCollectibleDebtForExistingCapture({
      currentCollectibleUsd: collectibleFromIntakeOrders(selectedOrdersBeforeRestore),
      restoredOrdersCollectibleUsd: customerOpenDebtUsd,
      allocatedUsd: existingCapture.allocatedUsd,
    });
  }
  let pendingAutoAdjustChanges: PaymentIntentOrderChange[] = [];
  let autoAdjustMethodAllocation: PaymentIntentMethodAllocation[] = [];
  let intakeOrdersForPlan = intakeOrdersResult.orders;
  const autoAdjustIntents =
    form.autoAdjustIntents && form.autoAdjustIntents.length > 0
      ? form.autoAdjustIntents
      : null;
  if (autoAdjustIntents && autoAdjustIntents.length > 0) {
    const plan = planPaymentIntentAdjustments({
      orders: intakeOrdersResult.orders,
      intents: autoAdjustIntents,
      exchangeRate: rateN,
      customerOpenDebtUsd,
    });
    if (!plan.ok) {
      // התאמה חלקית כבר נכתבה לפני השמירה — אין לכתוב שוב, ממשיכים מול החלוקה העדכנית.
      if (!isPaymentIntentAlreadyMatchedError(plan.error)) {
        return { ok: false, error: plan.error };
      }
    } else {
      pendingAutoAdjustChanges = plan.orderChanges;
      autoAdjustMethodAllocation = plan.methodAllocation;
      if (plan.orderChanges.length > 0) {
        intakeOrdersForPlan = applyIntentOrderChangesToIntakeOrders(
          intakeOrdersResult.orders,
          plan.orderChanges,
          rateN,
        );
        plannedMethods = buildIntakeBreakdownPlan(intakeOrdersForPlan, form.includedOrderIds);
      }
    }
  }
  const totalDebtUsd = customerOpenDebtUsd;
  const surplusDispositionForSave =
    form.surplusDisposition ??
    (existingCapture
      ? totalDebtUsd <= ALLOC_EPS
        ? "credit"
        : null
      : form.saveSurplusAsCredit || totalDebtUsd <= ALLOC_EPS
        ? "credit"
        : null);
  const methodViolations = validatePaymentMethods(
    plannedMethods,
    enteredMethodsUsdCompat,
    ALLOC_EPS,
  );
  if (
    !resetOnly &&
    methodViolations.length > 0 &&
    !canTreatMethodViolationsAsPureSurplus({
      plannedByMethod: plannedMethods,
      enteredByMethod: enteredMethodsUsdCompat,
      totalDebtUsd,
      totalPaymentUsd: totals.totalUsd,
      eps: ALLOC_EPS,
    })
  ) {
    return { ok: false, error: paymentMethodMismatchMessage(methodViolations) };
  }
  if (
    !resetOnly &&
    paymentIntakeRequiresOverpaymentApproval({
      openDebtUsd: totalDebtUsd,
      incomingPaymentUsd: totals.totalUsd,
      surplusDisposition: surplusDispositionForSave,
      eps: ALLOC_EPS,
    })
  ) {
    const overpayment = computePaymentOverpayment(totalDebtUsd, totals.totalUsd, ALLOC_EPS);
    return { ok: false, error: paymentOverpaymentApprovalMessage(overpayment.overpaymentUsd) };
  }
  let availableCreditUsd = Math.max(0, Number(openDebtResult.internalSignedUsd));
  if (existingCapture) {
    availableCreditUsd = Math.max(0, roundMoney2(availableCreditUsd - existingCapture.creditUsd));
  }
  const availableCommissionUsd = roundMoney2(
    selectedIntakeOrders.reduce(
      (sum, order) => sum + Math.max(0, Number(order.commissionUsd) || 0),
      0,
    ),
  );
  const businessDecision = evaluatePaymentBusinessRules({
    plannedByMethod: plannedMethods,
    enteredByMethod: enteredMethodsUsdCompat,
    totalDebtUsd,
    totalPaymentUsd: totals.totalUsd,
    availableCreditUsd,
    availableCommissionUsd,
    // ההבחנה חלקי/סגירה נקבעת ב-classifySettlementIntent; כאן רק מדווחים
    // אם המשתמש ביקש סגירה מפורשת (איפוס יתרה / איפוס עמלה).
    explicitClosureRequested:
      Boolean(form.applyCustomerBalanceReset) ||
      Boolean(form.applyCustomerBalanceResetFromCredit) ||
      (form.commissionResetOrderIds?.length ?? 0) > 0,
    useCredit: Boolean(form.applyCustomerBalanceResetFromCredit),
    useCommission:
      Boolean(form.applyCustomerBalanceReset) ||
      (form.commissionResetOrderIds?.length ?? 0) > 0,
    allowNegativeCommission: Boolean(form.applyCustomerBalanceReset),
    // זרימת save-first: חוסר אינו חוסם את קליטת התשלום — נשמר כחוב פתוח.
    deferShortageResolution: true,
    deferSurplusDisposition: false,
    surplusDisposition: surplusDispositionForSave,
    // העברת חוב בין אמצעים בוטלה — שינוי אמצעי רק במסך אמצעי מתוכננים.
    approvedDebtTransfers: null,
    requiredApprovalGranted: isAdminUser(me),
  });
  if (!businessDecision.ok) {
    return { ok: false, error: businessDecision.message };
  }

  const flatChecksForPrimary = flattenChecksFromPayments(form.payments ?? []);

  const today = new Date();
  const hm = (form.paymentTimeHm ?? "").trim();

  const weekCode = resolveSubmittedPaymentWorkWeek(form.weekCode);
  if (!weekCode) return { ok: false, error: PAYMENT_WORK_WEEK_REQUIRED_ERROR };
  const weekCodeHint = weekCode;
  const accounting = resolvePaymentIntakeAccountingPeriod(weekCodeHint);
  const defaultBusinessYmd = accounting?.businessDate ?? "";

  let paymentDate: Date;
  const explicitPaymentYmd = form.paymentDateYmd.trim() || defaultBusinessYmd;
  if (!explicitPaymentYmd) return { ok: false, error: "יש לבחור תאריך תשלום" };
  paymentDate = hm ? parseLocalDateTime(explicitPaymentYmd, hm) : parseLocalDate(explicitPaymentYmd);

  const manualDateChanged =
    paymentDate.getFullYear() !== today.getFullYear() ||
    paymentDate.getMonth() !== today.getMonth() ||
    paymentDate.getDate() !== today.getDate();

  const intakeYmd = (form.intakeDateYmd ?? "").trim() || defaultBusinessYmd || explicitPaymentYmd;
  const intakeDate = hm ? parseLocalDateTime(intakeYmd, hm) : parseLocalDate(intakeYmd);

  const weekDateWhere = paymentIntakeOrderDateThroughAhWeekEnd(weekCode);
  // חשוב: יתרת זכות קיימת לא "כופה" תשלום כקרדיט.
  // תמיד מבצעים FIFO allocation קודם; רק עודף (unallocated) מטופל כקרדיט/עמלה לפי בחירת משתמש.
  const forceCreditPayment = false;

  // Load ALL open orders for FIFO allocation — no week-date filter.
  // The client-side FIFO engine also operates on the full order list (no date window),
  // so the server must be consistent. Filtering by weekDateWhere here was the root cause
  // of "אין יעד להקצאה לסכום הדולר" when the open order's orderDate fell outside the
  // AH-week window even though the UI clearly showed it as having open debt.
  const payCountry = payCountryEarly;
  const orders = intakeOrdersResult.orders;
  // B: save/preview/reset/apply-credit use effective remaining → collectible.
  const bases = toPaymentIntakeBases(orders);

  const prioritized =
    forceCreditPayment
      ? new Set<string>()
      : form.includedOrderIds === null
        ? null
        : new Set((form.includedOrderIds ?? []).filter(Boolean));

  const totalIlsEntered = totals.totalIls;
  const totalIlsDec =
    totalIlsEntered > 0 ? new Prisma.Decimal(totalIlsEntered.toFixed(4)) : null;

  let allocationEntries: [string, number][] = [];
  let unallocatedUsd = 0;
  /** עודף שהמשתמש בחר להעביר לעמלות/הפרשי התאמה — ללא הקצאה נוספת */
  let surplusFeeUsd = 0;
  /** Matching Engine — מצב אמצעים לשמירה ב-DB (דו-מטבעי) */
  let matchingResult: DualCurrencyMatchingResult | null = null;
  let matchingDbLines: Array<{
    id: string;
    orderId: string;
    paymentMethod: string;
    amount: Prisma.Decimal;
    currency: string;
    paidAmount: Prisma.Decimal;
    remainingAmount: Prisma.Decimal | null;
  }> = [];
  /** האם Matching רץ על מועמדים עם חלוקת אמצעים */
  let usedMethodMatching = false;
  /** סכום יתרות אמצעים פתוחים אחרי Matching/seed — לזיהוי הודעת שגיאה מדויקת */
  let openMethodRemainingUsd = 0;
  /** ויתור על עודף → הוספה לעמלות (PaymentAdjustmentFee) — בלי שינוי Order.commissionUsd */
  let forfeitToCommissionUsd = 0;
  let forfeitCommissionOrderId: string | null = null;
  const surplusToCommission = form.surplusDisposition === "commission";
  const surplusForfeit = form.surplusDisposition === "forfeit";
  const noOpenDebtCreditIntake =
    customerOpenDebtUsd <= ALLOC_EPS &&
    totals.totalUsd > ALLOC_EPS &&
    !surplusToCommission &&
    !surplusForfeit;
  const surplusAsCredit =
    form.saveSurplusAsCredit ||
    form.surplusDisposition === "credit" ||
    noOpenDebtCreditIntake;
  if (surplusAsCredit && (surplusToCommission || surplusForfeit)) {
    return {
      ok: false,
      error: "לא ניתן לשמור את אותו עודף גם כיתרת זכות וגם כעמלה",
    };
  }
  const deferSurplus = false;
  let deferredSurplusUsd = 0;

  const resolveFeeTargetOrderId = (fallbackNewestOrderId: string | null): string | null =>
    resolveSurplusFeeTargetOrderId({
      allocationOrderIds: allocationEntries.map(([id]) => id),
      includedOrderIds: form.includedOrderIds ?? null,
      intakeOrderIdsOldestFirst: intakeOrdersResult.orders.map((o) => o.id),
      fallbackNewestOrderId,
    });

  if (totals.totalUsd > ALLOC_EPS) {
    if (forceCreditPayment) {
      unallocatedUsd = totals.totalUsd;
      allocationEntries = [];
      logPaymentAllocationPreSave({
        source: "payment-save-server",
        customerId: cid,
        customerLoaded: true,
        ordersCount: orders.length,
        paymentAmountUsd: totals.totalUsd,
        selectedOrderIds: form.includedOrderIds ?? null,
        weekCode: weekCode,
        bases,
        prioritizedOrderIds: prioritized,
        forceCustomerCreditPayment: true,
      });
    } else {
      // ── Matching Engine: מקור אמת יחיד להקצאה לפי אמצעי תשלום ──
      const selectedIds =
        form.includedOrderIds == null
          ? null
          : new Set((form.includedOrderIds ?? []).filter(Boolean));
      const candidateOrders = intakeOrdersResult.orders.filter(
        (o) =>
          o.breakdown.length > 0 &&
          Number(o.dbRemainingUsd) > ALLOC_EPS &&
          (selectedIds == null || selectedIds.has(o.id)),
      );
      const candidateIds = candidateOrders.map((o) => o.id);

      if (candidateIds.length > 0) {
        usedMethodMatching = true;
        const candidateIdSet = new Set(candidateIds);
        const dbLinesRaw = saveMatchingLines.filter((line) => candidateIdSet.has(line.orderId));
        let dbLines = dbLinesRaw;
        if (existingCapture) {
          const otherPays = await prisma.payment.findMany({
            where: {
              customerId: cid,
              countryCode: payCountry,
              orderId: { not: null },
              status: "ACTIVE",
              amountUsd: { not: null },
              businessType: { not: "CUSTOMER_CREDIT" },
              paymentNumber: { not: existingCapture.paymentNumber },
            },
            select: { orderId: true, amountUsd: true },
          });
          const paidByOrder = new Map<string, number>();
          for (const payment of otherPays) {
            if (!payment.orderId) continue;
            paidByOrder.set(
              payment.orderId,
              roundMoney2((paidByOrder.get(payment.orderId) ?? 0) + Number(payment.amountUsd ?? 0)),
            );
          }
          dbLines = dbLinesRaw.map((line) => {
            const amount = Number(line.amount.toString());
            const paid = Math.min(amount, paidByOrder.get(line.orderId) ?? 0);
            return {
              ...line,
              paidAmount: new Prisma.Decimal(paid.toFixed(4)),
              remainingAmount: new Prisma.Decimal(Math.max(0, roundMoney2(amount - paid)).toFixed(4)),
            };
          });
        }
        const orderRate = new Map(
          candidateOrders.map((o) => {
            const r = Number((o.rate || "").replace(",", "."));
            return [o.id, r > 0 ? r : rateN] as const;
          }),
        );
        const orderUsdByOrderId = new Map(
          candidateOrders.map((o) => [o.id, Number(o.totalAmountUsd) || 0] as const),
        );
        let balances = dbLines.map((line) =>
          methodBalanceFromBreakdownRow({
            breakdownId: line.id,
            orderId: line.orderId,
            paymentMethod: line.paymentMethod,
            amount: Number(line.amount.toString()),
            currency: line.currency,
            paidAmount: Number(line.paidAmount?.toString?.() ?? line.paidAmount ?? 0),
            remainingAmount:
              line.remainingAmount != null ? Number(line.remainingAmount.toString()) : null,
          }),
        );

        // Seed מ־PaymentMethodAllocation כש־paid עדיין 0 (לפני Matching Engine) — לפי מטבע
        const seededPaidSum = balances.reduce((s, b) => s + b.paid, 0);
        if (seededPaidSum <= ALLOC_EPS) {
          const priorPays = await prisma.payment.findMany({
            where: {
              customerId: cid,
              countryCode: payCountry,
              orderId: { not: null },
              status: "ACTIVE",
              amountUsd: { not: null },
              businessType: { not: "CUSTOMER_CREDIT" },
              ...(existingCapture ? { paymentNumber: { not: existingCapture.paymentNumber } } : {}),
            },
            select: {
              id: true,
              orderId: true,
              amountUsd: true,
              paymentMethod: true,
              usdPaymentMethod: true,
            },
          });
          const paidByOrderKey = new Map<string, Map<string, number>>();
          for (const p of priorPays) {
            if (!p.orderId) continue;
            const bucket = paymentMethodBucketKey(p.usdPaymentMethod ?? p.paymentMethod);
            // יתרת ההזמנה היא סכום שורות התשלום שלה, לא סכום הקליטה המלא על השורה הראשית
            const appliedUsd = Number(p.amountUsd?.toString?.() ?? p.amountUsd ?? 0);
            if (!Number.isFinite(appliedUsd) || appliedUsd <= 0) continue;
            let m = paidByOrderKey.get(p.orderId);
            if (!m) {
              m = new Map();
              paidByOrderKey.set(p.orderId, m);
            }
            const key = `USD:${bucket}`;
            m.set(key, roundMoney2((m.get(key) ?? 0) + appliedUsd));
          }
          if (paidByOrderKey.size > 0) {
            for (const bal of balances) {
              const paid = paidByOrderKey.get(bal.orderId)?.get(`${bal.currency}:${bal.bucket}`) ?? 0;
              if (paid <= ALLOC_EPS) continue;
              bal.paid = paid;
              bal.remaining = roundMoney2(Math.max(0, bal.planned - paid));
              bal.status =
                bal.remaining <= ALLOC_EPS ? "paid" : paid > ALLOC_EPS ? "partial" : "open";
            }
          }
        }

        if (pendingAutoAdjustChanges.length > 0) {
          const patchByOrder = new Map(
            pendingAutoAdjustChanges.map((change) => [change.orderId, change.afterBreakdown]),
          );
          const paidByOrderMethod = new Map<string, number>();
          for (const bal of balances) {
            paidByOrderMethod.set(`${bal.orderId}::${bal.currency}::${bal.bucket}`, bal.paid);
          }
          const rebuilt: typeof balances = [];
          const seen = new Set<string>();
          for (const bal of balances) {
            const patch = patchByOrder.get(bal.orderId);
            if (!patch) {
              rebuilt.push(bal);
              continue;
            }
            if (seen.has(bal.orderId)) continue;
            seen.add(bal.orderId);
            for (const line of patch) {
              const amount = Number(line.amount) || 0;
              const currency = line.currency === "ILS" ? "ILS" : "USD";
              const bucket = paymentMethodBucketKey(line.paymentMethod);
              const paid = paidByOrderMethod.get(`${bal.orderId}::${currency}::${bucket}`) ?? 0;
              rebuilt.push(
                methodBalanceFromBreakdownRow({
                  breakdownId: `auto-adjust:${bal.orderId}:${line.paymentMethod}:${currency}`,
                  orderId: bal.orderId,
                  paymentMethod: line.paymentMethod,
                  amount,
                  currency,
                  paidAmount: paid,
                  remainingAmount: Math.max(0, amount - paid),
                }),
              );
            }
          }
          balances = rebuilt;
        }

        openMethodRemainingUsd = roundMoney2(
          balances
            .filter((b) => b.currency === "USD" && b.remaining > ALLOC_EPS)
            .reduce((s, b) => s + b.remaining, 0),
        );

        const orderDateById = new Map(candidateOrders.map((order) => [order.id, order.dateYmd ?? ""] as const));
        const orderIdsOldestFirst = [...candidateIds].sort((a, b) =>
          (orderDateById.get(a) ?? "").localeCompare(orderDateById.get(b) ?? ""),
        );
        matchingDbLines = dbLines.map((line) => ({
          id: line.id,
          orderId: line.orderId,
          paymentMethod: line.paymentMethod,
          amount: line.amount instanceof Prisma.Decimal ? line.amount : new Prisma.Decimal(Number(line.amount).toFixed(4)),
          currency: line.currency,
          paidAmount:
            line.paidAmount instanceof Prisma.Decimal
              ? line.paidAmount
              : new Prisma.Decimal(Number(line.paidAmount ?? 0).toFixed(4)),
          remainingAmount:
            line.remainingAmount == null
              ? null
              : line.remainingAmount instanceof Prisma.Decimal
                ? line.remainingAmount
                : new Prisma.Decimal(Number(line.remainingAmount).toFixed(4)),
        }));

        matchingResult = applyDualCurrencyMatching({
          balances,
          enteredByBucket: enteredMethods,
          orderIdsOldestFirst,
          rateByOrderId: orderRate,
          vatModeByBucket,
          orderUsdByOrderId,
          // אין העברת חוב בין אמצעים בזמן קליטה
          debtTransfers: null,
        });
        allocationEntries = [...matchingResult.amountUsdByOrderId.entries()]
          .filter(([, amountUsd]) => amountUsd > ALLOC_EPS)
          .map(([orderId, amountUsd]) => [orderId, amountUsd] as [string, number]);
        unallocatedUsd = matchingResult.surplusUsd;
        if (matchingResult.surplusIls > ALLOC_EPS && rateN > 0) {
          unallocatedUsd = roundMoney2(unallocatedUsd + matchingResult.surplusIls / rateN);
        }

        logPaymentAllocationPreSave({
          source: "payment-save-matching-engine",
          customerId: cid,
          customerLoaded: true,
          ordersCount: orders.length,
          paymentAmountUsd: totals.totalUsd,
          selectedOrderIds: form.includedOrderIds ?? null,
          weekCode: weekCode,
          bases,
          prioritizedOrderIds: prioritized,
          forceCustomerCreditPayment: false,
        });

        /**
         * Matching ריק + חוב Ledger פתוח + אין יתרת אמצעי פתוחה
         * (snapshot ישן/לא מסונכרן) → FIFO לפי Ledger.
         * אם יש יתרת אמצעי פתוחה והתשלום לא פגע בה — זו אי-התאמת אמצעי, לא "כבר שולם".
         */
        if (allocationEntries.length === 0) {
          const ledgerOpenUsd = roundMoney2(
            bases.reduce((s, b) => s + paymentIntakeOrderRemainingUsd(b), 0),
          );
          if (ledgerOpenUsd > ALLOC_EPS && openMethodRemainingUsd <= ALLOC_EPS) {
            usedMethodMatching = false;
            matchingResult = null;
            const fifoDiag = logPaymentAllocationPreSave({
              source: "payment-save-server",
              customerId: cid,
              customerLoaded: true,
              ordersCount: orders.length,
              paymentAmountUsd: totals.totalUsd,
              selectedOrderIds: form.includedOrderIds ?? null,
              weekCode: weekCode,
              bases,
              prioritizedOrderIds: prioritized,
              forceCustomerCreditPayment: false,
            });
            unallocatedUsd = fifoDiag.unallocatedUsd;
            allocationEntries = fifoDiag.allocationTargets.map(
              (t) => [t.orderId, t.amountUsd] as [string, number],
            );
          }
        }
      } else {
        // מסמכים ללא תכנון אמצעים — FIFO הזמנות קלאסי
        const allocDiag = logPaymentAllocationPreSave({
          source: "payment-save-server",
          customerId: cid,
          customerLoaded: true,
          ordersCount: orders.length,
          paymentAmountUsd: totals.totalUsd,
          selectedOrderIds: form.includedOrderIds ?? null,
          weekCode: weekCode,
          bases,
          prioritizedOrderIds: prioritized,
          forceCustomerCreditPayment: false,
        });
        unallocatedUsd = allocDiag.unallocatedUsd;
        allocationEntries = allocDiag.allocationTargets.map(
          (t) => [t.orderId, t.amountUsd] as [string, number],
        );
      }
    }

    /**
     * A) הקצאה לחוב לקוח SSOT — חייבת הזמנות פתוחות.
     * B) עודף → יתרת זכות / עמלות — לא דורש הזמנה פתוחה נוספת.
     */
    {
      const debtToClose = roundMoney2(Math.min(customerOpenDebtUsd, totals.totalUsd));
      let allocatedSum = roundMoney2(
        allocationEntries.reduce((sum, [, amountUsd]) => sum + amountUsd, 0),
      );
      const debtShortfall = roundMoney2(debtToClose - allocatedSum);
      if (debtShortfall > ALLOC_EPS) {
        const fifoDiag = logPaymentAllocationPreSave({
          source: "payment-save-server-ssot-debt",
          customerId: cid,
          customerLoaded: true,
          ordersCount: orders.length,
          paymentAmountUsd: debtShortfall,
          selectedOrderIds: form.includedOrderIds ?? null,
          weekCode: weekCode,
          bases,
          prioritizedOrderIds: prioritized,
          forceCustomerCreditPayment: false,
        });
        for (const target of fifoDiag.allocationTargets) {
          const idx = allocationEntries.findIndex(([orderId]) => orderId === target.orderId);
          if (idx >= 0) {
            allocationEntries[idx] = [
              target.orderId,
              roundMoney2(allocationEntries[idx]![1] + target.amountUsd),
            ];
          } else {
            allocationEntries.push([target.orderId, target.amountUsd]);
          }
        }
      }

      if (surplusAsCredit || surplusToCommission || surplusForfeit || deferSurplus) {
        const aligned = alignAllocationToCustomerDebtSurplus({
          allocationEntries,
          customerOpenDebtUsd,
          paymentUsd: totals.totalUsd,
        });
        allocationEntries = aligned.allocationEntries;
        unallocatedUsd = aligned.unallocatedUsd;
      } else {
        const allocatedAfter = roundMoney2(
          allocationEntries.reduce((sum, [, amountUsd]) => sum + amountUsd, 0),
        );
        unallocatedUsd = roundMoney2(Math.max(0, totals.totalUsd - allocatedAfter));
      }
    }

    const orderRateGate = paymentIntakeOrderRateGate({
      paymentRate: rateN,
      orders: intakeOrdersResult.orders.map((order) => ({
        id: order.id,
        orderNumber: order.orderNumber,
        rate: order.rate,
      })),
      allocatedOrderIds: allocatedOrderIdsForRateCheck(
        allocationEntries.map(([orderId, amountUsd]) => ({ orderId, amountUsd })),
      ),
      hasIlsPayment: paymentLinesHaveIlsAmount(form.payments ?? []),
    });
    if (!orderRateGate.ok) return { ok: false, error: orderRateGate.error };

    // יתרת זכות/עמלה על עודף מותרת בלי הזמנה רק כשאין חוב פתוח שדורש הקצאה.
    // כשיש חוב + עודף: חייבות להיות שורות הקצאה לחוב; העודף ב-unallocated בנפרד.
    if (allocationEntries.length === 0 && customerOpenDebtUsd <= ALLOC_EPS) {
      unallocatedUsd = roundMoney2(Math.max(unallocatedUsd, totals.totalUsd));
    }
    const canSaveWithoutAllocTarget = canSaveSurplusWithoutOrderAllocation({
      surplusAsCredit,
      surplusToCommission,
      surplusForfeit,
      unallocatedUsd,
      customerOpenDebtUsd,
    });
    const canSaveCreditWithoutOrders =
      surplusAsCredit && customerOpenDebtUsd <= ALLOC_EPS && unallocatedUsd > ALLOC_EPS;
    if (allocationEntries.length === 0 && !canSaveWithoutAllocTarget && !canSaveCreditWithoutOrders) {
      const ledgerOpenUsd = roundMoney2(
        bases.reduce((s, b) => s + paymentIntakeOrderRemainingUsd(b), 0),
      );
      console.error("[payment-save] Matching/FIFO returned no allocation targets", {
        customerId: cid,
        ordersCount: orders.length,
        basesCount: bases.length,
        paymentAmountUsd: totals.totalUsd,
        customerOpenDebtUsd,
        unallocatedUsd,
        surplusAsCredit,
        surplusToCommission,
        weekCode,
        includedOrderIds: form.includedOrderIds,
        prioritized: prioritized ? [...prioritized] : null,
        ledgerOpenUsd,
        openMethodRemainingUsd,
        usedMethodMatching,
        matchingSurplusUsd: matchingResult?.surplusUsd ?? null,
      });
      if (ledgerOpenUsd > ALLOC_EPS || customerOpenDebtUsd > ALLOC_EPS) {
        return {
          ok: false,
          error:
            openMethodRemainingUsd > ALLOC_EPS
              ? "קיימת יתרת חוב פתוחה, אך לא באמצעי התשלום שנבחר. יש לשלם לפי האמצעי המתוכנן, או לעדכן את האמצעים במסך «אמצעי תשלום מתוכננים» לפני הקליטה."
              : "קיימת יתרת חוב פתוחה בהזמנה, אך לא ניתן להקצות את התשלום לאמצעי המתוכננים. רעננו את המסך או בדקו את חלוקת האמצעים בהזמנה.",
        };
      }
      return {
        ok: false,
        error: "לא נמצאו הזמנות עם יתרת חוב פתוחה — ייתכן שהמסמך כבר שולם במלואו",
      };
    }
    if (
      unallocatedUsd > ALLOC_EPS &&
      !surplusAsCredit &&
      !surplusToCommission &&
      !surplusForfeit &&
      !deferSurplus &&
      !form.applyCustomerBalanceReset &&
      !form.applyCustomerBalanceResetFromCredit
    ) {
      return {
        ok: false,
        error: `התשלום גבוה מהחוב ב-$${unallocatedUsd.toFixed(2)} — בחרו «יתרת זכות», «הכנסה נוספת» או «ויתור על העודף»`,
      };
    }
    if (deferSurplus && unallocatedUsd > ALLOC_EPS) {
      deferredSurplusUsd = roundMoney2(unallocatedUsd);
    }

    /**
     * עודף:
     * commission → PaymentAdjustmentFee
     * forfeit → הוספה לעמלת ההזמנה (ExistingFees + Waived)
     * credit → יתרת זכות
     */
    if (!deferSurplus && surplusToCommission && unallocatedUsd > ALLOC_EPS) {
      surplusFeeUsd = roundMoney2(unallocatedUsd);
      unallocatedUsd = 0;
    } else if (!deferSurplus && surplusForfeit && unallocatedUsd > ALLOC_EPS) {
      forfeitToCommissionUsd = roundMoney2(unallocatedUsd);
      unallocatedUsd = 0;
    }
  } else if (!resetOnly) {
    return { ok: false, error: PAYMENT_INTAKE_AMOUNT_ERROR };
  }

  const { usdMethod, ilsMethod, primaryMethod: payMethodDb } = summarizeDualMethods(form.payments ?? []);
  const lineNotes = collectLineNotes(form.payments ?? []);

  const finalUse = new Prisma.Decimal(String(rateN)).toDecimalPlaces(6, 4);
  const finalGlobal = new Prisma.Decimal(fin.finalDollarRate);
  logFinanceSaveTarget("payment-updated-save", "Payment", {
    rateFromForm: finalUse.toString(),
    globalFinal: finalGlobal.toString(),
  });
  const vatRate = prismaVatRatePercent();

  /**
   * "אחוז עמלה" — תוספת חדשה. תיעוד ברגע הקליטה: 0..100 (Decimal(7,4)).
   * ערך לא תקין/מחוץ לטווח → 0. אינו משפיע על amountUsd / יתרה / הקצאה.
   */
  let commissionPctDec = new Prisma.Decimal(0);
  if (form.commissionPercent != null) {
    const raw = String(form.commissionPercent).trim().replace(",", ".");
    if (raw !== "") {
      const n = Number(raw);
      if (Number.isFinite(n) && n >= 0 && n <= 100) {
        commissionPctDec = new Prisma.Decimal(n.toString()).toDecimalPlaces(4, 4);
      }
    }
  }

  const breakdownLines = form.payments.map((p, i) => {
    const n = normalizePaymentLine(p);
    const c = calculatePaymentLine(n, rateN, VAT_RATE);
    const parts: string[] = [`#${i + 1}`];
    const usdMethod = n.usdPaymentMethod ?? n.paymentMethod ?? "CASH";
    const ilsMethod = n.ilsPaymentMethod ?? n.paymentMethod ?? "CASH";
    if (c.usd.hasAmount) {
      parts.push(
        `USD $${c.usd.finalAmount.toFixed(2)} · ${usdMethod}`,
        `usdBase=$${c.usd.baseAmount.toFixed(2)} usdVat=$${c.usd.vatAmount.toFixed(2)}`,
      );
    }
    if (c.finalIls > 0) {
      parts.push(
        `ILS ₪${c.finalIls.toFixed(2)} · ${ilsMethod}`,
        `ilsBase=₪${c.ils.baseAmount.toFixed(2)} ilsVat=₪${c.ils.vatAmount.toFixed(2)}`,
        `ilsToUsd=$${c.convertedIlsUsd.toFixed(2)} @ ${rateN.toFixed(4)}`,
      );
    }
    const noteT = (n.note ?? n.usdNote ?? n.ilsNote ?? "").trim();
    if (noteT) parts.push(`note=${noteT}`);
    parts.push(`vatMode=${effectiveVatModeForLine(n)}`);
    return parts.join(" | ");
  });
  const structuredMethodAllocations = form.payments.flatMap((raw) => {
    const line = normalizePaymentLine(raw);
    const calc = calculatePaymentLine(line, rateN, VAT_RATE);
    const rows: Array<{
      method: string;
      currency: "USD" | "ILS";
      sourceAmount: Prisma.Decimal;
      amountUsd: Prisma.Decimal;
    }> = [];
    if (calc.usd.hasAmount) {
      rows.push({
        method: String(mapMethodToPrismaFromLine(line.usdPaymentMethod ?? line.paymentMethod)),
        currency: "USD",
        sourceAmount: new Prisma.Decimal(calc.usd.finalAmount.toFixed(4)),
        amountUsd: new Prisma.Decimal(calc.usd.finalAmount.toFixed(4)),
      });
    }
    if (calc.finalIls > ALLOC_EPS) {
      rows.push({
        method: String(mapMethodToPrismaFromLine(line.ilsPaymentMethod ?? line.paymentMethod)),
        currency: "ILS",
        sourceAmount: new Prisma.Decimal(calc.finalIls.toFixed(4)),
        amountUsd: new Prisma.Decimal(calc.convertedIlsUsd.toFixed(4)),
      });
    }
    return rows;
  });

  const commissionPctLine =
    commissionPctDec.gt(0) ? `אחוז עמלה כללי: ${commissionPctDec.toFixed(2)}%` : null;

  const combinedNotes = [
    "קליטת תשלום מעודכן (דו-מטבעי)",
    lineNotes ? `הערה: ${lineNotes}` : null,
    `totalPaymentUsd: $${totals.totalUsd.toFixed(2)}`,
    surplusFeeUsd > ALLOC_EPS
      ? `${PAYMENT_SURPLUS_TO_COMMISSION_LEDGER_LABEL}: $${surplusFeeUsd.toFixed(2)}`
      : null,
    forfeitToCommissionUsd > ALLOC_EPS
      ? `ויתור על עודף → עמלה: $${forfeitToCommissionUsd.toFixed(2)}`
      : null,
    `סה״כ דולר: $${totals.totalUsd.toFixed(2)} · סה״כ שקל: ₪${totals.totalIls.toFixed(2)} · שער: ${finalUse.toFixed(4)} (גלובלי ${finalGlobal.toFixed(4)})`,
    `בסיס: ${base.toFixed(4)} · עמלה: ${fee.toFixed(4)}`,
    commissionPctLine,
    ...breakdownLines,
    "נסגר אוטומטית לפי סדר הזמנות מהישן לחדש",
  ]
    .filter(Boolean)
    .join("\n");

  const firstOrderId = allocationEntries[0]?.[0] ?? null;
  const payWorkCountry = payCountry;
  void firstOrderId;
  const allocated = existingCapture
    ? { code: existingCapture.paymentCode, paymentNumber: existingCapture.paymentNumber }
    : await allocateNextPaymentCapture(payWorkCountry);
  const primaryCode = allocated.code;
  let savedCount = 0;

  const BALANCE_EPS = new Prisma.Decimal("0.01");
  let primaryPaymentId: string | null = null;

  /** רישומי Audit — נאספים בתוך ה-transaction */
  const pendingAudits: Prisma.AuditLogCreateManyInput[] = [];

  const allocOrderIds = [...new Set(allocationEntries.map(([id]) => id))];
  const allocOrderSelect = {
    id: true,
    orderNumber: true,
    paymentMethod: true,
    countryCode: true,
    paymentBreakdown: { select: { paymentMethod: true } },
  } as const;
  const [closureBefore, allocOrders] = await Promise.all([
    allocOrderIds.length > 0 ? loadOrderClosureSnapshot(allocOrderIds) : Promise.resolve([]),
    allocOrderIds.length > 0
      ? prisma.order.findMany({
          where: { id: { in: allocOrderIds }, customerId: cid, deletedAt: null, countryCode: payWorkCountry },
          select: allocOrderSelect,
        })
      : Promise.resolve([]),
  ]);
  const allocOrdersById = new Map(allocOrders.map((o) => [o.id, o] as const));
  for (const id of allocOrderIds) {
    const order = allocOrdersById.get(id);
    if (!order) return { ok: false, error: "לא ניתן להקצות תשלום להזמנה במדינה אחרת" };
    assertSameCountryAllocation(payWorkCountry, order.countryCode);
  }

  const feeTargetOrderIdCandidate =
    surplusFeeUsd > ALLOC_EPS || forfeitToCommissionUsd > ALLOC_EPS
      ? resolveFeeTargetOrderId(
          (
            await prisma.order.findFirst({
              where: { customerId: cid, deletedAt: null, countryCode: payWorkCountry },
              orderBy: { createdAt: "desc" },
              select: { id: true },
            })
          )?.id ?? null,
        )
      : null;
  if (forfeitToCommissionUsd > ALLOC_EPS) {
    forfeitCommissionOrderId = feeTargetOrderIdCandidate;
  }

  const feeTargetOrderPrefetch =
    feeTargetOrderIdCandidate
      ? await prisma.order.findFirst({
          where: { id: feeTargetOrderIdCandidate, customerId: cid, deletedAt: null },
          select: {
            id: true,
            orderNumber: true,
            amountUsd: true,
            commissionUsd: true,
            totalUsd: true,
          },
        })
      : null;

  const forfeitOrderPrefetch =
    forfeitCommissionOrderId && forfeitToCommissionUsd > ALLOC_EPS ? feeTargetOrderPrefetch : null;

  const commissionResetIds = (form.commissionResetOrderIds ?? []).map((x) => x.trim()).filter(Boolean);
  const commissionResetOrdersPrefetch =
    commissionResetIds.length > 0
      ? await prisma.order.findMany({
          where: { id: { in: commissionResetIds }, customerId: cid, deletedAt: null, countryCode: payWorkCountry },
          select: { id: true, orderNumber: true, amountUsd: true, commissionUsd: true, totalUsd: true },
        })
      : [];
  const paidByCommissionResetOrder = new Map<string, Prisma.Decimal>();
  if (commissionResetOrdersPrefetch.length > 0) {
    const resetPaidAgg = await prisma.payment.groupBy({
      by: ["orderId"],
      where: {
        orderId: { in: commissionResetOrdersPrefetch.map((o) => o.id) },
        amountUsd: { not: null },
        ...activePaidPaymentWhere,
      },
      _sum: { amountUsd: true },
    });
    for (const s of resetPaidAgg) {
      if (s.orderId) paidByCommissionResetOrder.set(s.orderId, s._sum.amountUsd ?? new Prisma.Decimal(0));
    }
  }

  let balanceResetAudits: Prisma.AuditLogCreateManyInput[] = [];

  const creditPoolUsd = prefetchedCreditPoolUsd;
  const creditAvailableUsd = new Prisma.Decimal(Math.max(0, creditPoolUsd).toFixed(2));

  if (form.applyCustomerBalanceReset && form.applyCustomerBalanceResetFromCredit) {
    return { ok: false, error: "לא ניתן לשלב שני סוגי איפוס יתרה" };
  }
  if (form.applyCustomerBalanceResetFromCredit && !isAdminUser(me)) {
    return { ok: false, error: "אין הרשאת מנהל לאיפוס יתרה" };
  }

  try {
    await prisma.$transaction(async (tx) => {
      if (existingCapture) {
        await removeCaptureForReplacement(tx, existingCapture);
      }
      if (pendingAutoAdjustChanges.length > 0) {
        for (const affected of pendingAutoAdjustChanges) {
          const rows = affected.afterBreakdown.map((line) => ({
            paymentMethod: line.paymentMethod,
            amount: new Prisma.Decimal(line.amount).toDecimalPlaces(4, 4),
            currency: line.currency,
          }));
          await tx.order.update({
            where: { id: affected.orderId },
            data: { paymentMethod: paymentMethodForBreakdown(affected.afterBreakdown) || null },
          });
          await writeOrderBreakdownInTx(tx, affected.orderId, rows, {
            userId: me.id,
            intakeWeekCode: weekCode,
          });
          await tx.auditLog.create({
            data: {
              userId: me.id,
              actionType: "ORDER_PAYMENT_METHOD_ADJUSTED",
              entityType: "Order",
              entityId: affected.orderId,
              metadata: {
                orderId: affected.orderId,
                orderNumber: affected.orderNumber,
                fromPaymentMethod: affected.fromMethod,
                toPaymentMethod: affected.toMethod,
                movedUsd: affected.moveUsd.toFixed(2),
                reasonCode: "CUSTOMER_REQUEST",
                reasonText: "התאמת אמצעי תשלום יחד עם קליטת תשלום יתר",
                beforeAllocation: affected.beforeBreakdown,
                afterAllocation: affected.afterBreakdown,
                atomicWithPayment: true,
              } as Prisma.InputJsonValue,
            },
          });
        }
      }

      let allocIndex = 0;
      if (allocationEntries.length === 0 && surplusAsCredit && unallocatedUsd > ALLOC_EPS) {
        const receiptUsd = new Prisma.Decimal(totals.totalUsd.toFixed(4));
        const receiptTotals = usdSliceIls(receiptUsd, {
          baseDollarRate: base,
          dollarFee: fee,
          finalDollarRate: finalUse,
          vatRate,
        });
        const createdReceipt = await tx.payment.create({
          data: {
            countryCode: payWorkCountry,
            paymentCode: primaryCode,
            paymentNumber: allocated.paymentNumber,
            orderId: null,
            customerId: cid,
            weekCode,
            paymentDate,
            intakeDate,
            paymentPlace: null,
            currency: totalIlsDec && totalIlsEntered > ALLOC_EPS ? "MIXED" : "USD",
            amountUsd: receiptUsd,
            amountIls: totalIlsDec,
            sourceCurrency: totalIlsDec && totalIlsEntered > ALLOC_EPS ? "MIXED" : "USD",
            sourceAmount:
              totalIlsDec && totalIlsEntered > ALLOC_EPS ? totalIlsDec : receiptUsd,
            exchangeRate: finalUse,
            vatRate,
            commissionPercent: commissionPctDec,
            amountWithoutVat: totalIlsDec ?? receiptTotals.totalIlsWithoutVat,
            snapshotBaseDollarRate: receiptTotals.snapshotBaseDollarRate,
            snapshotDollarFee: receiptTotals.snapshotDollarFee,
            snapshotFinalDollarRate: receiptTotals.snapshotFinalDollarRate,
            totalIlsWithVat: totalIlsDec ?? receiptTotals.totalIlsWithVat,
            totalIlsWithoutVat: totalIlsDec ?? receiptTotals.totalIlsWithoutVat,
            vatAmount: totalIlsDec ? null : receiptTotals.vatAmount,
            manualDateChanged,
            paymentMethod: payMethodDb,
            usdPaymentMethod: usdMethod,
            ilsPaymentMethod: ilsMethod,
            usdNote: null,
            ilsNote: null,
            isPaid: true,
            notes: combinedNotes,
            createdById: me.id,
          },
        });
        primaryPaymentId = createdReceipt.id;
        savedCount += 1;
        allocIndex = 1;
      }
      for (const [orderId, allocUsd] of allocationEntries) {
        const amt = new Prisma.Decimal(allocUsd.toFixed(4));
        if (amt.lte(0)) continue;

        const order = allocOrdersById.get(orderId);
        if (!order) throw new Error("הזמנה לא נמצאה או שאינה של הלקוח");

        const totalsRow = usdSliceIls(amt, {
          baseDollarRate: base,
          dollarFee: fee,
          finalDollarRate: finalUse,
          vatRate,
        });

        const code = allocIndex === 0 ? primaryCode : null;
        const isPrimary = allocIndex === 0;
        const ilsOnRow = isPrimary ? totalIlsDec : null;

        const created = await tx.payment.create({
          data: {
            countryCode: payWorkCountry,
            paymentCode: code,
            paymentNumber: allocated.paymentNumber,
            orderId,
            customerId: cid,
            weekCode,
            paymentDate,
            intakeDate,
            paymentPlace: null,
            currency: ilsOnRow && totalIlsEntered > ALLOC_EPS ? "MIXED" : "USD",
            amountUsd: amt,
            amountIls: ilsOnRow,
            sourceCurrency: ilsOnRow && totalIlsEntered > ALLOC_EPS ? "MIXED" : "USD",
            sourceAmount:
              ilsOnRow && totalIlsEntered > ALLOC_EPS
                ? ilsOnRow
                : isPrimary
                  ? new Prisma.Decimal(totals.totalUsd.toFixed(4))
                  : amt,
            exchangeRate: finalUse,
            vatRate,
            commissionPercent: commissionPctDec,
            amountWithoutVat: ilsOnRow ? ilsOnRow : totalsRow.totalIlsWithoutVat,
            snapshotBaseDollarRate: totalsRow.snapshotBaseDollarRate,
            snapshotDollarFee: totalsRow.snapshotDollarFee,
            snapshotFinalDollarRate: totalsRow.snapshotFinalDollarRate,
            totalIlsWithVat: ilsOnRow ?? totalsRow.totalIlsWithVat,
            totalIlsWithoutVat: ilsOnRow ?? totalsRow.totalIlsWithoutVat,
            vatAmount: ilsOnRow ? null : totalsRow.vatAmount,
            manualDateChanged,
            paymentMethod: payMethodDb,
            usdPaymentMethod: usdMethod,
            ilsPaymentMethod: ilsMethod,
            usdNote: null,
            ilsNote: null,
            isPaid: true,
            notes: combinedNotes,
            createdById: me.id,
          },
        });
        if (allocIndex === 0) primaryPaymentId = created.id;

        // אין תיעוד חריגת אמצעי תשלום — הקליטה שומרת את מה שהתקבל בפועל בלבד.

        allocIndex += 1;
        savedCount += 1;
      }

      if (
        surplusAsCredit &&
        !deferSurplus &&
        unallocatedUsd > ALLOC_EPS &&
        surplusFeeUsd <= ALLOC_EPS &&
        forfeitToCommissionUsd <= ALLOC_EPS &&
        !form.applyCustomerBalanceReset &&
        !form.applyCustomerBalanceResetFromCredit
      ) {
        const creditUsd = new Prisma.Decimal(unallocatedUsd.toFixed(4));
        const creditTotals = computeFromUsdAmount(creditUsd, {
          baseDollarRate: base,
          dollarFee: fee,
          finalDollarRate: finalUse,
          vatRate,
        });
        const excessByMethod = autoAdjustMethodAllocation
          .filter((row) => row.excessUsd > ALLOC_EPS)
          .map((row) => `${row.label} $${row.excessUsd.toFixed(2)}`)
          .join(" · ");
        const creditCash = customerCreditUsdCashPaymentFields();
        const creditNotes = [
          CUSTOMER_CREDIT_SURPLUS_NOTE_PREFIX,
          "תשלום יתר → יתרת זכות",
          `קשור לקליטה ${primaryCode}`,
          `עודף: $${unallocatedUsd.toFixed(2)} (≈ ₪${Number(creditTotals.totalIlsWithVat).toFixed(2)})`,
          customerCreditSourceReceiptNote({
            originalMethod: String(payMethodDb),
            originalUsdMethod: usdMethod ? String(usdMethod) : null,
            originalIlsMethod: ilsMethod ? String(ilsMethod) : null,
            excessByMethod: excessByMethod || null,
          }),
        ]
          .filter(Boolean)
          .join("\n");
        const createdCredit = await tx.payment.create({
          data: {
            countryCode: payWorkCountry,
            paymentCode: primaryPaymentId ? null : primaryCode,
            paymentNumber: allocated.paymentNumber,
            orderId: null,
            customerId: cid,
            weekCode,
            paymentDate,
            intakeDate,
            paymentPlace: null,
            currency: creditCash.currency,
            amountUsd: creditUsd,
            amountIls: creditCash.amountIls,
            sourceCurrency: creditCash.sourceCurrency,
            sourceAmount: creditUsd,
            exchangeRate: finalUse,
            vatRate,
            commissionPercent: commissionPctDec,
            amountWithoutVat: creditTotals.totalIlsWithoutVat,
            snapshotBaseDollarRate: creditTotals.snapshotBaseDollarRate,
            snapshotDollarFee: creditTotals.snapshotDollarFee,
            snapshotFinalDollarRate: creditTotals.snapshotFinalDollarRate,
            totalIlsWithVat: creditTotals.totalIlsWithVat,
            totalIlsWithoutVat: creditTotals.totalIlsWithoutVat,
            vatAmount: creditTotals.vatAmount,
            manualDateChanged,
            paymentMethod: creditCash.paymentMethod,
            usdPaymentMethod: creditCash.usdPaymentMethod,
            ilsPaymentMethod: creditCash.ilsPaymentMethod,
            usdNote: null,
            ilsNote: null,
            isPaid: true,
            businessType: "CUSTOMER_CREDIT",
            notes: creditNotes,
            createdById: me.id,
          },
        });
        if (!primaryPaymentId) primaryPaymentId = createdCredit.id;
        savedCount += 1;
      }

      if (surplusFeeUsd > ALLOC_EPS) {
        const allocatedOrderIds = allocationEntries.map(([id]) => id);
        type SurplusEntry = { dbMethod: string; label: string; surplusUsd: number };
        const computedSurplus = computePerMethodSurplus({
          orders: intakeOrdersForPlan,
          includedOrderIds: allocatedOrderIds,
          enteredByBucket: enteredMethodsUsdCompat,
          eps: ALLOC_EPS,
        });
        const computedTotal = roundMoney2(
          computedSurplus.reduce((sum, entry) => sum + entry.surplusUsd, 0),
        );
        const surplusEntries: SurplusEntry[] =
          computedSurplus.length > 0 && Math.abs(computedTotal - surplusFeeUsd) <= 0.05
            ? computedSurplus.map(({ dbMethod, label, surplusUsd }) => ({
                dbMethod,
                label,
                surplusUsd,
              }))
            : [
                {
                  dbMethod: String(payMethodDb),
                  label: PAYMENT_METHOD_LABELS[String(payMethodDb)] ?? String(payMethodDb),
                  surplusUsd: surplusFeeUsd,
                },
              ];

        // Source order/document — always attach to an order when possible (SSOT history)
        const sourceOrderId = feeTargetOrderPrefetch?.id ?? feeTargetOrderIdCandidate;
        const sourceOrder = sourceOrderId
          ? allocOrdersById.get(sourceOrderId) ??
            (feeTargetOrderPrefetch?.id === sourceOrderId
              ? { orderNumber: feeTargetOrderPrefetch.orderNumber }
              : null)
          : null;
        const sourceDocumentCode = sourceOrder?.orderNumber ?? primaryCode;

        if (!sourceOrderId) {
          throw new Error(
            "לא ניתן לרשום הוספה לעמלות ללא הזמנה מקושרת — בחרו הזמנה או ודאו שללקוח יש הזמנה",
          );
        }

        // Create ONE summary Payment row for the total surplus amount
        const feeUsd = new Prisma.Decimal(surplusFeeUsd.toFixed(4));
        const feeTotals = computeFromUsdAmount(feeUsd, {
          baseDollarRate: base,
          dollarFee: fee,
          finalDollarRate: finalUse,
          vatRate,
        });
        const methodSummary = surplusEntries.length > 1
          ? surplusEntries.map((e) => `${e.label} $${e.surplusUsd.toFixed(2)}`).join(" · ")
          : null;
        const feeNotes = [
          PAYMENT_ADJUSTMENT_FEE_NOTE_PREFIX,
          `קשור לקליטה ${primaryCode}`,
          sourceDocumentCode ? `מסמך מקור: ${sourceDocumentCode}` : null,
          `עודף: $${surplusFeeUsd.toFixed(2)}`,
          methodSummary ? `לפי אמצעי: ${methodSummary}` : null,
          PAYMENT_SURPLUS_TO_COMMISSION_LEDGER_LABEL,
        ]
          .filter(Boolean)
          .join("\n");
        const feePaymentCode = allocIndex === 0 ? primaryCode : null;
        const createdFeePayment = await tx.payment.create({
          data: {
            countryCode: payWorkCountry,
            paymentCode: feePaymentCode,
            paymentNumber: allocated.paymentNumber,
            orderId: null,
            customerId: cid,
            weekCode,
            paymentDate,
            intakeDate,
            paymentPlace: null,
            currency: "USD",
            amountUsd: feeUsd,
            amountIls: null,
            sourceCurrency: "USD",
            sourceAmount: feeUsd,
            exchangeRate: finalUse,
            vatRate,
            commissionPercent: commissionPctDec,
            amountWithoutVat: feeTotals.totalIlsWithoutVat,
            snapshotBaseDollarRate: feeTotals.snapshotBaseDollarRate,
            snapshotDollarFee: feeTotals.snapshotDollarFee,
            snapshotFinalDollarRate: feeTotals.snapshotFinalDollarRate,
            totalIlsWithVat: feeTotals.totalIlsWithVat,
            totalIlsWithoutVat: feeTotals.totalIlsWithoutVat,
            vatAmount: feeTotals.vatAmount,
            manualDateChanged,
            paymentMethod: payMethodDb,
            usdPaymentMethod: usdMethod,
            ilsPaymentMethod: ilsMethod,
            usdNote: null,
            ilsNote: null,
            isPaid: true,
            businessType: "ADJUSTMENT_FEE",
            notes: feeNotes,
            createdById: me.id,
          },
        });
        if (!primaryPaymentId) primaryPaymentId = createdFeePayment.id;
        savedCount += 1;

        // Create ONE PaymentAdjustmentFee per payment-method that has a surplus.
        // This provides full per-method auditability as requested.
        for (const entry of surplusEntries) {
          const entryUsd = new Prisma.Decimal(entry.surplusUsd.toFixed(4));
          const entryTotals = surplusEntries.length === 1
            ? feeTotals
            : computeFromUsdAmount(entryUsd, { baseDollarRate: base, dollarFee: fee, finalDollarRate: finalUse, vatRate }, { includeVat: includePaymentVat });

          const feeRow = await tx.paymentAdjustmentFee.create({
            data: buildPaymentAdjustmentFeeCreateData({
              customerId: cid,
              orderId: sourceOrderId,
              paymentId: createdFeePayment.id,
              paymentCaptureCode: primaryCode,
              sourceDocumentCode,
              paymentMethod: entry.dbMethod,
              amountUsd: entryUsd,
              amountIls: entryTotals.totalIlsWithVat,
              reason: "PAYMENT_SURPLUS",
              status: "OPEN",
              notes: `תוספת מתשלום יתר · אמצעי: ${entry.label} · בחירת משתמש: הוסף לעמלות · ${PAYMENT_OVERPAYMENT_TO_FEE_REASON}`,
              userChoice: "commission",
              createdById: me.id,
            }),
          });

          pendingAudits.push({
            userId: me.id,
            actionType: "PAYMENT_SURPLUS_TO_COMMISSION",
            entityType: "PaymentAdjustmentFee",
            entityId: feeRow.id,
            oldValue: Prisma.JsonNull,
            newValue: {
              amountUsd: entryUsd.toFixed(2),
              status: "OPEN",
              reason: "PAYMENT_SURPLUS",
              reasonCode: PAYMENT_OVERPAYMENT_TO_FEE_REASON,
              direction: "ADD",
            } as Prisma.InputJsonValue,
            metadata: {
              customerId: cid,
              paymentId: createdFeePayment.id,
              paymentCaptureCode: primaryCode,
              sourceDocumentCode,
              orderId: sourceOrderId,
              paymentMethod: entry.dbMethod,
              surplusUsd: entry.surplusUsd.toFixed(2),
              totalSurplusUsd: surplusFeeUsd.toFixed(2),
              perMethodCount: surplusEntries.length,
              userChoice: "commission",
              reasonCode: PAYMENT_OVERPAYMENT_TO_FEE_REASON,
              direction: "ADD",
              ledgerLabel: PAYMENT_SURPLUS_TO_COMMISSION_LEDGER_LABEL,
            } as Prisma.InputJsonValue,
          });
        }
      }

      // ויתור על עודף → תנועת עמלה (PaymentAdjustmentFee) בלבד — ללא שינוי Order.commissionUsd/totalUsd
      if (forfeitToCommissionUsd > ALLOC_EPS) {
        if (!forfeitOrderPrefetch) {
          throw new Error(
            "לא ניתן לרשום ויתור על עודף לעמלה ללא הזמנה מקושרת — בחרו הזמנה או ודאו שללקוח יש הזמנה",
          );
        }
        const forfeitOrder = forfeitOrderPrefetch;
        const waivedDec = new Prisma.Decimal(forfeitToCommissionUsd.toFixed(4));
        const feeTotals = computeFromUsdAmount(waivedDec, {
          baseDollarRate: base,
          dollarFee: fee,
          finalDollarRate: finalUse,
          vatRate,
        });
        const createdFeePayment = await tx.payment.create({
          data: {
            countryCode: payWorkCountry,
            paymentCode: null,
            paymentNumber: allocated.paymentNumber,
            orderId: null,
            customerId: cid,
            weekCode,
            paymentDate,
            intakeDate,
            paymentPlace: null,
            currency: "USD",
            amountUsd: waivedDec,
            amountIls: null,
            sourceCurrency: "USD",
            sourceAmount: waivedDec,
            exchangeRate: finalUse,
            vatRate,
            commissionPercent: commissionPctDec,
            amountWithoutVat: feeTotals.totalIlsWithoutVat,
            snapshotBaseDollarRate: feeTotals.snapshotBaseDollarRate,
            snapshotDollarFee: feeTotals.snapshotDollarFee,
            snapshotFinalDollarRate: feeTotals.snapshotFinalDollarRate,
            totalIlsWithVat: feeTotals.totalIlsWithVat,
            totalIlsWithoutVat: feeTotals.totalIlsWithoutVat,
            vatAmount: feeTotals.vatAmount,
            manualDateChanged,
            paymentMethod: payMethodDb,
            usdPaymentMethod: usdMethod,
            ilsPaymentMethod: ilsMethod,
            usdNote: null,
            ilsNote: null,
            isPaid: true,
            businessType: "ADJUSTMENT_FEE",
            notes: [
              PAYMENT_ADJUSTMENT_FEE_NOTE_PREFIX,
              `קשור לקליטה ${primaryCode}`,
              `מסמך מקור: ${forfeitOrder.orderNumber ?? primaryCode}`,
              `ויתור על עודף: $${forfeitToCommissionUsd.toFixed(2)}`,
              PAYMENT_OVERPAYMENT_TO_FEE_REASON,
            ].join("\n"),
            createdById: me.id,
          },
        });
        savedCount += 1;
        const feeRow = await tx.paymentAdjustmentFee.create({
          data: buildPaymentAdjustmentFeeCreateData({
            customerId: cid,
            orderId: forfeitOrder.id,
            paymentId: createdFeePayment.id,
            paymentCaptureCode: primaryCode,
            sourceDocumentCode: forfeitOrder.orderNumber ?? primaryCode,
            paymentMethod: String(payMethodDb),
            amountUsd: waivedDec,
            amountIls: feeTotals.totalIlsWithVat,
            reason: "PAYMENT_SURPLUS",
            status: "OPEN",
            notes: `ויתור על עודף → עמלה · ${PAYMENT_OVERPAYMENT_TO_FEE_REASON}`,
            userChoice: "forfeit",
            createdById: me.id,
          }),
        });
        pendingAudits.push({
          userId: me.id,
          actionType: "PAYMENT_SURPLUS_FORFEIT_TO_COMMISSION",
          entityType: "PaymentAdjustmentFee",
          entityId: feeRow.id,
          oldValue: Prisma.JsonNull,
          newValue: {
            amountUsd: waivedDec.toFixed(2),
            status: "OPEN",
            reasonCode: PAYMENT_OVERPAYMENT_TO_FEE_REASON,
            direction: "ADD",
          } as Prisma.InputJsonValue,
          metadata: {
            customerId: cid,
            orderId: forfeitOrder.id,
            orderNumber: forfeitOrder.orderNumber ?? null,
            paymentCaptureCode: primaryCode,
            paymentId: createdFeePayment.id,
            waivedUsd: forfeitToCommissionUsd.toFixed(2),
            userChoice: "forfeit",
            reasonCode: PAYMENT_OVERPAYMENT_TO_FEE_REASON,
            direction: "ADD",
          } as Prisma.InputJsonValue,
        });
      }

      if (primaryPaymentId && structuredMethodAllocations.length > 0) {
        await tx.paymentMethodAllocation.createMany({
          data: structuredMethodAllocations.map((row) => ({
            paymentId: primaryPaymentId!,
            ...row,
          })),
        });
      }

      if (primaryPaymentId && flatChecksForPrimary.length > 0) {
        await tx.paymentCheck.createMany({
          data: flatChecksForPrimary.map((c) => ({
            paymentId: primaryPaymentId!,
            checkNumber: c.checkNumber,
            dueDate: c.dueDate,
            amount: c.amount,
          })),
        });
      }

      // Matching Engine → Persist SSOT במטבע המקורי של כל שורה
      if (matchingResult) {
        if (pendingAutoAdjustChanges.length > 0) {
          await persistMatchingBreakdownBalancesInTx(tx, matchingResult.balances);
        } else {
          const changedBalances = matchingBalancesNeedingPersist(matchingDbLines, matchingResult.balances);
          const changedOrderIds = new Set(changedBalances.map((row) => row.orderId));
          await persistMatchingBreakdownBalancesInTx(
            tx,
            changedBalances,
            matchingDbLines.filter((row) => changedOrderIds.has(row.orderId)),
          );
        }
        if (matchingResult.transfersApplied.length > 0) {
          pendingAudits.push({
            userId: me.id,
            actionType: "PAYMENT_METHOD_DEBT_TRANSFER",
            entityType: "OrderPaymentBreakdown",
            entityId: matchingResult.transfersApplied[0]!.orderId ?? cid,
            oldValue: Prisma.JsonNull,
            newValue: {
              transfers: matchingResult.transfersApplied.map((t) => ({
                fromBucket: t.fromBucket,
                toBucket: t.toBucket,
                amountUsd: t.amount,
                orderId: t.orderId ?? null,
                currency: t.currency,
              })),
            } as Prisma.InputJsonValue,
            metadata: {
              customerId: cid,
              paymentCaptureCode: primaryCode,
              transferCount: matchingResult.transfersApplied.length,
              surplusUsd: matchingResult.surplusUsd,
              surplusIls: matchingResult.surplusIls,
            } as Prisma.InputJsonValue,
          });
        }
      }

      if (commissionResetOrdersPrefetch.length > 0) {
        const closedCommissionResetIds: string[] = [];

        for (const o of commissionResetOrdersPrefetch) {
          const deal = o.amountUsd ?? new Prisma.Decimal(0);
          const oldCom = o.commissionUsd ?? new Prisma.Decimal(0);
          const oldTotal = o.totalUsd ?? deal.add(oldCom).toDecimalPlaces(4, 4);
          const paid = paidByCommissionResetOrder.get(o.id) ?? new Prisma.Decimal(0);
          if (oldTotal.sub(paid).lte(BALANCE_EPS)) continue;

          const plan = planCommissionDebtClosure({
            commissionUsd: oldCom,
            totalUsd: oldTotal,
            paidUsd: paid,
          });

          const closure = await applyCommissionPoolDebtClosureInTx(tx, {
            customerId: cid,
            orderId: o.id,
            orderNumber: o.orderNumber,
            resetUsd: plan.remainingUsd,
            userId: me.id,
            paymentCaptureContext: {
              primaryPaymentCode: primaryCode,
              paymentNumber: allocated.paymentNumber,
              paymentId: primaryPaymentId,
              skipCompletionCheck: true,
              payWorkCountry,
              weekCode,
              paymentDate,
              intakeDate,
              manualDateChanged,
            },
          });
          pendingAudits.push(...closure.auditEntries);
          closedCommissionResetIds.push(o.id);
        }

        if (closedCommissionResetIds.length > 0) {
          await closePaymentPlansForOrdersInTx(tx, {
            orderIds: closedCommissionResetIds,
            closureType: "BALANCE_RESET",
            userId: me.id,
            weekCode,
            reason: "סגירת חוב באמצעות עמלה",
          });
        }
      }

      if (form.applyCustomerBalanceResetFromCredit) {
        const resetResult = await applyCustomerBalanceResetFromCreditInTx(tx, {
          customerId: cid,
          weekCode,
          userId: me.id,
          creditAvailableUsd,
          primaryPaymentCode: primaryCode,
          paymentNumber: allocated.paymentNumber,
          payWorkCountry,
          paymentDate,
          intakeDate,
          manualDateChanged,
        });
        balanceResetAudits = [resetResult.auditEntry];
        savedCount += resetResult.paymentCount;
      } else if (form.applyCustomerBalanceReset) {
        const resetOrderIds = (form.balanceResetOrderIds ?? []).map((id) => id.trim()).filter(Boolean);
        const resetResult = await applyCustomerOutstandingBalanceResetInTx(tx, {
          customerId: cid,
          weekCode,
          userId: me.id,
          orderIds: resetOrderIds,
          allowNegativeCommission: true,
          shortfallOnly: true,
          workCountry: payWorkCountry,
          paymentCaptureContext: {
            primaryPaymentCode: primaryCode,
            paymentNumber: allocated.paymentNumber,
            paymentId: primaryPaymentId,
            skipCompletionCheck: true,
            payWorkCountry,
            weekCode,
            paymentDate,
            intakeDate,
            manualDateChanged,
          },
        });
        balanceResetAudits = resetResult.auditEntries;
      }

      const allocatedIds = allocatedOrderIdsFromPaymentEntries(allocationEntries);
      await completeAllocatedOpenOrdersInTx(tx, {
        orderIds: allocatedIds,
        customerId: cid,
        workCountry: payWorkCountry,
      });
      await completeFullyPaidOrdersInTx(tx, {
        orderIds: [
          ...allocatedIds,
          ...(form.balanceResetOrderIds ?? []),
        ],
        customerId: cid,
        workCountry: payWorkCountry,
        actorUserId: me.id,
        actorName: me.fullName,
      });

      const auditBatch = [...pendingAudits, ...balanceResetAudits];
      if (auditBatch.length > 0) {
        await tx.auditLog.createMany({ data: auditBatch });
      }
    }, { timeout: 15_000, maxWait: 5_000 });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "שמירה נכשלה";
    return { ok: false, error: msg };
  }

  // תיעוד Recalculate (Audit) — לפני/אחרי, בלי שינוי נתונים קיימים.
  // רץ אחרי התשובה כדי לא להאריך את שמירת התשלום.
  const closureAuditOrderIds = [...allocOrderIds];
  const closureAuditBefore = closureBefore;
  const closureAuditUserId = me.id;
  const closureAuditCode = primaryCode;
  const closureAuditNumber = allocated.paymentNumber;
  const closureAuditWeek = weekCode ?? null;
  const closureAuditCountry = payWorkCountry;
  const closureAuditCustomerId = cid;

  invalidateCollectibleRemainingCache();
  const targetOrderIdSet =
    form.includedOrderIds == null
      ? null
      : new Set(form.includedOrderIds.filter(Boolean));
  const postSaveCollectiblePromise = existingCapture
    ? loadCollectibleRemainingUsdByOrderId([cid], payWorkCountry)
    : null;
  const customerBalancePromise = getCustomerInternalBalanceUsd(
    cid,
    openDebtScopeForWorkCountry(payWorkCountry),
  );
  const surplusAppliedPromise =
    allocated.paymentNumber != null && deferredSurplusUsd > ALLOC_EPS
      ? prisma.payment.findMany({
          where: {
            customerId: cid,
            paymentNumber: allocated.paymentNumber,
            status: PAYMENT_RECORD_STATUS_ACTIVE,
            businessType: { in: ["CUSTOMER_CREDIT", "ADJUSTMENT_FEE"] },
          },
          select: { amountUsd: true },
        })
      : Promise.resolve([] as Array<{ amountUsd: Prisma.Decimal | null }>);

  let customerBalanceUsd = new Prisma.Decimal(0);
  try {
  let remainingDebtUsd = 0;
  if (postSaveCollectiblePromise) {
    const postSaveCollectible = await postSaveCollectiblePromise;
    for (const [orderId, open] of postSaveCollectible) {
      if (targetOrderIdSet && !targetOrderIdSet.has(orderId)) continue;
      if (open > ALLOC_EPS) {
        remainingDebtUsd = roundMoney2(remainingDebtUsd + open);
      }
    }
  } else {
    let preSaveRemainingUsd = 0;
    for (const order of allSaveOrdersResult.orders) {
      if (targetOrderIdSet && !targetOrderIdSet.has(order.id)) continue;
      preSaveRemainingUsd = roundMoney2(preSaveRemainingUsd + Math.max(0, Number(order.dbRemainingUsd) || 0));
    }
    const allocatedUsd = roundMoney2(
      allocationEntries.reduce((sum, [, amountUsd]) => sum + amountUsd, 0),
    );
    remainingDebtUsd = roundMoney2(Math.max(0, preSaveRemainingUsd - allocatedUsd));
  }
  if (form.applyCustomerBalanceReset || form.applyCustomerBalanceResetFromCredit) {
    remainingDebtUsd = 0;
  }
  const targetOrderIds = allocationEntries.map(([id]) => id);

  try {
    customerBalanceUsd = await customerBalancePromise;
  } catch (error) {
    console.error("[payment.save] balance snapshot failed after commit", {
      customerId: cid,
      paymentId: primaryPaymentId,
      paymentCode: primaryCode,
      workCountry: payWorkCountry,
      error:
        error instanceof Error
          ? { name: error.name, message: error.message, stack: error.stack }
          : error,
    });
    try {
      customerBalanceUsd = await getCustomerInternalBalanceUsd(
        cid,
        openDebtScopeForWorkCountry(payWorkCountry),
      );
    } catch (retryError) {
      console.error("[payment.save] scoped balance retry failed after commit", retryError);
      customerBalanceUsd = new Prisma.Decimal(0);
    }
  }
  const postCommitBalance = customerBalanceUsd;
  const postCommitPaymentId = primaryPaymentId;
  const postCommitWeek = weekCode;
  const postCommitUserId = me.id;
  try {
    after(() => {
      void persistCustomerBalanceSnapshot(closureAuditCustomerId, postCommitBalance).catch((error) => {
        console.error("[payment.save] deferred balance snapshot failed", error);
      });
      if (postCommitWeek) {
        void invalidateWeekBalanceIfBalanced({
          weekCode: postCommitWeek,
          userId: postCommitUserId,
          reason: "עריכת תשלום",
          trigger: postCommitPaymentId ?? undefined,
          workCountry: closureAuditCountry,
        }).catch((error) => {
          console.error("[payment.save] deferred week balance failed", error);
        });
      }
      void (async () => {
        if (closureAuditOrderIds.length === 0) return;
        const closureAfter = await loadOrderClosureSnapshot(closureAuditOrderIds);
        const beforeById = new Map(closureAuditBefore.map((r) => [r.orderId, r]));
        const afterById = new Map(closureAfter.map((r) => [r.orderId, r]));
        const audits: Prisma.AuditLogCreateManyInput[] = [];
        const EPS = 0.009;
        for (const oid of closureAuditOrderIds) {
          const b = beforeById.get(oid) ?? null;
          const a = afterById.get(oid) ?? null;
          if (!a) continue;
          if (
            b &&
            Math.abs(b.paidUsd - a.paidUsd) <= EPS &&
            Math.abs(b.remainingUsd - a.remainingUsd) <= EPS &&
            b.status === a.status
          ) {
            continue;
          }
          audits.push({
            userId: closureAuditUserId,
            actionType: "PAYMENT_CLOSURE_RECALC",
            entityType: "Order",
            entityId: oid,
            oldValue: b
              ? ({
                  paidUsd: b.paidUsd.toFixed(2),
                  remainingUsd: b.remainingUsd.toFixed(2),
                  status: b.status,
                } satisfies Prisma.InputJsonValue)
              : Prisma.JsonNull,
            newValue: {
              paidUsd: a.paidUsd.toFixed(2),
              remainingUsd: a.remainingUsd.toFixed(2),
              status: a.status,
            } satisfies Prisma.InputJsonValue,
            metadata: {
              orderNumber: a.orderNumber,
              totalUsd: a.totalUsd.toFixed(2),
              customerId: closureAuditCustomerId,
              paymentCaptureCode: closureAuditCode,
              paymentNumber: closureAuditNumber,
              weekCode: closureAuditWeek,
              workCountry: closureAuditCountry,
              at: new Date().toISOString(),
            } satisfies Prisma.InputJsonValue,
          });
        }
        if (audits.length > 0) await prisma.auditLog.createMany({ data: audits });
      })().catch(() => {});
    });
  } catch {
    void persistCustomerBalanceSnapshot(closureAuditCustomerId, postCommitBalance).catch(() => {});
  }
  scheduleRevalidateAfterPaymentSave();

    const appliedRows = await surplusAppliedPromise;
    const surplusAlreadyAppliedUsd = roundMoney2(
      appliedRows.reduce((s, r) => s + Number(r.amountUsd ?? 0), 0),
    );

    const postSaveOutcome = computePaymentIntakePostSaveOutcome({
      remainingDebtUsd,
      deferredSurplusUsd,
      surplusAlreadyAppliedUsd,
      eps: ALLOC_EPS,
    });

    return {
      ok: true,
      saved: {
        primaryPaymentCode: primaryCode,
        primaryPaymentId: primaryPaymentId,
        count: savedCount,
        customerBalanceUsd: customerBalanceUsd.toFixed(2),
        paymentNumber: allocated.paymentNumber,
        postSave: {
          ...postSaveOutcome,
          targetOrderIds:
            targetOrderIds.length > 0
              ? targetOrderIds
              : allocationEntries.map(([id]) => id),
          deferredSurplusUsd,
          paymentTotalUsd: roundMoney2(totals.totalUsd),
        },
      },
    };
  } catch (error) {
    console.error("[payment.save] post-commit refresh failed", {
      customerId: cid,
      paymentId: primaryPaymentId,
      paymentCode: primaryCode,
      workCountry: payWorkCountry,
      error:
        error instanceof Error
          ? { name: error.name, message: error.message, stack: error.stack }
          : error,
    });
    if (primaryPaymentId) {
      scheduleRevalidateAfterPaymentSave();
      return {
        ok: true,
        saved: {
          primaryPaymentCode: primaryCode,
          primaryPaymentId: primaryPaymentId,
          count: savedCount,
          customerBalanceUsd: customerBalanceUsd.toFixed(2),
          paymentNumber: allocated.paymentNumber,
          postSave: {
            remainingDebtUsd: 0,
            surplusUsd: 0,
            needsSurplusDisposition: false,
            needsShortfallResolution: false,
            targetOrderIds: allocationEntries.map(([id]) => id),
            deferredSurplusUsd,
            paymentTotalUsd: roundMoney2(totals.totalUsd),
          },
        },
      };
    }
    return { ok: false, error: "שמירת התשלום נכשלה. הנתונים שהוזנו נשמרו בטופס ואפשר לנסות שוב." };
  }
}

/** חישוב איפוס יתרה — סגירה מלאה ל-0 (חוסר או עודף) באמצעות התאמת עמלה */
function planOrderBalanceReset(params: {
  amountUsd: Prisma.Decimal;
  commissionUsd: Prisma.Decimal;
  totalUsd: Prisma.Decimal;
  paidUsd: Prisma.Decimal;
}) {
  void params.amountUsd;
  return planBalanceResetToZero({
    commissionUsd: params.commissionUsd,
    totalUsd: params.totalUsd,
    paidUsd: params.paidUsd,
  });
}

/**
 * "איפוס יתרה" — פעולה חשבונאית על שורת הזמנה:
 * סגירת יתרה (total = amount + עמלה שלילית), עמלה חיובית → שלילית, ללא שורת תיקון.
 */
export async function resetOrderBalanceAction(input: {
  orderId: string;
}): Promise<
  | {
      ok: true;
      resetUsd: string;
      affectedOrderIds: string[];
      affectedOrderUpdates: { orderId: string; newCommissionUsd: string; newTotalUsd: string }[];
    }
  | { ok: false; error: string }
> {
  const me = await requireAuth();
  if (!isAdminUser(me)) {
    return { ok: false, error: "אין הרשאת מנהל לאיפוס יתרה" };
  }

  const oid = (input.orderId || "").trim();
  if (!oid) return { ok: false, error: "חסר מזהה הזמנה" };

  try {
    const result = await prisma.$transaction(async (tx) => {
      const target = await tx.order.findFirst({
        where: { id: oid, deletedAt: null },
        select: {
          id: true,
          customerId: true,
          orderNumber: true,
          amountUsd: true,
          commissionUsd: true,
          totalUsd: true,
          isCompleted: true,
        },
      });
      if (!target) throw new Error("הזמנה לא נמצאה");
      if (target.isCompleted) throw new Error(ORDER_OPERATION_COMPLETED_READONLY_ERROR);
      if (!target.customerId) throw new Error("להזמנה אין לקוח");

      const deal = target.amountUsd ?? new Prisma.Decimal(0);
      const com = target.commissionUsd ?? new Prisma.Decimal(0);
      const totalOrd = target.totalUsd ?? deal.add(com).toDecimalPlaces(4, 4);

      const payAgg = await tx.payment.aggregate({
        where: { orderId: oid, amountUsd: { not: null }, ...activePaidPaymentWhere },
        _sum: { amountUsd: true },
      });
      const paid = payAgg._sum.amountUsd ?? new Prisma.Decimal(0);
      const calc = calculateBalanceReset({
        totalBeforeUsd: Number(totalOrd),
        paidUsd: Number(paid),
        commissionBeforeUsd: Number(com),
      });
      if (calc.adjustmentType === "EXACT") {
        throw new Error("אין יתרה לאיפוס בהזמנה");
      }

      const plan = planOrderBalanceReset({
        amountUsd: deal,
        commissionUsd: com,
        totalUsd: totalOrd,
        paidUsd: paid,
      });

      await tx.order.update({
        where: { id: oid },
        data: {
          commissionUsd: plan.afterCommissionUsd,
          totalUsd: plan.afterTotalUsd,
          status: OS.COMPLETED,
        },
      });

      const payload = buildOrderBalanceResetAuditPayload({
        orderId: oid,
        customerId: target.customerId!,
        orderNumber: target.orderNumber,
        calc,
        totalBeforeUsd: Number(totalOrd),
        paidUsd: Number(paid),
        commissionBeforeUsd: Number(com),
      });
      const performedAt = new Date().toISOString();

      await tx.auditLog.create({
        data: {
          userId: me.id,
          actionType: payload.actionType,
          entityType: "Order",
          entityId: oid,
          oldValue: {
            amountUsd: deal.toString(),
            commissionUsd: plan.beforeCommissionUsd.toString(),
            totalUsd: plan.beforeTotalUsd.toString(),
            paidUsd: paid.toString(),
            remainingUsd: plan.remainingUsd.toString(),
          } as Prisma.InputJsonValue,
          newValue: {
            amountUsd: deal.toString(),
            commissionUsd: plan.afterCommissionUsd.toString(),
            totalUsd: plan.afterTotalUsd.toString(),
            status: OS.COMPLETED,
            remainingUsd: "0",
          } as Prisma.InputJsonValue,
          metadata: {
            ...payload,
            orderNumber: target.orderNumber ?? null,
            resetUsd: plan.remainingUsd.toString(),
            ledgerLabel: balanceResetLedgerLabel(calc.adjustmentType),
            beforeRemainingUsd: plan.remainingUsd.toString(),
            afterRemainingUsd: "0",
            performedBy: me.id,
            performedAt,
          } as Prisma.InputJsonValue,
        },
      });

      return {
        resetUsd: plan.remainingUsd.toFixed(2),
        affectedOrderIds: [oid],
        affectedOrderUpdates: [
          {
            orderId: oid,
            newCommissionUsd: plan.afterCommissionUsd.toFixed(2),
            newTotalUsd: plan.afterTotalUsd.toFixed(2),
          },
        ],
      };
    });

    const targetAfter = await prisma.order.findFirst({
      where: { id: oid },
      select: { customerId: true, countryCode: true },
    });
    if (targetAfter?.customerId) {
      const resetCountry = normalizeWorkCountryCode(targetAfter.countryCode);
      if (resetCountry) {
        await completeFullyPaidOrdersForCustomer({
          customerId: targetAfter.customerId,
          workCountry: resetCountry,
          orderIds: [oid],
          actorUserId: me.id,
          actorName: me.fullName,
        });
      }
      const customerBalanceUsd = await getCustomerInternalBalanceUsd(
        targetAfter.customerId,
        openDebtScopeForWorkCountry(targetAfter.countryCode),
      );
      await persistCustomerBalanceSnapshot(targetAfter.customerId, customerBalanceUsd);
    }

    revalidateAllKpiCaches();
    revalidatePath("/admin/orders");
    revalidatePath("/admin/balances");

    return {
      ok: true,
      resetUsd: result.resetUsd,
      affectedOrderIds: result.affectedOrderIds,
      affectedOrderUpdates: result.affectedOrderUpdates,
    };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "איפוס יתרה נכשל";
    return { ok: false, error: msg };
  }
}

/** איפוס יתרה מתוך יתרת זכות — תשלומי הקצאה פנימיים (ללא מזומן) */
async function applyCustomerBalanceResetFromCreditInTx(
  tx: Prisma.TransactionClient,
  params: {
    customerId: string;
    weekCode: string | null;
    userId: string;
    creditAvailableUsd: Prisma.Decimal;
    primaryPaymentCode: string;
    paymentNumber: number;
    payWorkCountry: WorkCountryCode;
    paymentDate: Date;
    intakeDate: Date;
    manualDateChanged: boolean;
  },
): Promise<{
  totalResetUsd: string;
  closedOrderIds: string[];
  paymentCount: number;
  auditEntry: Prisma.AuditLogCreateManyInput;
}> {
  const cid = params.customerId;
  const weekCode = params.weekCode?.trim() || null;
  const weekDateWhere = paymentIntakeOrderDateThroughAhWeekEnd(weekCode);
  const EPS = new Prisma.Decimal("0.01");

  const orders = await tx.order.findMany({
    where: {
      customerId: cid,
      deletedAt: null,
      countryCode: params.payWorkCountry,
      ...(weekDateWhere ?? {}),
    },
    orderBy: [{ orderDate: "desc" }, { createdAt: "desc" }],
    select: {
      id: true,
      orderNumber: true,
    },
  });
  if (orders.length === 0) throw new Error("לא נמצאו הזמנות ללקוח");

  const toClose: Array<{
    orderId: string;
    orderNumber: string | null;
    remainingUsd: Prisma.Decimal;
  }> = [];

  const collectible = await loadCollectibleRemainingUsdByOrderId([cid], params.payWorkCountry);
  for (const o of orders) {
    const remaining = new Prisma.Decimal((collectible.get(o.id) ?? 0).toFixed(4));
    if (remaining.abs().lte(EPS)) continue;
    toClose.push({
      orderId: o.id,
      orderNumber: o.orderNumber,
      remainingUsd: remaining,
    });
  }

  if (toClose.length === 0) throw new Error("אין יתרה פתוחה לאיפוס");

  const totalRequired = toClose.reduce(
    (acc, x) => acc.add(x.remainingUsd),
    new Prisma.Decimal(0),
  );

  if (params.creditAvailableUsd.lt(totalRequired.sub(EPS))) {
    throw new Error(
      `יתרת זכות ($${params.creditAvailableUsd.toFixed(2)}) אינה מספיקה לאיפוס ($${totalRequired.toFixed(2)})`,
    );
  }

  const creditBefore = params.creditAvailableUsd.toDecimalPlaces(2, 4);
  const creditAfter = creditBefore.sub(totalRequired).toDecimalPlaces(2, 4);

  for (const row of toClose) {
    const notes = [
      BALANCE_RESET_FROM_CREDIT_LEDGER_LABEL,
      `קשור לקליטה ${params.primaryPaymentCode}`,
      `סכום: $${row.remainingUsd.toFixed(2)}`,
      `יתרת זכות לפני: $${creditBefore.toFixed(2)}`,
    ].join("\n");
    await tx.payment.create({
      data: {
        countryCode: params.payWorkCountry,
        paymentCode: null,
        paymentNumber: params.paymentNumber,
        orderId: row.orderId,
        customerId: cid,
        weekCode,
        paymentDate: params.paymentDate,
        intakeDate: params.intakeDate,
        currency: "USD",
        amountUsd: row.remainingUsd,
        sourceCurrency: "USD",
        sourceAmount: row.remainingUsd,
        manualDateChanged: params.manualDateChanged,
        paymentMethod: PaymentMethod.OTHER,
        usdPaymentMethod: PaymentMethod.OTHER,
        isPaid: true,
        businessType: "CREDIT_APPLICATION",
        notes,
        createdById: params.userId,
      },
    });
  }

  const closedIds = toClose.map((x) => x.orderId);

  await closePaymentPlansForOrdersInTx(tx, {
    orderIds: closedIds,
    closureType: "CREDIT_BALANCE",
    userId: params.userId,
    weekCode: params.weekCode,
    reason: "איפוס מתוך יתרת זכות",
  });

  const auditEntry: Prisma.AuditLogCreateManyInput = {
    userId: params.userId,
    actionType: "CUSTOMER_BALANCE_RESET_FROM_CREDIT",
    entityType: "Customer",
    entityId: cid,
    oldValue: {
      creditAvailableUsd: creditBefore.toString(),
      totalRemainingUsd: totalRequired.toString(),
      weekCode,
      orderCount: closedIds.length,
    } as Prisma.InputJsonValue,
    newValue: {
      creditAfterUsd: creditAfter.toString(),
      creditUsedUsd: totalRequired.toString(),
      closedOrderIds: closedIds,
    } as Prisma.InputJsonValue,
    metadata: {
      ledgerLabel: BALANCE_RESET_FROM_CREDIT_LEDGER_LABEL,
      paymentPrimaryCode: params.primaryPaymentCode,
      creditBeforeUsd: creditBefore.toString(),
      creditAfterUsd: creditAfter.toString(),
      closedOrders: toClose.map((x) => ({
        orderId: x.orderId,
        orderNumber: x.orderNumber ?? null,
        resetUsd: x.remainingUsd.toString(),
        ledgerLabel: BALANCE_RESET_FROM_CREDIT_LEDGER_LABEL,
      })),
      totalResetUsd: totalRequired.toString(),
    } as Prisma.InputJsonValue,
  };

  return {
    totalResetUsd: totalRequired.toFixed(2),
    closedOrderIds: closedIds,
    paymentCount: toClose.length,
    auditEntry,
  };
}

/** ביטול יתרת זכות מעודף מאותה קליטת תשלום בלבד — מניעת כפילות מול העברה לעמלה */
async function cancelOverpaymentCreditsFromCaptureInTx(
  tx: Prisma.TransactionClient,
  params: {
    customerId: string;
    paymentNumber: number;
    overpaymentUsd: Prisma.Decimal;
  },
): Promise<Prisma.Decimal> {
  const EPS = new Prisma.Decimal(String(BALANCE_RESET_TOLERANCE_USD));
  if (params.overpaymentUsd.lte(EPS)) return new Prisma.Decimal(0);

  const credits = await tx.payment.findMany({
    where: {
      customerId: params.customerId,
      orderId: null,
      paymentNumber: params.paymentNumber,
      ...activePaidPaymentWhere,
      businessType: "CUSTOMER_CREDIT",
    },
    select: { id: true, amountUsd: true, notes: true, paymentNumber: true, orderId: true },
  });

  const ids = pickOverpaymentCreditsToCancel({
    overpaymentUsd: Number(params.overpaymentUsd),
    paymentNumber: params.paymentNumber,
    candidates: credits
      .filter((c) => c.paymentNumber != null)
      .map((c) => ({
        id: c.id,
        amountUsd: Number(c.amountUsd ?? 0),
        paymentNumber: c.paymentNumber!,
        orderId: c.orderId,
      })),
  });

  let removed = new Prisma.Decimal(0);
  for (const id of ids) {
    const row = credits.find((c) => c.id === id);
    if (!row) continue;
    const amt = row.amountUsd ?? new Prisma.Decimal(0);
    await tx.payment.update({
      where: { id },
      data: {
        status: PAYMENT_RECORD_STATUS_CANCELLED,
        notes: `${row.notes ?? ""}\n[בוטל — עודף הועבר לעמלה באיפוס יתרה]`.trim(),
      },
    });
    removed = removed.add(amt);
  }
  return removed.toDecimalPlaces(2, 4);
}

/**
 * איפוס יתרת זכות קיימת — לא מוחק Payment היסטורי, רק מבטל את שורות CUSTOMER_CREDIT
 * וכותב אירוע CUSTOMER_BALANCES_RESET (source=DIRECT_RESET).
 */
async function tryApplyCustomerCreditDirectResetInTx(
  tx: Prisma.TransactionClient,
  params: {
    customerId: string;
    userId: string;
    weekCode: string | null;
    source: string;
  },
): Promise<{
  totalResetUsd: string;
  closedOrderIds: string[];
  affectedOrderUpdates: { orderId: string; newCommissionUsd: string; newTotalUsd: string }[];
  auditEntries: Prisma.AuditLogCreateManyInput[];
} | null> {
  const credits = await tx.payment.findMany({
    where: {
      customerId: params.customerId,
      orderId: null,
      businessType: "CUSTOMER_CREDIT",
      ...activePaidPaymentWhere,
    },
    select: { id: true, amountUsd: true, notes: true },
    orderBy: { createdAt: "asc" },
  });
  let creditTotal = new Prisma.Decimal(0);
  const creditIds: string[] = [];
  for (const row of credits) {
    const amt = row.amountUsd ?? new Prisma.Decimal(0);
    if (amt.lte(new Prisma.Decimal(String(BALANCE_RESET_TOLERANCE_USD)))) continue;
    creditTotal = creditTotal.add(amt);
    creditIds.push(row.id);
  }
  if (creditIds.length === 0 || creditTotal.lte(new Prisma.Decimal(String(BALANCE_RESET_TOLERANCE_USD)))) {
    return null;
  }

  const performedAt = new Date().toISOString();
  const amountBefore = creditTotal.toFixed(2);
  for (const row of credits) {
    if (!creditIds.includes(row.id)) continue;
    await tx.payment.update({
      where: { id: row.id },
      data: {
        status: PAYMENT_RECORD_STATUS_CANCELLED,
        notes: `${row.notes ?? ""}\n[איפוס יתרה — יתרת זכות אופסה]`.trim(),
      },
    });
  }

  return {
    totalResetUsd: amountBefore,
    closedOrderIds: [],
    affectedOrderUpdates: [],
    auditEntries: [
      {
        userId: params.userId,
        actionType: "CUSTOMER_BALANCES_RESET",
        entityType: "Customer",
        entityId: params.customerId,
        oldValue: {
          availableCreditUsd: amountBefore,
          weekCode: params.weekCode,
        } as Prisma.InputJsonValue,
        newValue: {
          availableCreditUsd: "0.00",
          totalResetUsd: amountBefore,
          creditPaymentIds: creditIds,
        } as Prisma.InputJsonValue,
        metadata: {
          ledgerLabel: BALANCE_RESET_LEDGER_LABEL,
          source: params.source,
          resetKind: "CREDIT",
          amountBeforeUsd: amountBefore,
          amountResetUsd: amountBefore,
          amountAfterUsd: "0.00",
          totalResetUsd: amountBefore,
          creditPaymentIds: creditIds,
          closedOrders: [],
          performedBy: params.userId,
          performedAt,
          reason: "איפוס ישר — יתרת זכות",
        } as Prisma.InputJsonValue,
      },
    ],
  };
}

/** איפוס יתרה לכל הזמנות פתוחות של לקוח — בתוך transaction קיימת */
async function applyCustomerOutstandingBalanceResetInTx(
  tx: Prisma.TransactionClient,
  params: {
    customerId: string;
    weekCode: string | null;
    userId: string;
    orderIds?: string[] | null;
    /** false = מותר לקזז רק עד אפס; אין ליצור עמלה שלילית. */
    allowNegativeCommission?: boolean;
    /** איפוס חוסר בלבד — לא סוגר עודף ולא נוגע ביתרת זכות. */
    shortfallOnly?: boolean;
    paymentCaptureContext?: {
      primaryPaymentCode: string;
      paymentNumber: number;
      paymentId?: string | null;
      skipCompletionCheck?: boolean;
      payWorkCountry?: string | null;
      weekCode?: string | null;
      paymentDate?: Date;
      intakeDate?: Date;
      manualDateChanged?: boolean;
    };
    ledgerLabel?: string | null;
    commissionBalanceBeforeUsd?: number | null;
    workCountry?: string | null;
  },
): Promise<{
  totalResetUsd: string;
  closedOrderIds: string[];
  affectedOrderUpdates: { orderId: string; newCommissionUsd: string; newTotalUsd: string }[];
  auditEntries: Prisma.AuditLogCreateManyInput[];
}> {
  const cid = params.customerId;
  const weekCode = params.weekCode?.trim() || null;
  const weekDateWhere = paymentIntakeOrderDateThroughAhWeekEnd(weekCode);
  const resetSource = params.paymentCaptureContext
    ? PAYMENT_CAPTURE_RESET_SOURCE
    : DIRECT_RESET_SOURCE;

  const orders = await tx.order.findMany({
    where: {
      customerId: cid,
      deletedAt: null,
      countryCode: requireExplicitCountryScope(params.workCountry ?? params.paymentCaptureContext?.payWorkCountry).workCountry,
      ...(params.orderIds && params.orderIds.length > 0
        ? { id: { in: params.orderIds } }
        : (weekDateWhere ?? {})),
    },
    orderBy: [{ orderDate: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      orderNumber: true,
      amountUsd: true,
      commissionUsd: true,
      totalUsd: true,
    },
  });
  if (orders.length === 0) {
    if (params.shortfallOnly) {
      throw new Error("אין יתרה פתוחה לאיפוס");
    }
    const creditOnly = await tryApplyCustomerCreditDirectResetInTx(tx, {
      customerId: cid,
      userId: params.userId,
      weekCode,
      source: resetSource,
    });
    if (creditOnly) return creditOnly;
    throw new Error("לא נמצאו הזמנות ללקוח");
  }

  const orderIds = orders.map((o) => o.id);
  const sums = await tx.payment.groupBy({
    by: ["orderId"],
    where: { orderId: { in: orderIds }, amountUsd: { not: null }, ...activePaidPaymentWhere },
    _sum: { amountUsd: true },
  });
  const paidByOrder = new Map<string, Prisma.Decimal>();
  for (const s of sums) {
    if (s.orderId) paidByOrder.set(s.orderId, s._sum.amountUsd ?? new Prisma.Decimal(0));
  }

  const orderResets: Array<{
    orderId: string;
    orderNumber: string | null;
    plan: ReturnType<typeof planOrderBalanceReset>;
    paidUsd: Prisma.Decimal;
    amountUsd: Prisma.Decimal;
    totalBeforeUsd: Prisma.Decimal;
    commissionBeforeUsd: Prisma.Decimal;
    calc: ReturnType<typeof calculateBalanceReset>;
    overpaymentCreditRemovedUsd: Prisma.Decimal;
  }> = [];

  for (const o of orders) {
    const amount = o.amountUsd ?? new Prisma.Decimal(0);
    const commissionStored = o.commissionUsd ?? new Prisma.Decimal(0);
    const total = o.totalUsd ?? amount.add(commissionStored).toDecimalPlaces(4, 4);
    const paid = paidByOrder.get(o.id) ?? new Prisma.Decimal(0);
    const calc = calculateBalanceReset({
      totalBeforeUsd: Number(total),
      paidUsd: Number(paid),
      commissionBeforeUsd: Number(commissionStored),
    });
    if (calc.adjustmentType === "EXACT") continue;
    if (params.shortfallOnly && calc.adjustmentType !== "SHORTFALL") continue;

    if (
      !isBalanceResetStillApplicable(
        Number(total),
        Number(paid),
        calc.balanceBeforeUsd,
      )
    ) {
      throw new Error("נתוני ההזמנה השתנו — אין יתרה לאיפוס");
    }

    const plan = planOrderBalanceReset({
      amountUsd: amount,
      commissionUsd: commissionStored,
      totalUsd: total,
      paidUsd: paid,
    });

    let overpaymentCreditRemovedUsd = new Prisma.Decimal(0);
    if (
      !params.shortfallOnly &&
      calc.adjustmentType === "OVERPAYMENT" &&
      params.paymentCaptureContext &&
      calc.differenceUsd > BALANCE_RESET_TOLERANCE_USD
    ) {
      overpaymentCreditRemovedUsd = await cancelOverpaymentCreditsFromCaptureInTx(tx, {
        customerId: cid,
        paymentNumber: params.paymentCaptureContext.paymentNumber,
        overpaymentUsd: new Prisma.Decimal(calc.differenceUsd.toFixed(4)),
      });
    }

    orderResets.push({
      orderId: o.id,
      orderNumber: o.orderNumber,
      amountUsd: amount,
      paidUsd: paid,
      totalBeforeUsd: total,
      commissionBeforeUsd: commissionStored,
      plan,
      calc,
      overpaymentCreditRemovedUsd,
    });
  }

  if (orderResets.length === 0) {
    if (params.shortfallOnly) {
      throw new Error("אין יתרה פתוחה לאיפוס");
    }
    const creditOnly = await tryApplyCustomerCreditDirectResetInTx(tx, {
      customerId: cid,
      userId: params.userId,
      weekCode,
      source: resetSource,
    });
    if (creditOnly) return creditOnly;
    throw new Error("אין יתרה פתוחה לאיפוס");
  }

  if (
    params.allowNegativeCommission === false &&
    orderResets.some((row) => row.calc.adjustmentType === "SHORTFALL")
  ) {
    const shortfallTotal = roundMoney2(
      orderResets
        .filter((row) => row.calc.adjustmentType === "SHORTFALL")
        .reduce((acc, row) => acc + Math.abs(row.calc.balanceBeforeUsd), 0),
    );
    if (shortfallTotal > BALANCE_RESET_TOLERANCE_USD) {
      const commissionBal = await getCustomerCommissionBalanceUsd(cid, {
        sourceCountry: requireExplicitCountryScope(
          params.workCountry ?? params.paymentCaptureContext?.payWorkCountry,
        ).sourceCountry,
      });
      const after = computeCommissionResetPreviewNumbers(shortfallTotal, commissionBal).commissionAfterUsd;
      if (after < -BALANCE_RESET_TOLERANCE_USD) {
        throw new Error(
          "אין מספיק עמלות לסגירת החוב. נדרש אישור נפרד ליצירת עמלה שלילית.",
        );
      }
    }
  }

  const captureCtx = params.paymentCaptureContext;
  let poolClosureCtx =
    captureCtx?.paymentDate && captureCtx?.intakeDate
      ? {
          primaryPaymentCode: captureCtx.primaryPaymentCode,
          paymentNumber: captureCtx.paymentNumber,
          paymentId: captureCtx.paymentId,
          skipCompletionCheck: true,
          payWorkCountry: captureCtx.payWorkCountry,
          weekCode: captureCtx.weekCode ?? weekCode,
          paymentDate: captureCtx.paymentDate,
          intakeDate: captureCtx.intakeDate,
          manualDateChanged: captureCtx.manualDateChanged ?? false,
        }
      : undefined;

  if (!poolClosureCtx && captureCtx?.paymentNumber) {
    const capPay = await tx.payment.findFirst({
      where: {
        customerId: cid,
        paymentNumber: captureCtx.paymentNumber,
        status: PAYMENT_RECORD_STATUS_ACTIVE,
      },
      orderBy: { createdAt: "asc" },
      select: {
        paymentDate: true,
        intakeDate: true,
        weekCode: true,
        countryCode: true,
        manualDateChanged: true,
      },
    });
    if (capPay?.paymentDate) {
      poolClosureCtx = {
        primaryPaymentCode: captureCtx.primaryPaymentCode,
        paymentNumber: captureCtx.paymentNumber,
        paymentId: captureCtx.paymentId,
        skipCompletionCheck: true,
        payWorkCountry: normalizeWorkCountryCode(capPay.countryCode) ?? undefined,
        weekCode: capPay.weekCode ?? weekCode,
        paymentDate: capPay.paymentDate,
        intakeDate: capPay.intakeDate ?? capPay.paymentDate,
        manualDateChanged: capPay.manualDateChanged ?? false,
      };
    }
  }

  const totalRemaining = orderResets.reduce(
    (acc, x) => acc.add(x.plan.remainingUsd),
    new Prisma.Decimal(0),
  );

  const performedAt = new Date().toISOString();
  const auditEntries: Prisma.AuditLogCreateManyInput[] = [];

  await assertOrdersNotOperationCompleted(
    orderResets.map((row) => row.orderId),
    tx,
  );

  for (const row of orderResets) {
    if (
      row.calc.adjustmentType === "SHORTFALL" &&
      row.calc.differenceUsd < -BALANCE_RESET_TOLERANCE_USD
    ) {
      const resetUsd = new Prisma.Decimal(Math.abs(row.calc.balanceBeforeUsd).toFixed(4));
      const closure = await applyCommissionPoolDebtClosureInTx(tx, {
        customerId: cid,
        orderId: row.orderId,
        orderNumber: row.orderNumber,
        resetUsd,
        userId: params.userId,
        paymentCaptureContext: poolClosureCtx,
      });
      auditEntries.push(...closure.auditEntries);
      continue;
    }

    if (
      row.calc.adjustmentType === "OVERPAYMENT" &&
      row.calc.differenceUsd > BALANCE_RESET_TOLERANCE_USD
    ) {
      const overUsd = new Prisma.Decimal(row.calc.differenceUsd.toFixed(4));
      let capturePaymentId: string | null = captureCtx?.paymentId?.trim() || null;
      if (!capturePaymentId && captureCtx?.paymentNumber) {
        const cap = await tx.payment.findFirst({
          where: {
            customerId: cid,
            paymentNumber: captureCtx.paymentNumber,
            status: PAYMENT_RECORD_STATUS_ACTIVE,
          },
          orderBy: { createdAt: "asc" },
          select: { id: true },
        });
        capturePaymentId = cap?.id ?? null;
      }
      const feeRow = await tx.paymentAdjustmentFee.create({
        data: buildPaymentAdjustmentFeeCreateData({
          customerId: cid,
          orderId: row.orderId,
          paymentId: capturePaymentId,
          paymentCaptureCode: captureCtx?.primaryPaymentCode ?? null,
          sourceDocumentCode: row.orderNumber,
          paymentMethod: null,
          amountUsd: overUsd,
          reason: "MANUAL_ADJUST",
          status: "OPEN",
          notes: [
            balanceResetLedgerLabel(row.calc.adjustmentType),
            `עודף: $${overUsd.toFixed(2)}`,
            captureCtx?.primaryPaymentCode ? `קשור לקליטה ${captureCtx.primaryPaymentCode}` : null,
          ]
            .filter(Boolean)
            .join("\n"),
          userChoice: "commission",
          createdById: params.userId,
        }),
      });
      auditEntries.push({
        userId: params.userId,
        actionType: "PAYMENT_SURPLUS_TO_COMMISSION",
        entityType: "PaymentAdjustmentFee",
        entityId: feeRow.id,
        oldValue: Prisma.JsonNull,
        newValue: {
          amountUsd: overUsd.toFixed(2),
          orderId: row.orderId,
          status: "OPEN",
        } as Prisma.InputJsonValue,
        metadata: {
          customerId: cid,
          orderNumber: row.orderNumber ?? null,
          paymentCaptureCode: captureCtx?.primaryPaymentCode ?? null,
          paymentId: capturePaymentId,
          ledgerLabel: balanceResetLedgerLabel(row.calc.adjustmentType),
          movementType: "BALANCE_RESET_OVERPAYMENT_TO_COMMISSION",
          orderAmountUnchanged: true,
        } as Prisma.InputJsonValue,
      });
    }

    await tx.order.update({
      where: { id: row.orderId },
      data: { status: OS.COMPLETED },
    });
  }

  const closedIds = orderResets.map((x) => x.orderId);
  await closePaymentPlansForOrdersInTx(tx, {
    orderIds: closedIds,
    closureType: "BALANCE_RESET",
    userId: params.userId,
    weekCode: params.weekCode,
    reason: "איפוס יתרה",
  });

  for (const row of orderResets) {
    const payload = buildOrderBalanceResetAuditPayload({
      orderId: row.orderId,
      customerId: cid,
      orderNumber: row.orderNumber,
      calc: row.calc,
      totalBeforeUsd: Number(row.totalBeforeUsd),
      paidUsd: Number(row.paidUsd),
      commissionBeforeUsd: Number(row.commissionBeforeUsd),
      overpaymentCreditRemovedUsd: Number(row.overpaymentCreditRemovedUsd),
      paymentPrimaryCode: params.paymentCaptureContext?.primaryPaymentCode ?? null,
    });

    auditEntries.push({
      userId: params.userId,
      actionType: payload.actionType,
      entityType: "Order",
      entityId: row.orderId,
      oldValue: {
        amountUsd: row.amountUsd.toString(),
        commissionUsd: row.commissionBeforeUsd.toString(),
        totalUsd: row.totalBeforeUsd.toString(),
        paidUsd: row.paidUsd.toString(),
        remainingUsd: row.plan.remainingUsd.toString(),
      } as Prisma.InputJsonValue,
      newValue: {
        amountUsd: row.amountUsd.toString(),
        commissionUsd: row.commissionBeforeUsd.toString(),
        totalUsd: row.totalBeforeUsd.toString(),
        status: OS.COMPLETED,
        remainingUsd: "0",
      } as Prisma.InputJsonValue,
      metadata: {
        ...payload,
        orderNumber: row.orderNumber ?? null,
        ledgerLabel: balanceResetLedgerLabel(row.calc.adjustmentType),
        performedBy: params.userId,
        performedAt,
        orderAmountUnchanged: true,
        commissionPoolMovementUsd:
          row.calc.adjustmentType === "SHORTFALL"
            ? (-Math.abs(row.calc.balanceBeforeUsd)).toFixed(2)
            : row.calc.adjustmentType === "OVERPAYMENT"
              ? row.calc.differenceUsd.toFixed(2)
              : "0.00",
      } as Prisma.InputJsonValue,
    });
  }

  auditEntries.push({
    userId: params.userId,
    actionType: "CUSTOMER_BALANCES_RESET",
    entityType: "Customer",
    entityId: cid,
    oldValue: {
      totalRemainingUsd: totalRemaining.toString(),
      weekCode,
      orderCount: closedIds.length,
    } as Prisma.InputJsonValue,
    newValue: {
      closedOrderIds: closedIds,
      totalResetUsd: totalRemaining.toString(),
    } as Prisma.InputJsonValue,
    metadata: {
      ledgerLabel: params.ledgerLabel?.trim() || BALANCE_RESET_LEDGER_LABEL,
      source: resetSource,
      resetKind: "DEBT",
      amountBeforeUsd: totalRemaining.toFixed(2),
      amountResetUsd: totalRemaining.toFixed(2),
      amountAfterUsd: "0.00",
      openDebtBeforeUsd: totalRemaining.toFixed(2),
      openDebtAfterUsd: "0.00",
      commissionBeforeUsd:
        params.commissionBalanceBeforeUsd != null
          ? Number(params.commissionBalanceBeforeUsd).toFixed(2)
          : undefined,
      commissionAfterUsd:
        params.commissionBalanceBeforeUsd != null
          ? (Number(params.commissionBalanceBeforeUsd) - Number(totalRemaining)).toFixed(2)
          : undefined,
      closedOrders: orderResets.map((x) => ({
        orderId: x.orderId,
        orderNumber: x.orderNumber ?? null,
        remainingUsd: x.plan.remainingUsd.toString(),
        differenceUsd: x.calc.differenceUsd.toFixed(2),
        adjustmentType: x.calc.adjustmentType,
        beforeCommissionUsd: x.plan.beforeCommissionUsd.toString(),
        afterCommissionUsd: x.plan.afterCommissionUsd.toString(),
        beforeTotalUsd: x.plan.beforeTotalUsd.toString(),
        afterTotalUsd: x.plan.afterTotalUsd.toString(),
        balanceBeforeUsd: x.calc.balanceBeforeUsd.toFixed(2),
        balanceAfterUsd: x.calc.balanceAfterUsd.toFixed(2),
        amountUsd: x.amountUsd.toString(),
        paidUsd: x.paidUsd.toString(),
        overpaymentCreditRemovedUsd: x.overpaymentCreditRemovedUsd.toFixed(2),
        ledgerLabel: balanceResetLedgerLabel(x.calc.adjustmentType),
      })),
      totalResetUsd: totalRemaining.toString(),
      performedBy: params.userId,
      performedAt,
      reason: resetSource === DIRECT_RESET_SOURCE ? "איפוס ישר" : "איפוס יתרה מקליטת תשלום",
    } as Prisma.InputJsonValue,
  });

  return {
    totalResetUsd: totalRemaining.toFixed(2),
    closedOrderIds: closedIds,
    affectedOrderUpdates: orderResets.map((x) => ({
      orderId: x.orderId,
      newCommissionUsd: x.commissionBeforeUsd.toFixed(2),
      newTotalUsd: x.totalBeforeUsd.toFixed(2),
    })),
    auditEntries,
  };
}

/**
 * שלב שני — לאחר שמירת קליטה עם עודף נדחה: יצירת יתרת זכות או רישום עמלות.
 * השרת מחשב מחדש את surplusUsd — לא סומך על ה-Client.
 */
export async function applyPaymentSurplusDispositionAction(input: {
  customerId: string;
  primaryPaymentId: string;
  disposition: "credit" | "commission";
}): Promise<
  | { ok: true; customerBalanceUsd: string; surplusUsd: string }
  | { ok: false; error: string }
> {
  const me = await requireAuth();
  if (!userHasAnyPermission(me, ["receive_payments"])) {
    return { ok: false, error: "אין הרשאה" };
  }

  const cid = input.customerId.trim();
  const pid = input.primaryPaymentId.trim();
  if (!cid || !pid) return { ok: false, error: "חסרים פרטי לקוח/תשלום" };

  const primary = await prisma.payment.findFirst({
    where: { id: pid, customerId: cid, status: PAYMENT_RECORD_STATUS_ACTIVE },
    select: {
      id: true,
      paymentNumber: true,
      paymentCode: true,
      paymentDate: true,
      intakeDate: true,
      weekCode: true,
      countryCode: true,
      exchangeRate: true,
      vatRate: true,
      commissionPercent: true,
      paymentMethod: true,
      usdPaymentMethod: true,
      ilsPaymentMethod: true,
      snapshotBaseDollarRate: true,
      snapshotDollarFee: true,
      snapshotFinalDollarRate: true,
      manualDateChanged: true,
      methodAllocations: { select: { amountUsd: true } },
    },
  });
  if (!primary?.paymentNumber) return { ok: false, error: "תשלום לא נמצא" };

  const captureRows = await prisma.payment.findMany({
    where: {
      customerId: cid,
      paymentNumber: primary.paymentNumber,
      status: PAYMENT_RECORD_STATUS_ACTIVE,
    },
    select: { amountUsd: true, orderId: true, businessType: true },
  });

  const totalCapturedUsd = roundMoney2(
    primary.methodAllocations.reduce((s, r) => s + Number(r.amountUsd ?? 0), 0),
  );
  const allocatedToOrdersUsd = roundMoney2(
    captureRows
      .filter((r) => r.orderId && r.businessType !== "CUSTOMER_CREDIT")
      .reduce((s, r) => s + Number(r.amountUsd ?? 0), 0),
  );
  const alreadyAppliedUsd = roundMoney2(
    captureRows
      .filter((r) => r.businessType === "CUSTOMER_CREDIT" || r.businessType === "ADJUSTMENT_FEE")
      .reduce((s, r) => s + Number(r.amountUsd ?? 0), 0),
  );
  const surplusUsd = roundMoney2(
    Math.max(0, totalCapturedUsd - allocatedToOrdersUsd - alreadyAppliedUsd),
  );
  if (surplusUsd <= ALLOC_EPS) {
    return { ok: false, error: "אין עודף ממתין לטיפול — ייתכן שכבר טופל" };
  }

  const primaryCode = primary.paymentCode?.trim() || pid.slice(0, 8);
  const base = primary.snapshotBaseDollarRate ?? new Prisma.Decimal(0);
  const fee = primary.snapshotDollarFee ?? new Prisma.Decimal(0);
  const finalUse = primary.snapshotFinalDollarRate ?? primary.exchangeRate ?? new Prisma.Decimal(0);
  const vatRate = primary.vatRate ?? new Prisma.Decimal(String(VAT_RATE));

  try {
    await prisma.$transaction(async (tx) => {
      if (input.disposition === "credit") {
        const creditUsd = new Prisma.Decimal(surplusUsd.toFixed(4));
        const creditTotals = computeFromUsdAmount(creditUsd, {
          baseDollarRate: base,
          dollarFee: fee,
          finalDollarRate: finalUse,
          vatRate,
        });
        await tx.payment.create({
          data: {
            countryCode: primary.countryCode,
            paymentCode: null,
            paymentNumber: primary.paymentNumber,
            orderId: null,
            customerId: cid,
            weekCode: primary.weekCode,
            paymentDate: primary.paymentDate,
            intakeDate: primary.intakeDate ?? primary.paymentDate,
            paymentPlace: null,
            currency: "USD",
            amountUsd: creditUsd,
            amountIls: null,
            sourceCurrency: "USD",
            sourceAmount: creditUsd,
            exchangeRate: finalUse,
            vatRate,
            commissionPercent: primary.commissionPercent,
            amountWithoutVat: creditTotals.totalIlsWithoutVat,
            snapshotBaseDollarRate: creditTotals.snapshotBaseDollarRate,
            snapshotDollarFee: creditTotals.snapshotDollarFee,
            snapshotFinalDollarRate: creditTotals.snapshotFinalDollarRate,
            totalIlsWithVat: creditTotals.totalIlsWithVat,
            totalIlsWithoutVat: creditTotals.totalIlsWithoutVat,
            vatAmount: creditTotals.vatAmount,
            manualDateChanged: primary.manualDateChanged ?? false,
            paymentMethod: customerCreditUsdCashPaymentFields().paymentMethod,
            usdPaymentMethod: customerCreditUsdCashPaymentFields().usdPaymentMethod,
            ilsPaymentMethod: customerCreditUsdCashPaymentFields().ilsPaymentMethod,
            isPaid: true,
            businessType: "CUSTOMER_CREDIT",
            notes: [
              CUSTOMER_CREDIT_SURPLUS_NOTE_PREFIX,
              "יתרת זכות ללקוח — עודף מתשלום (post-save)",
              `קשור לקליטה ${primaryCode}`,
              `עודף: $${surplusUsd.toFixed(2)}`,
              customerCreditSourceReceiptNote({
                originalMethod: primary.paymentMethod,
                originalUsdMethod: primary.usdPaymentMethod,
                originalIlsMethod: primary.ilsPaymentMethod,
              }),
            ].join("\n"),
            createdById: me.id,
          },
        });
      } else {
        const feeUsd = new Prisma.Decimal(surplusUsd.toFixed(4));
        const feeTotals = computeFromUsdAmount(feeUsd, {
          baseDollarRate: base,
          dollarFee: fee,
          finalDollarRate: finalUse,
          vatRate,
        });
        const allocatedOrderIds = captureRows
          .filter((r) => r.orderId && r.businessType !== "CUSTOMER_CREDIT" && r.businessType !== "ADJUSTMENT_FEE")
          .map((r) => r.orderId!)
          .filter(Boolean);
        const newestOrder = await tx.order.findFirst({
          where: { customerId: cid, deletedAt: null },
          orderBy: { createdAt: "desc" },
          select: { id: true, orderNumber: true },
        });
        const targetOrderId = resolveSurplusFeeTargetOrderId({
          allocationOrderIds: allocatedOrderIds,
          includedOrderIds: null,
          intakeOrderIdsOldestFirst: allocatedOrderIds,
          fallbackNewestOrderId: newestOrder?.id ?? null,
        });
        if (!targetOrderId) {
          throw new Error("לא ניתן לרשום הוספה לעמלות ללא הזמנה מקושרת");
        }
        const targetOrder =
          newestOrder?.id === targetOrderId
            ? newestOrder
            : await tx.order.findFirst({
                where: { id: targetOrderId, customerId: cid, deletedAt: null },
                select: { id: true, orderNumber: true },
              });
        const sourceDocumentCode = targetOrder?.orderNumber ?? primaryCode;
        const createdFeePayment = await tx.payment.create({
          data: {
            countryCode: primary.countryCode,
            paymentCode: null,
            paymentNumber: primary.paymentNumber,
            orderId: null,
            customerId: cid,
            weekCode: primary.weekCode,
            paymentDate: primary.paymentDate,
            intakeDate: primary.intakeDate ?? primary.paymentDate,
            paymentPlace: null,
            currency: "USD",
            amountUsd: feeUsd,
            amountIls: null,
            sourceCurrency: "USD",
            sourceAmount: feeUsd,
            exchangeRate: finalUse,
            vatRate,
            commissionPercent: primary.commissionPercent,
            amountWithoutVat: feeTotals.totalIlsWithoutVat,
            snapshotBaseDollarRate: feeTotals.snapshotBaseDollarRate,
            snapshotDollarFee: feeTotals.snapshotDollarFee,
            snapshotFinalDollarRate: feeTotals.snapshotFinalDollarRate,
            totalIlsWithVat: feeTotals.totalIlsWithVat,
            totalIlsWithoutVat: feeTotals.totalIlsWithoutVat,
            vatAmount: feeTotals.vatAmount,
            manualDateChanged: primary.manualDateChanged ?? false,
            paymentMethod: primary.paymentMethod,
            usdPaymentMethod: primary.usdPaymentMethod,
            ilsPaymentMethod: primary.ilsPaymentMethod,
            isPaid: true,
            businessType: "ADJUSTMENT_FEE",
            notes: [
              PAYMENT_ADJUSTMENT_FEE_NOTE_PREFIX,
              `קשור לקליטה ${primaryCode}`,
              `מסמך מקור: ${sourceDocumentCode}`,
              `עודף: $${surplusUsd.toFixed(2)}`,
              PAYMENT_SURPLUS_TO_COMMISSION_LEDGER_LABEL,
              PAYMENT_OVERPAYMENT_TO_FEE_REASON,
            ].join("\n"),
            createdById: me.id,
          },
        });
        await tx.paymentAdjustmentFee.create({
          data: buildPaymentAdjustmentFeeCreateData({
            customerId: cid,
            orderId: targetOrderId,
            paymentId: createdFeePayment.id,
            paymentCaptureCode: primaryCode,
            sourceDocumentCode,
            paymentMethod: String(primary.paymentMethod),
            amountUsd: feeUsd,
            amountIls: feeTotals.totalIlsWithVat,
            reason: "PAYMENT_SURPLUS",
            status: "OPEN",
            notes: buildSurplusFeeNotes({
              debtBeforeUsd: allocatedToOrdersUsd,
              paymentUsd: totalCapturedUsd,
              surplusUsd,
              captureCode: primaryCode,
            }) + `\n${PAYMENT_OVERPAYMENT_TO_FEE_REASON}`,
            userChoice: "commission",
            createdById: me.id,
          }),
        });
      }

      await tx.auditLog.create({
        data: {
          userId: me.id,
          actionType: "PAYMENT_SURPLUS_DISPOSITION",
          entityType: "Payment",
          entityId: pid,
          newValue: {
            disposition: input.disposition,
            surplusUsd: surplusUsd.toFixed(2),
            paymentNumber: primary.paymentNumber,
          } as Prisma.InputJsonValue,
          metadata: {
            customerId: cid,
            primaryPaymentId: pid,
            paymentCaptureCode: primaryCode,
          } as Prisma.InputJsonValue,
        },
      });
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "טיפול בעודף נכשל";
    return { ok: false, error: msg };
  }

  const surplusCountry = normalizeWorkCountryCode(primary.countryCode);
  if (surplusCountry) {
    await completeFullyPaidOrdersForCustomer({
      customerId: cid,
      workCountry: surplusCountry,
      orderIds: captureRows.map((row) => row.orderId).filter((id): id is string => Boolean(id)),
      actorUserId: me.id,
      actorName: me.fullName,
    });
  }
  const customerBalanceUsd = await getCustomerInternalBalanceUsd(
    cid,
    openDebtScopeForWorkCountry(primary.countryCode),
  );
  await persistCustomerBalanceSnapshot(cid, customerBalanceUsd);
  revalidateAllKpiCaches();
  revalidatePath("/admin/orders");
  revalidatePath("/admin/balances");
  revalidatePath("/admin/source-tables/payment-fees");
  scheduleRevalidateAfterPaymentSave();

  recordActivityAudit({
    userId: me.id,
    actionType: "PAYMENT_SURPLUS_DISPOSITION",
    entityType: "Payment",
    entityId: pid,
    metadata: {
      customerId: cid,
      disposition: input.disposition,
      surplusUsd: surplusUsd.toFixed(2),
    },
  });

  return { ok: true, customerBalanceUsd: customerBalanceUsd.toFixed(2), surplusUsd: surplusUsd.toFixed(2) };
}

/**
 * "איפוס יתרה" ברמת לקוח — לכל הזמנה עם יתרה פתוחה:
 * סגירת חוב + עמלה שלילית באותה שורה (ללא בדיקת "עמלה זמינה").
 */
export async function resetCustomerOutstandingBalancesAction(input: {
  customerId: string;
  /** אותו סינון שבוע AH כמו בטבלת הקליטה — יתרות עד סוף השבוע */
  weekCode?: string | null;
  /** אחוז עמלה מהקליטה — לחישוב עמלה משוערת כשאין commissionUsd בהזמנה */
  commissionPercent?: string | null;
  /** מגביל את הפעולה למסמכים שהוצגו בסיכום התשלום. */
  orderIds?: string[] | null;
  /** נשלח רק מחלון הסיכום לאחר שמירת התשלום. */
  allowNegativeCommission?: boolean;
  paymentCaptureContext?: {
    primaryPaymentCode: string;
    paymentNumber: number;
  } | null;
  ledgerLabel?: string | null;
  commissionBalanceBeforeUsd?: number | null;
  workCountry?: string | null;
}): Promise<
  | {
      ok: true;
      totalResetUsd: string;
      closedOrderIds: string[];
      affectedOrderUpdates: { orderId: string; newCommissionUsd: string; newTotalUsd: string }[];
    }
  | { ok: false; error: string }
> {
  const me = await requireAuth();
  const allowNegativeCommission = Boolean(input.allowNegativeCommission);
  const canResetViaCommissions =
    isAdminUser(me) || userHasAnyPermission(me, ["receive_payments"]);
  if (!canResetViaCommissions) {
    return { ok: false, error: "אין הרשאה לקיזוז יתרה מעמלות" };
  }
  if (allowNegativeCommission && !canResetViaCommissions) {
    return { ok: false, error: "אין הרשאה ליצירת עמלה שלילית" };
  }

  const cid = (input.customerId || "").trim();
  if (!cid) return { ok: false, error: "חסר מזהה לקוח" };

  const weekCode = input.weekCode?.trim() || null;
  const orderIds = (input.orderIds ?? []).map((id) => id.trim()).filter(Boolean);
  let resetCountry;
  try {
    resetCountry = requireExplicitCountryScope(input.workCountry).workCountry;
  } catch (error) {
    return { ok: false, error: countryScopeErrorMessage(error) ?? "איפוס יתרה נכשל" };
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const resetResult = await applyCustomerOutstandingBalanceResetInTx(tx, {
        customerId: cid,
        weekCode,
        userId: me.id,
        orderIds,
        workCountry: resetCountry,
        allowNegativeCommission,
        paymentCaptureContext: input.paymentCaptureContext ?? undefined,
        ledgerLabel: input.ledgerLabel,
        commissionBalanceBeforeUsd: input.commissionBalanceBeforeUsd,
      });
      await tx.auditLog.createMany({ data: resetResult.auditEntries });
      await completeFullyPaidOrdersInTx(tx, {
        orderIds: resetResult.closedOrderIds,
        customerId: cid,
        workCountry: resetCountry,
        actorUserId: me.id,
        actorName: me.fullName,
      });
      return resetResult;
    });

    const customerBalanceUsd = await getCustomerInternalBalanceUsd(
      cid,
      openDebtScopeForWorkCountry(resetCountry),
    );
    await persistCustomerBalanceSnapshot(cid, customerBalanceUsd);

    revalidateAllKpiCaches();
    revalidatePath("/admin/orders");
    revalidatePath("/admin/balances");
    revalidatePath("/admin/source-tables/payment-fees");

    return {
      ok: true,
      totalResetUsd: result.totalResetUsd,
      closedOrderIds: result.closedOrderIds,
      affectedOrderUpdates: result.affectedOrderUpdates,
    };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "איפוס יתרה נכשל";
    return { ok: false, error: msg };
  }
}

/** ביטול קליטת תשלום — דורש אישור מנהל; ראה createInvoiceCancelRequestAction */
export async function cancelPaymentAction(input: {
  paymentId: string;
  reason?: string | null;
}): Promise<
  | { ok: true; customerBalanceUsd: string; paymentCode: string | null }
  | { ok: false; error: string }
> {
  const me = await requireAuth();
  if (!userHasAnyPermission(me, ["receive_payments"])) {
    return { ok: false, error: "אין הרשאה" };
  }
  void input;
  return {
    ok: false,
    error: "ביטול חשבונית דורש אישור מנהל — שלחו בקשה דרך «ביטול חשבונית»",
  };
}

/** שחזור תשלום שבוטל */
export async function restorePaymentAction(input: {
  paymentId: string;
  reason?: string | null;
}): Promise<{ ok: true; customerBalanceUsd: string } | { ok: false; error: string }> {
  const me = await requireAuth();
  if (!isAdminUser(me)) {
    return { ok: false, error: "אין הרשאת מנהל לשחזור תשלום" };
  }

  const pid = (input.paymentId || "").trim();
  if (!pid) return { ok: false, error: "חסר מזהה תשלום" };

  await ensurePaymentRecordStatusColumns();

  const row = await prisma.payment.findFirst({
    where: { id: pid, customerId: { not: null } },
    select: { id: true, paymentNumber: true, customerId: true, status: true, weekCode: true, countryCode: true },
  });
  if (!row?.customerId) return { ok: false, error: "תשלום לא נמצא" };
  if (row.status !== PAYMENT_RECORD_STATUS_CANCELLED) {
    return { ok: false, error: "התשלום אינו מבוטל" };
  }

  const reason = (input.reason ?? "").trim() || null;
  const restoreWhere =
    row.paymentNumber != null ? { paymentNumber: row.paymentNumber } : { id: row.id };

  await prisma.$transaction(async (tx) => {
    await tx.payment.updateMany({
      where: restoreWhere,
      data: {
        status: PAYMENT_RECORD_STATUS_ACTIVE,
        cancelledAt: null,
        cancelledById: null,
        cancelReason: null,
      },
    });

    await tx.auditLog.create({
      data: {
        userId: me.id,
        actionType: "PaymentRestored",
        entityType: "Payment",
        entityId: row.id,
        oldValue: { status: PAYMENT_RECORD_STATUS_CANCELLED } as Prisma.InputJsonValue,
        newValue: { status: PAYMENT_RECORD_STATUS_ACTIVE } as Prisma.InputJsonValue,
        metadata: {
          paymentId: row.id,
          paymentNumber: row.paymentNumber,
          customerId: row.customerId,
          reason,
        } as Prisma.InputJsonValue,
      },
    });
  });

  const restoredOrders = await prisma.payment.findMany({
    where: {
      customerId: row.customerId,
      ...(row.paymentNumber != null ? { paymentNumber: row.paymentNumber } : { id: row.id }),
      orderId: { not: null },
    },
    select: { orderId: true },
  });
  const restoreCountry = normalizeWorkCountryCode(row.countryCode);
  if (restoreCountry) {
    await completeFullyPaidOrdersForCustomer({
      customerId: row.customerId,
      workCountry: restoreCountry,
      orderIds: restoredOrders.map((item) => item.orderId).filter((id): id is string => Boolean(id)),
      actorUserId: me.id,
      actorName: me.fullName,
    });
  }

  recordActivityAudit({
    userId: me.id,
    actionType: "PaymentRestored",
    entityType: "Payment",
    entityId: row.id,
    metadata: {
      paymentId: row.id,
      paymentNumber: row.paymentNumber,
      customerId: row.customerId,
      reason,
      dateTime: new Date().toISOString(),
    },
  });

  const customerBalanceUsd = await getCustomerInternalBalanceUsd(
    row.customerId,
    openDebtScopeForWorkCountry(row.countryCode),
  );
  await persistCustomerBalanceSnapshot(row.customerId, customerBalanceUsd);
  if (row.weekCode?.trim()) {
    await invalidateWeekBalanceIfBalanced({
      weekCode: row.weekCode,
      userId: me.id,
      reason: "שחזור תשלום",
      trigger: row.id,
      workCountry: row.countryCode,
    });
  }

  revalidateAllKpiCaches();
  revalidatePath("/admin/orders");
  revalidatePath("/admin/balances");
  revalidatePath("/admin/source-tables/payments");
  scheduleRevalidateAfterPaymentSave();

  return { ok: true, customerBalanceUsd: customerBalanceUsd.toFixed(2) };
}

/**
 * תיקון נתונים בטוח: החלת "יתרת זכות" קיימת (תשלומי credit עם orderId=null)
 * על הזמנות פתוחות של אותו לקוח, FIFO, בלי למחוק נתונים.
 *
 * מבצע:
 * - ביטול שורות credit קיימות (status=CANCELLED) במקום למחוק/לערוך סכומים
 * - יצירת שורות Payment חדשות שמוקצות להזמנה (orderId=...)
 * - אם שורת credit גדולה מהנדרש: מפצלים (cancel מקור + create allocated + create credit remainder)
 *
 * חשוב: לא נוגע ב-FinanceEntry / PaymentAllocation (אין טבלה) ולא משנה schema.
 */
export async function applyCustomerCreditToOpenOrdersAction(input: {
  customerId: string;
  /** מגביל סכום שמוחל (אופציונלי) */
  maxUsd?: string | null;
  /** מגביל את ההחלה למסמכים שהוצגו בסיכום התשלום. */
  orderIds?: string[] | null;
  workCountry?: string | null;
}): Promise<
  | {
      ok: true;
      appliedUsd: string;
      cancelledCreditPayments: number;
      createdPayments: number;
      affectedOrderIds: string[];
    }
  | { ok: false; error: string }
> {
  const me = await requireAuth();
  if (!isAdminUser(me) && !userHasAnyPermission(me, ["receive_payments"])) {
    return { ok: false, error: "אין הרשאה לשימוש ביתרת זכות" };
  }

  const cid = (input.customerId || "").trim();
  if (!cid) return { ok: false, error: "חסר לקוח" };
  const creditCountry = normalizeWorkCountryCode(input.workCountry);
  if (!creditCountry) return { ok: false, error: "יש לבחור מדינה תקינה לפני קיזוז יתרת זכות" };
  const requestedOrderIds = (input.orderIds ?? []).map((id) => id.trim()).filter(Boolean);

  let maxUsd: Prisma.Decimal | null = null;
  try {
    const raw = (input.maxUsd ?? "").trim();
    if (raw) maxUsd = new Prisma.Decimal(raw.replace(",", ".")).toDecimalPlaces(4, 4);
  } catch {
    return { ok: false, error: "maxUsd לא תקין" };
  }

  const EPS = new Prisma.Decimal("0.01");
  const now = new Date();
  const affectedOrderIds: string[] = [];
  let cancelledCreditPayments = 0;
  let createdPayments = 0;
  let appliedUsd = new Prisma.Decimal(0);

  try {
    await prisma.$transaction(async (tx) => {
      // 1) Open orders + paid sums
      const orders = await tx.order.findMany({
        where: {
          customerId: cid,
          deletedAt: null,
          status: { not: OS.DEBT_WITHDRAWAL },
          countryCode: creditCountry,
          ...(requestedOrderIds.length > 0 ? { id: { in: requestedOrderIds } } : {}),
        },
        orderBy: [{ orderDate: "asc" }, { createdAt: "asc" }],
        select: {
          id: true,
          orderNumber: true,
          weekCode: true,
          countryCode: true,
          usdRateUsed: true,
          snapshotFinalDollarRate: true,
          exchangeRate: true,
        },
      });
      if (orders.length === 0) throw new Error("אין הזמנות ללקוח");

      const collectible = await loadCollectibleRemainingUsdByOrderId([cid], creditCountry);
      const openOrders = orders
        .map((o) => {
          const remaining = new Prisma.Decimal((collectible.get(o.id) ?? 0).toFixed(4));
          return {
            orderId: o.id,
            orderNumber: o.orderNumber?.trim() || null,
            weekCode: o.weekCode?.trim() || null,
            countryCode: o.countryCode,
            remaining,
            rate: orderDollarRate({
              id: o.id,
              orderNumber: o.orderNumber,
              customerCode: null,
              usdRateUsed: o.usdRateUsed == null ? null : Number(o.usdRateUsed),
              snapshotFinalDollarRate:
                o.snapshotFinalDollarRate == null ? null : Number(o.snapshotFinalDollarRate),
              exchangeRate: o.exchangeRate == null ? null : Number(o.exchangeRate),
            }),
          };
        })
        .filter((o) => o.remaining.gt(EPS));

      if (openOrders.length === 0) throw new Error("אין יתרה פתוחה להזמנות");

      // 2) Credit payments candidates (created from overage flow)
      const credits = await tx.payment.findMany({
        where: {
          customerId: cid,
          orderId: null,
          businessType: "CUSTOMER_CREDIT",
          amountUsd: { not: null },
          ...activePaidPaymentWhere,
        },
        orderBy: [{ paymentDate: "asc" }, { createdAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          paymentNumber: true,
          countryCode: true,
          weekCode: true,
          paymentDate: true,
          intakeDate: true,
          currency: true,
          amountUsd: true,
          amountIls: true,
          sourceCurrency: true,
          sourceAmount: true,
          exchangeRate: true,
          vatRate: true,
          paymentMethod: true,
          usdPaymentMethod: true,
          ilsPaymentMethod: true,
          notes: true,
          createdById: true,
        },
      });

      if (credits.length === 0) throw new Error("אין שורות יתרת זכות (קרדיט) זמינות");

      const audits: Prisma.AuditLogCreateManyInput[] = [];

      let creditIndex = 0;
      for (const ord of openOrders) {
        if (maxUsd && appliedUsd.gte(maxUsd.sub(EPS))) break;
        let remaining = ord.remaining;
        while (remaining.gt(EPS) && creditIndex < credits.length) {
          const c = credits[creditIndex]!;
          const creditAmt = c.amountUsd ?? new Prisma.Decimal(0);
          if (creditAmt.lte(EPS)) {
            creditIndex += 1;
            continue;
          }

          // amount to apply
          let take = remaining;
          if (take.gt(creditAmt)) take = creditAmt;
          if (maxUsd) {
            const left = maxUsd.sub(appliedUsd);
            if (left.lte(EPS)) break;
            if (take.gt(left)) take = left;
          }
          if (take.lte(EPS)) break;

          const creditRateGate = paymentIntakeOrderRateGate({
            paymentRate: c.exchangeRate == null ? null : Number(c.exchangeRate),
            orders: [
              {
                id: ord.orderId,
                orderNumber: ord.orderNumber,
                rate: ord.rate,
              },
            ],
            allocatedOrderIds: [ord.orderId],
            hasIlsPayment: false,
          });
          if (!creditRateGate.ok) throw new Error(creditRateGate.error);

          // cancel original credit row
          await tx.payment.update({
            where: { id: c.id },
            data: {
              status: PAYMENT_RECORD_STATUS_CANCELLED,
              cancelledAt: now,
              cancelledById: me.id,
              cancelReason: `Applied credit to order ${ord.orderNumber ?? ord.orderId}`,
            },
          });
          cancelledCreditPayments += 1;

          // create allocated payment row (new)
          const notes = [
            "קיזוז יתרת זכות לסגירת הזמנה",
            `מקור קרדיט: ${c.id}`,
            ord.orderNumber ? `הזמנה: ${ord.orderNumber}` : null,
            `סכום: $${take.toFixed(2)}`,
          ]
            .filter(Boolean)
            .join("\n");

          await tx.payment.create({
            data: {
              countryCode: c.countryCode,
              paymentCode: null,
              paymentNumber: c.paymentNumber ?? null,
              orderId: ord.orderId,
              customerId: cid,
              weekCode: ord.weekCode ?? c.weekCode ?? null,
              paymentDate: c.paymentDate ?? now,
              intakeDate: c.intakeDate ?? c.paymentDate ?? now,
              currency: "USD",
              amountUsd: take,
              amountIls: null,
              sourceCurrency: "USD",
              sourceAmount: take,
              exchangeRate: c.exchangeRate,
              vatRate: c.vatRate ?? new Prisma.Decimal(VAT_RATE),
              manualDateChanged: false,
              paymentMethod: PaymentMethod.OTHER,
              usdPaymentMethod: PaymentMethod.OTHER,
              ilsPaymentMethod: null,
              usdNote: null,
              ilsNote: null,
              isPaid: true,
              businessType: "CREDIT_APPLICATION",
              notes,
              createdById: me.id,
            },
          });
          createdPayments += 1;
          appliedUsd = appliedUsd.add(take).toDecimalPlaces(4, 4);
          affectedOrderIds.push(ord.orderId);

          audits.push({
            userId: me.id,
            actionType: "CUSTOMER_CREDIT_APPLIED_TO_ORDER",
            entityType: "Payment",
            entityId: c.id,
            oldValue: { status: "ACTIVE", amountUsd: creditAmt.toFixed(2) } as Prisma.InputJsonValue,
            newValue: { status: "CANCELLED", appliedUsd: take.toFixed(2) } as Prisma.InputJsonValue,
            metadata: {
              customerId: cid,
              orderId: ord.orderId,
              orderNumber: ord.orderNumber,
              creditPaymentId: c.id,
              creditPaymentNumber: c.paymentNumber ?? null,
            } as Prisma.InputJsonValue,
          });

          // remainder credit -> create new credit row
          const remainder = creditAmt.sub(take).toDecimalPlaces(4, 4);
          if (remainder.gt(EPS)) {
            const remainderNotes = [
              CUSTOMER_CREDIT_SURPLUS_NOTE_PREFIX,
              "פיצול אחרי קיזוז יתרת זכות",
              `מקור: ${c.id}`,
              `יתרה: $${remainder.toFixed(2)}`,
            ].join("\n");
            await tx.payment.create({
              data: {
                countryCode: c.countryCode,
                paymentCode: null,
                paymentNumber: c.paymentNumber ?? null,
                orderId: null,
                customerId: cid,
                weekCode: c.weekCode ?? null,
                paymentDate: c.paymentDate ?? now,
                intakeDate: c.intakeDate ?? c.paymentDate ?? now,
                currency: "USD",
                amountUsd: remainder,
                amountIls: null,
                sourceCurrency: "USD",
                sourceAmount: remainder,
                exchangeRate: c.exchangeRate,
                vatRate: c.vatRate ?? new Prisma.Decimal(VAT_RATE),
                manualDateChanged: false,
                paymentMethod: customerCreditUsdCashPaymentFields().paymentMethod,
                usdPaymentMethod: customerCreditUsdCashPaymentFields().usdPaymentMethod,
                ilsPaymentMethod: customerCreditUsdCashPaymentFields().ilsPaymentMethod,
                usdNote: null,
                ilsNote: null,
                isPaid: true,
              businessType: "CUSTOMER_CREDIT",
                notes: remainderNotes,
                createdById: me.id,
              },
            });
            createdPayments += 1;
          }

          remaining = remaining.sub(take).toDecimalPlaces(4, 4);
          creditIndex += 1;
        }
      }

      await completeAllocatedOpenOrdersInTx(tx, {
        orderIds: [...new Set(affectedOrderIds)],
        customerId: cid,
        workCountry: creditCountry,
      });
      await completeFullyPaidOrdersInTx(tx, {
        orderIds: [...new Set(affectedOrderIds)],
        customerId: cid,
        workCountry: creditCountry,
        actorUserId: me.id,
        actorName: me.fullName,
      });

      if (audits.length > 0) {
        await tx.auditLog.createMany({ data: audits });
      }
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "כשלון";
    return { ok: false, error: msg };
  }

  const customerBalanceUsd = await getCustomerInternalBalanceUsd(
    cid,
    openDebtScopeForWorkCountry(creditCountry),
  );
  await persistCustomerBalanceSnapshot(cid, customerBalanceUsd);
  revalidateAllKpiCaches();
  revalidatePath("/admin/orders");
  revalidatePath("/admin/balances");
  revalidatePath("/admin/source-tables/payments");

  return {
    ok: true,
    appliedUsd: appliedUsd.toFixed(2),
    cancelledCreditPayments,
    createdPayments,
    affectedOrderIds: [...new Set(affectedOrderIds)],
  };
}
