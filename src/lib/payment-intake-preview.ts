/**
 * Preview בלבד לקליטת תשלום — לא כותב SSOT ולא מקצה להזמנות.
 * remaining = max(0, netDebt − draftPayment)
 * חוב וזכות כבר מקוזזים ב-SSOT — אין קיזוז זכות נוסף.
 * Fees לא נכנסות לחוב.
 */
import { normalizeExclusiveCustomerBooks } from "@/lib/customer-account-balances-shared";
import { orderStatusCountsTowardCustomerDebt } from "@/lib/customer-debt-order-status";
import { parseMoneyStringOrZero } from "@/lib/money-format";
import { computeOrderOpenDebtUsd, resolveOrderTotalUsd, roundOrderMoney2 } from "@/lib/order-remaining-debt";

export type PaymentPreviewFinancialState = {
  openDebtUsd: number | null;
  availableCreditUsd: number;
  commissionBalanceUsd: number;
};

export type PaymentPreviewOrder = {
  totalAmountUsd?: number;
  totalUsd?: number;
  amountUsd?: number;
  commissionUsd?: number;
  dbPaidUsd?: number;
  collectibleRemainingUsd?: number;
  isDebtWithdrawal?: boolean;
  status?: string;
  orderStatus?: string | null;
};

type PaymentPreviewOrderSource = {
  totalAmountUsd?: string | number | null;
  totalUsd?: string | number | null;
  amountUsd?: string | number | null;
  commissionUsd?: string | number | null;
  dbPaidUsd?: string | number | null;
  dbRemainingUsd?: string | number | null;
  collectibleRemainingUsd?: string | number | null;
  isDebtWithdrawal?: boolean;
  status?: string;
  orderStatus?: string | null;
};

function previewMoneyUsd(value: string | number | null | undefined): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  return parseMoneyStringOrZero(value);
}

/** Intake rows (string money) → preview orders (finite numbers). */
export function toPaymentPreviewOrders(
  rows: readonly PaymentPreviewOrderSource[],
): PaymentPreviewOrder[] {
  return rows.map((order) => ({
    totalAmountUsd: previewMoneyUsd(order.totalAmountUsd),
    totalUsd: previewMoneyUsd(order.totalUsd),
    amountUsd: previewMoneyUsd(order.amountUsd),
    commissionUsd: previewMoneyUsd(order.commissionUsd),
    dbPaidUsd: previewMoneyUsd(order.dbPaidUsd),
    collectibleRemainingUsd: previewMoneyUsd(
      order.collectibleRemainingUsd ?? order.dbRemainingUsd,
    ),
    isDebtWithdrawal: order.isDebtWithdrawal === true,
    status: order.status,
    orderStatus: order.orderStatus,
  }));
}

export type PaymentIntakePreview = {
  debtBefore: number;
  collectibleDebtUsd: number;
  selectedOrdersRemaining: number;
  existingCredit: number;
  draftPaymentTotal: number;
  remainingDebt: number;
  projectedCredit: number;
  projectedOverpayment: number;
  fees: number;
};

function previewOrderRemainingUsd(order: PaymentPreviewOrder): number {
  if (order.collectibleRemainingUsd != null && Number.isFinite(order.collectibleRemainingUsd)) {
    return Math.max(0, order.collectibleRemainingUsd);
  }
  const total = resolveOrderTotalUsd({
    totalUsd: order.totalAmountUsd ?? order.totalUsd,
    amountUsd: order.amountUsd,
    commissionUsd: order.commissionUsd,
  });
  return computeOrderOpenDebtUsd(total, Number(order.dbPaidUsd) || 0);
}

export function sumOpenOrderRemainingUsd(orders: readonly PaymentPreviewOrder[]): number {
  let sum = 0;
  for (const order of orders) {
    if (order.isDebtWithdrawal || order.status === "DEBT_WITHDRAWAL") continue;
    sum += previewOrderRemainingUsd(order);
  }
  return roundOrderMoney2(sum);
}

/** יתרת הזמנות שעדיין אינן בחוב הלקוח — פתוחה / ממתינה / בטיפול */
export function sumNonDebtOrderRemainingUsd(orders: readonly PaymentPreviewOrder[]): number {
  let sum = 0;
  let sawOperationalStatus = false;
  for (const order of orders) {
    if (order.isDebtWithdrawal || order.status === "DEBT_WITHDRAWAL") continue;
    const operational = (order.orderStatus ?? "").trim();
    if (!operational) continue;
    sawOperationalStatus = true;
    if (orderStatusCountsTowardCustomerDebt(operational)) continue;
    sum += previewOrderRemainingUsd(order);
  }
  return sawOperationalStatus ? roundOrderMoney2(sum) : 0;
}

function money2(n: number): number {
  return roundOrderMoney2(Number.isFinite(n) ? n : 0);
}

/** Preview only — min(SSOT credit, eligible remaining). 0 when unused or nothing to cover. */
export function computePendingCreditApplyUsd(input: {
  availableCreditUsd: number;
  eligibleAmountToPayUsd: number;
  useExistingCredit: boolean;
}): number {
  if (!input.useExistingCredit) return 0;
  const credit = money2(Math.max(0, input.availableCreditUsd));
  const eligible = money2(Math.max(0, input.eligibleAmountToPayUsd));
  return money2(Math.min(credit, eligible));
}

/**
 * חוב ל-preview של הקצאה:
 * יתרת הזמנות לגבייה, כולל הזמנה פתוחה שעדיין אינה בחוב הלקוח.
 * חוב SSOT נשאר לתצוגת יתרת הלקוח.
 */
/** חוב לגבייה מתוך snapshot של שבוע הקליטה — אותו כלל כמו מסך הקליטה. */
export function collectibleDebtFromIntakeSnapshot(
  orders: readonly PaymentPreviewOrderSource[],
  customerOpenDebtUsd: number | null,
): number {
  const previewOrders = toPaymentPreviewOrders(orders);
  const hasOperationalStatus = previewOrders.some((order) => Boolean((order.orderStatus ?? "").trim()));
  return resolvePaymentPreviewCollectibleDebt({
    customerOpenDebtUsd,
    selectedOrdersRemainingUsd: sumOpenOrderRemainingUsd(previewOrders),
    nonDebtOrdersRemainingUsd: hasOperationalStatus
      ? sumNonDebtOrderRemainingUsd(previewOrders)
      : undefined,
    ssotLoaded: customerOpenDebtUsd != null,
  });
}

/**
 * עריכת קליטה מחליפה את אותה קליטה אחרי שחזור החוב שהיא כבר סגרה.
 * שחזור יתרת הזמנה לבד לא מספיק כשחוב SSOT כבר ירד בגלל התשלום השמור.
 * מוסיפים רק את החלק מההקצאה שעדיין לא חזר דרך יתרת ההזמנות המשוחזרת.
 */
export function restoreCollectibleDebtForExistingCapture(input: {
  currentCollectibleUsd: number;
  restoredOrdersCollectibleUsd: number;
  allocatedUsd: number;
}): number {
  const current = money2(Math.max(0, input.currentCollectibleUsd));
  const restored = money2(Math.max(0, input.restoredOrdersCollectibleUsd));
  const allocated = money2(Math.max(0, input.allocatedUsd));
  const alreadyRestoredViaOrders = money2(Math.max(0, restored - current));
  const missingRestore = money2(Math.max(0, allocated - alreadyRestoredViaOrders));
  return money2(restored + missingRestore);
}

export function resolvePaymentPreviewCollectibleDebt(input: {
  customerOpenDebtUsd: number | null;
  selectedOrdersRemainingUsd: number;
  nonDebtOrdersRemainingUsd?: number;
  ssotLoaded: boolean;
}): number {
  const ordersRemaining = money2(Math.max(0, input.selectedOrdersRemainingUsd));
  if (!input.ssotLoaded || input.customerOpenDebtUsd == null) return ordersRemaining;
  const ssotDebt = money2(Math.max(0, input.customerOpenDebtUsd));
  if (input.nonDebtOrdersRemainingUsd != null) {
    return money2(ssotDebt + Math.max(0, input.nonDebtOrdersRemainingUsd));
  }
  // בלי סטטוס תפעולי: מוסיפים יתרת הזמנות רק כשחוב SSOT עדיין 0 (הזמנה פתוחה בלבד).
  if (ssotDebt <= 0.02) return ordersRemaining;
  return ssotDebt;
}

export function buildPaymentPreview(input: {
  financialState: PaymentPreviewFinancialState;
  draftPaymentUsd: number;
  selectedOrders?: readonly PaymentPreviewOrder[];
  selectedOrdersRemainingUsd?: number;
  /** קיזוז יתרת זכות קיימת — רק אם המשתמש/המנוע הפעיל זאת */
  useExistingCredit?: boolean;
}): PaymentIntakePreview {
  const ssotLoaded = input.financialState.openDebtUsd != null;
  const fees = money2(input.financialState.commissionBalanceUsd);
  const selectedOrders = input.selectedOrders ?? [];
  const selectedOrdersRemaining =
    input.selectedOrdersRemainingUsd != null
      ? money2(Math.max(0, input.selectedOrdersRemainingUsd))
      : sumOpenOrderRemainingUsd(selectedOrders);
  const hasOperationalStatus = selectedOrders.some((order) => Boolean((order.orderStatus ?? "").trim()));
  const draftPaymentTotal = money2(Math.max(0, input.draftPaymentUsd));
  const rawDebt = ssotLoaded
    ? resolvePaymentPreviewCollectibleDebt({
        customerOpenDebtUsd: input.financialState.openDebtUsd,
        selectedOrdersRemainingUsd: selectedOrdersRemaining,
        nonDebtOrdersRemainingUsd: hasOperationalStatus
          ? sumNonDebtOrderRemainingUsd(selectedOrders)
          : undefined,
        ssotLoaded,
      })
    : selectedOrdersRemaining;
  const books = normalizeExclusiveCustomerBooks({
    openDebtUsd: rawDebt,
    availableCreditUsd: input.financialState.availableCreditUsd,
  });
  const debtBefore = books.openDebtUsd;
  const existingCredit = books.availableCreditUsd;
  const collectible = debtBefore;
  const remainingDebt = money2(Math.max(0, collectible - draftPaymentTotal));
  const leftoverDraft = money2(Math.max(0, draftPaymentTotal - collectible));
  const projectedOverpayment = leftoverDraft;
  const projectedCredit = money2(existingCredit + leftoverDraft);

  return {
    debtBefore,
    collectibleDebtUsd: rawDebt,
    selectedOrdersRemaining,
    existingCredit,
    draftPaymentTotal,
    remainingDebt,
    projectedCredit,
    projectedOverpayment,
    fees,
  };
}
