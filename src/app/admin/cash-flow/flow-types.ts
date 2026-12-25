import type { CashWeekFlowLineId } from "@/lib/cash-control-week-flow";
import type { CashDailyMethodId } from "@/lib/cash-control-daily";
import { CASH_RECEIPT_TABLE_COLUMNS, channelGroupClass } from "@/lib/cash-control-channel";
import type { CashDailySummaryRowDto } from "@/app/admin/cash-control/daily-types";

/** שורת הקצאת תקבול לרכישת מט"ח */
export type FxPurchaseIntakeAllocation = {
  paymentId: string;
  orderId: string | null;
  orderNumber: string | null;
  dateYmd: string;
  dateLabel: string;
  sourceLabel: string;
  ilsAmount: number;
  intakeRate: number;
  purchaseRate: number;
  profitIls: number;
};

/** מסלול רכישת מט״ח — PS ומסלול IL נפרדים לחלוטין */
export type FxPurchaseTrack = "PS" | "IL";

/** שורת היסטוריה לעריכת רכישת מט״ח — נשמרת על הרשומה */
export type FxPurchaseEditRevision = {
  ilsAmount: number;
  usdReceived: number;
  rate: number;
  remainderCashIls: number;
  remainderBankIls: number;
  editedAt: string;
  editedById?: string;
  editedByName?: string;
};

/** רשומת רכישת מט"ח — נשמרת ב-CashWeekFlow.fxPurchases (JSON) */
export type FxPurchaseRecord = {
  id: string;
  /** ברירת מחדל לרשומות ישנות / חסרות: PS */
  track?: FxPurchaseTrack;
  ilsAmount: number;
  usdReceived: number;
  rate: number;
  remainderCashIls: number;
  remainderBankIls: number;
  commissionUsd?: number;
  commissionIls?: number;
  /** פירוט תקבולים שהרכיבו את רכישת המט"ח */
  intakeAllocations?: FxPurchaseIntakeAllocation[];
  intakeProfitIls?: number;
  intakeLossIls?: number;
  createdById?: string;
  createdByName?: string;
  note?: string;
  createdAt: string;
  editedAt?: string;
  editedById?: string;
  editedByName?: string;
  editHistory?: FxPurchaseEditRevision[];
  /** ס snapshot לפני רכישה — לביקורת */
  availableIlsBefore?: number;
  /** יתרה בקופה לאחר הרכישה (available − purchase) */
  remainingIlsAfter?: number;
  /** CASH | BANK | SPLIT */
  remainderAction?: "CASH" | "BANK" | "SPLIT";
  /** יעד בנק — מקליטות התשלום */
  remainderBankKey?: string;
  remainderBankLabel?: string;
  /** PaymentLocation.id כשזוהה */
  remainderBankAccountId?: string;
  /** העברת טורקיה ששייכה את הדולרים שנרכשו. ריק = עדיין ממתין להעברה. */
  turkeyTransferId?: string;
  /** רכישת IL חדשה: הדולרים נשארים ברכישות זמינות עד שיועברו לקופה או לטורקיה. */
  allocationTracked?: boolean;
  /** דולרים מהרכישה שהועברו בפועל לקופת הדולר. */
  usdToCash?: number;
};

export type FxProfitLossHistoryRow = {
  purchaseId: string;
  /** מספר פעולה להצגה (1…n לפי סדר כרונולוגי) */
  operationNumber: number;
  dateLabel: string;
  timeLabel: string;
  dateYmd: string;
  /** סכום דולר שנרכש */
  usdReceived: number;
  /** סכום שקל ששולם ברכישה */
  ilsAmount: number;
  /** שער קליטה משוקלל מתקבולים שהוקצו לרכישה */
  intakeRate: number | null;
  purchaseRate: number;
  /** הפרש שער = שער רכישה − שער קליטה */
  rateDiff: number | null;
  avgRateBefore: number;
  saleRate: number | null;
  /** רווח/הפסד לפי הקצאת תקבולים בלבד — ללא התאמה אין רווח */
  profitIls: number;
  lossIls: number;
  netIls: number;
};

export type TurkeyDebtResult = {
  expectedUsd: number;
  actualUsd: number;
  debtUsd: number;
  status: "ok" | "debt";
};

/** @deprecated — השתמש ב-TurkeyTransferBalanceResult */
export type TurkeyDebtResultLegacy = TurkeyDebtResult;

export type { TurkeyTransferBalanceResult, TurkeyTransferMovementDto } from "@/lib/flow-control/turkey-transfer-balance-types";

export type FlowWeekKpiCards = {
  totalReceivedIls: string;
  totalFxConvertedIls: string;
  totalFxConvertedUsd: string;
  turkeyTransferredUsd: string;
  cashRemainingIls: string;
  cashRemainingUsd: string;
  bankBalanceIls: string;
  fxProfitIls: string;
  fxLossIls: string;
};

export type FxProfitLossSummary = {
  purchases: FxPurchaseRecord[];
  totalProfitIls: number;
  totalLossIls: number;
  avgRate: number;
  cumulativeUsd: number;
  cumulativeIls: number;
  /** לתצוגת גרף בלבד */
  maxBarAmount: number;
};

export type ManagerCountForm = {
  countedCashUsd: string;
  countedCashIls: string;
  countedChecksIls: string;
  countedCreditIls: string;
  countedTransferIls: string;
  commissionUsd: string;
  commissionIls: string;
  /** הקצאה לטורקיה — מסלול PS ($) */
  turkeyTransferUsd: string;
  /** הקצאה לטורקיה — מסלול IL (₪) */
  turkeyTransferIls: string;
};

export type FlowWeekPayload = {
  week: string;
  weekLabel: string | null;
  received: Record<CashWeekFlowLineId, { amount: string; paymentCount: number }>;
  counted: Partial<Record<CashWeekFlowLineId, string | null>>;
  countDiff: Partial<Record<CashWeekFlowLineId, string | null>>;
  expensesIls: string;
  expensesUsd: string;
  commissionUsd: string | null;
  commissionIls: string | null;
  fxPurchaseIls: string | null;
  fxPurchaseUsd: string | null;
  fxRemainderCashIls: string | null;
  fxRemainderBankIls: string | null;
  fxPurchases: FxPurchaseRecord[];
  fxProfitLoss: FxProfitLossSummary;
  fxProfitLossHistory: FxProfitLossHistoryRow[];
  kpis: FlowWeekKpiCards;
  turkey: TurkeyDebtResult;
  /** יתרה להעברה לטורקיה — מחושב מתנועות (לא מחוב לקוח) */
  turkeyBalance: import("@/lib/flow-control/turkey-transfer-balance-types").TurkeyTransferBalanceResult;
  turkeyTransferUsd: string | null;
  /** הקצאה לטורקיה IL (₪) מספירת מנהל */
  turkeyTransferIls: string | null;
  /** מחושב: כסף שהועבר לבנק − משיכות + הפקדות */
  bankBalanceIls: string | null;
  bankBalanceUsd: string | null;
  /** דולר בקופה — מחושב */
  drawerRemainingIls: string;
  drawerRemainingUsd: string;
  /** כמה ₪ זמין לרכישת מט״ח PS (מזומן PS בלבד) */
  availableIlsForFx: string;
  /** כמה ₪ זמין לרכישת מט״ח IL (מאגר בנקאי בלבד) */
  availableIlIlsForFx: string;
  /** העברה לטורקיה PS = מזומן $ + רכישת מט״ח PS + עמלת PS */
  turkeyExpectedUsd: string;
  /** @deprecated — השתמש ב-turkeyBalance.usd.closingBalance */
  turkeyDebtUsd: string;
  /** @deprecated */
  turkeyDebtStatus: "ok" | "debt";
  /** יתרה להעברה לטורקיה — סגירה */
  turkeyBalanceClosingUsd: string;
  turkeyBalanceStatus: import("@/lib/flow-control/turkey-transfer-balance-types").TurkeyWeekStatus;
  /** סכום רכישות מט״ח IL שבוצעו (₪) — לא מאגר המקור */
  ilFxPurchaseIls: string;
  /** יתרת מזומן PS אחרי רכישות PS */
  ilsRemainingAfterFx: string;
  /** קליטות תשלום לפי ערוץ — לסיכום שבועי בבקרת תזרים */
  weekPaymentIntake: import("@/lib/cash-control-daily").CashDailyIntakeTotals;
  /** צפוי ספירת מנהל + פירוט תשלומים — מקליטה בפועל */
  managerCountExpected: import("@/lib/flow-control/services/manager-count-expected-service").ManagerCountExpectedLine[];
  /** ספירת קופה מצטברת לפי ערוץ — לסיכום שבועי */
  drawerChannelTotals: import("@/lib/cash-control-daily").CashDailyIntakeTotals;
};

/** עמודות טבלת קליטות — מטבע רלוונטי בלבד לכל אמצעי תשלום */
export const FLOW_PAYMENT_COLUMNS: CashDailyMethodId[] = [...CASH_RECEIPT_TABLE_COLUMNS];

export const FLOW_COLUMN_CLASS: Record<CashDailyMethodId, string> = Object.fromEntries(
  CASH_RECEIPT_TABLE_COLUMNS.map((id) => [id, channelGroupClass(id)]),
) as Record<CashDailyMethodId, string>;

/** שורת סיכום שבועי — בקרת תזרים (מסך ראשי) */
export type FlowWeekOverviewRow = {
  week: string;
  weekLabel: string | null;
  hasData: boolean;
  /** מספר ההזמנות הפעילות בשבוע */
  totalOrders: number;
  /** סה״כ ערך ההזמנות בשבוע, בדולר */
  totalOrdersUsd: string;
  /** חוב הזמנות לפני זכות — Σ computeOrderLedgerView().remainingUsd. */
  remainingToPayUsd: string;
  /** יתרה לגבייה של הזמנות השבוע אחרי FIFO. אינו משנה את החוב שלפני הזכות. */
  collectibleAfterFifoUsd: string;
  /** Σ יתרות זכות של הזמנות השבוע. לא מקוזז מהחוב הפתוח. */
  customerCreditUsd: string;
  /** חוב פתוח פחות סכום הזכות. מדד ספרים בלבד, לא סכום לגבייה. */
  booksNetUsd: string;
  /** תקבולים שהתקבלו בפועל, לפי אמצעי ומטבע (legacy / drill) */
  receivedCashUsd: string;
  receivedCashIls: string;
  receivedBankTransferIls: string;
  receivedBankTransferUsd: string;
  receivedCreditCardIls: string;
  receivedCreditCardUsd: string;
  receivedChecksIls: string;
  receivedChecksUsd: string;
  /** סה״כ נקלט מקליטת תשלום (₪) — computePaymentsTotalReceivedIls */
  paymentIntakeIls: string;
  /** אמצעי תקבול שלא נכנסו לקטגוריות המוגדרות */
  receivedOtherIls: string;
  receivedOtherUsd: string;
  /** סכומי ספירות קופה יומיות מצטברים */
  drawer: Record<CashDailyMethodId, string>;
  totalReceivedIls: string;
  daysCounted: number;
  /** ספירת מנהל — CashWeekFlow */
  manager: Partial<Record<CashWeekFlowLineId, string | null>>;
  commissionUsd: string | null;
  commissionIls: string | null;
  /** לטורקיה PS מספירת קופה */
  turkeyTransferUsd: string | null;
  /** לטורקיה IL מספירת קופה */
  turkeyTransferIls: string | null;
  /** יתרה להעברה לטורקיה — USD */
  turkeyOpeningUsd: string | null;
  turkeyAddedUsd: string | null;
  turkeyTransferredUsd: string | null;
  turkeyClosingUsd: string | null;
  turkeyBalanceStatus: import("@/lib/flow-control/turkey-transfer-balance-types").TurkeyWeekStatus;
  /** רכישות מט״ח PS — ₪ / $ */
  fxPurchaseIls: string | null;
  fxPurchaseUsd: string | null;
  /** רכישות מט״ח IL — נפרד מ-PS */
  ilFxPurchaseIls: string | null;
  ilFxPurchaseUsd: string | null;
  fxPsRate: string | null;
  fxIlRate: string | null;
  fxRemainderCashIls: string | null;
  fxRemainderBankIls: string | null;
  fxPurchaseCount: number;
  expensesIls: string;
  expensesUsd: string;
  drawerRemainingIls: string;
  drawerRemainingUsd: string;
  bankBalanceIls: string | null;
  /** רווח/הפסד שערים מרכישות מט״ח (קיים) — לתצוגה לחיצה */
  fxProfitIls: string;
  fxLossIls: string;
};

export type FlowWeeksOverviewPayload = {
  weeks: FlowWeekOverviewRow[];
};

/** פירוט שבוע — נפתח מתחת לשורה */
export type FlowWeekDrillPayload = {
  week: string;
  weekLabel: string | null;
  flow: FlowWeekPayload;
  dailyCounts: CashDailySummaryRowDto[];
  /** קליטות יומיות מ-Payment (ללא מע״מ ב-₪) */
  paymentDailyRows: FlowPaymentDailyRow[];
  expenses: FlowWeekDrillExpenseRow[];
  paymentIntake: Record<CashDailyMethodId, string>;
  meta: FlowWeekMeta;
};

export type FlowPaymentDailyRow = {
  dateYmd: string;
  dayName: string;
  dateDisplay: string;
  weekCode: string;
  countryLabel: string;
  intake: Record<CashDailyMethodId, string>;
  /** @deprecated — השתמשו ב-totalReceivedIls */
  totalReceived: string;
  totalReceivedIls: string;
  totalReceivedUsd: string;
  isTotal?: boolean;
};

export type FlowWeekMeta = {
  updatedByName: string | null;
  updatedAtDisplay: string | null;
};

export type FlowWeekDrillExpenseRow = {
  id: string;
  dateYmd: string;
  timeHm: string;
  reasonLabel: string;
  currency: "ILS" | "USD";
  paymentMethod: string;
  paymentMethodLabel: string;
  amount: string;
  direction?: string | null;
  createdByName: string | null;
};
