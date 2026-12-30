import {
  enforceBreakdownAgainstEntered,
  PAYMENT_BUCKET_LABELS,
  type EnteredBucketUsd,
  type PaymentBucketKey,
  type PlannedBucketUsd,
} from "@/lib/payment-breakdown-shared";
import { roundMoney2 } from "@/lib/payment-intake";
import { computePaymentOverpayment, paymentOverpaymentApprovalMessage } from "@/lib/payment-overpayment";

export const PAYMENT_BUSINESS_EPS = 0.02;

export type PaymentBusinessDecisionCode =
  | "INVALID_METHODS"
  | "INVALID_TOTAL"
  | "USE_CREDIT"
  | "USE_COMMISSION"
  | "APPROVE_NEGATIVE_COMMISSION"
  | "CHOOSE_SURPLUS_DISPOSITION"
  | "MISSING_APPROVAL"
  | "READY";

export type PaymentMethodViolation = {
  bucket: PaymentBucketKey;
  label: string;
  plannedUsd: number;
  enteredUsd: number;
  excessUsd: number;
};

/**
 * כוונת קליטה — ההבחנה העסקית בין תשלום חלקי רגיל לניסיון סגירת מסמך.
 *
 * PARTIAL_PAYMENT — תשלום חלקי רגיל: נשמר כרגיל עם יתרה פתוחה,
 * ללא הפעלת מנגנון יתרת זכות / עמלות / עמלה שלילית.
 *
 * CLOSURE_ATTEMPT — ניסיון לסגור את המסמך: חובה לעבור את סולם הסגירה
 * (יתרת זכות → קיזוז עמלות → אישור עמלה שלילית) עד שהחוסר מטופל במלואו.
 */
export type SettlementIntent = "PARTIAL_PAYMENT" | "CLOSURE_ATTEMPT";

/**
 * הכלל הקנוני, היחיד במערכת, לקביעת כוונת הקליטה:
 *
 * הקליטה מסווגת CLOSURE_ATTEMPT כאשר מתקיים אחד מאלה:
 * 1. המשתמש ביקש סגירה מפורשת (איפוס יתרה, איפוס עמלה, סגירה עם עמלה) —
 *    `explicitClosureRequested`.
 * 2. אין חוסר — התשלום מכסה את מלוא החוב (או יותר). המסמך נסגר ממילא.
 *
 * בכל מקרה אחר הקליטה היא PARTIAL_PAYMENT — תשלום חלקי רגיל:
 * מותר לשלם פחות מהיתרה המתוכננת לאותו אמצעי, כל עוד לא חורגים מהיתרה
 * של האמצעי ולא עוברים לאמצעי אחר ללא עדכון הזמנה. לדוגמה:
 * תוכנן מזומן $500, הוזן מזומן $495 → תקין, נשאר $5 במזומן.
 *
 * מסמכים ללא תכנון אמצעים: אין ממה להסיק כוונת סגירה, ולכן חוסר נחשב
 * תשלום חלקי — סגירה מחייבת פעולה מפורשת של המשתמש.
 */
export function classifySettlementIntent(params: {
  plannedByMethod: PlannedBucketUsd[];
  enteredByMethod: EnteredBucketUsd[];
  totalDebtUsd: number;
  totalPaymentUsd: number;
  explicitClosureRequested?: boolean;
  eps?: number;
}): SettlementIntent {
  const eps = params.eps ?? PAYMENT_BUSINESS_EPS;
  if (params.explicitClosureRequested) return "CLOSURE_ATTEMPT";
  const shortageUsd = params.totalDebtUsd - params.totalPaymentUsd;
  if (shortageUsd <= eps) return "CLOSURE_ATTEMPT";
  return "PARTIAL_PAYMENT";
}

export type PaymentBusinessValidationInput = {
  plannedByMethod: PlannedBucketUsd[];
  enteredByMethod: EnteredBucketUsd[];
  totalDebtUsd: number;
  totalPaymentUsd: number;
  availableCreditUsd?: number;
  availableCommissionUsd?: number;
  /**
   * סגירה מפורשת שביקש המשתמש (איפוס יתרה / איפוס עמלה / סגירה עם עמלה).
   * הכוונה עצמה (חלקי מול סגירה) נקבעת ב-classifySettlementIntent — לא כאן.
   */
  explicitClosureRequested?: boolean;
  useCredit?: boolean;
  useCommission?: boolean;
  allowNegativeCommission?: boolean;
  /**
   * קליטת תשלום בשלב הראשון של זרימת save-first:
   * החוסר נשמר כחוב פתוח, והחלטת הסגירה נדחית לחלון הסיכום שלאחר השמירה.
   * כלל התאמת אמצעי התשלום וכללי העודף עדיין נאכפים לפני השמירה.
   */
  deferShortageResolution?: boolean;
  /**
   * נשמר לתאימות קלט בלבד. עודף מעל חוב פתוח אינו נשמר לפני בחירת טיפול.
   */
  deferSurplusDisposition?: boolean;
  surplusDisposition?: "credit" | "commission" | "forfeit" | null;
  /**
   * העברות חוב בין אמצעי תשלום שאושרו במפורש ע״י המשתמש.
   * כשקיימות — מיושמות על התכנון לפני אכיפת אמצעי התשלום.
   */
  approvedDebtTransfers?: Array<{
    fromBucket: PaymentBucketKey;
    toBucket: PaymentBucketKey;
    amountUsd: number;
    fromLabel?: string;
    toLabel?: string;
  }> | null;
  requiredApprovalGranted?: boolean;
  eps?: number;
};

export type PaymentBusinessDecision = {
  code: PaymentBusinessDecisionCode;
  ok: boolean;
  message: string;
  settlementIntent: SettlementIntent;
  methodViolations: PaymentMethodViolation[];
  totalDebtUsd: number;
  totalPaymentUsd: number;
  creditAppliedUsd: number;
  commissionAppliedUsd: number;
  shortageUsd: number;
  surplusUsd: number;
};

function nonNegative(value: number): number {
  return roundMoney2(Number.isFinite(value) ? Math.max(0, value) : 0);
}

/** הודעת החסימה הקנונית לחריגת אמצעי תשלום — זהה בכל מסלולי הקליטה. */
export function paymentMethodMismatchMessage(violations: PaymentMethodViolation[]): string {
  if (violations.length === 1) {
    const v = violations[0]!;
    if (v.plannedUsd <= PAYMENT_BUSINESS_EPS) {
      return (
        `אמצעי התשלום בפועל שונים מאמצעי התשלום שהוגדרו בהזמנה. ` +
        `ניסית לקלוט ${v.label} בסך $${v.enteredUsd.toFixed(2)}, אך ${v.label} לא תוכנן במסמך. ` +
        "יש לעדכן את חלוקת התשלום בהזמנה לפני הקליטה."
      );
    }
    return (
      `הסכום ב${v.label} גבוה ב־$${v.excessUsd.toFixed(2)} מהיתרה שהוגדרה לאמצעי זה בהזמנה. ` +
      "אם הלקוח שינה את חלוקת אמצעי התשלום, יש לעדכן קודם את ההזמנה."
    );
  }
  const detail = violations
    .map((v) => `${v.label}: תוכנן $${v.plannedUsd.toFixed(2)}, הוזן $${v.enteredUsd.toFixed(2)}`)
    .join(" · ");
  return (
    "אמצעי התשלום בפועל שונים מאמצעי התשלום שהוגדרו בהזמנה. " +
    "יש לעדכן את חלוקת התשלום בהזמנה לפני ביצוע קליטת התשלום." +
    (detail ? ` (${detail})` : "")
  );
}

export function validatePaymentMethods(
  plannedRows: PlannedBucketUsd[],
  enteredRows: EnteredBucketUsd[],
  eps: number,
): PaymentMethodViolation[] {
  // אכיפה מול יתרות פתוחות בלבד — אמצעי נעול (remaining=0) אינו מקבל תשלום אוטומטי.
  const openRows = plannedRows
    .filter((p) => p.remainingUsd > eps)
    .map((p) => ({ ...p, plannedUsd: p.remainingUsd }));
  if (openRows.length === 0) {
    // אין אמצעים פתוחים — כל הזנה תיחשב חריגה (אלא אם אין הזנה).
    // גם הזמנה בלי תכנון מפורט נחסמת עד התאמה; יתרת זכות בלי חוב נבדקת בנפרד.
    return enforceBreakdownAgainstEntered(
      plannedRows.map((p) => ({ ...p, remainingUsd: 0, plannedUsd: 0 })),
      enteredRows,
      eps,
    ).map((violation) => ({
      bucket: violation.bucket,
      label: PAYMENT_BUCKET_LABELS[violation.bucket],
      plannedUsd: violation.allowedUsd,
      enteredUsd: violation.enteredUsd,
      excessUsd: violation.excessUsd,
    }));
  }
  return enforceBreakdownAgainstEntered(openRows, enteredRows, eps).map((violation) => ({
    bucket: violation.bucket,
    label: PAYMENT_BUCKET_LABELS[violation.bucket],
    plannedUsd: violation.allowedUsd,
    enteredUsd: violation.enteredUsd,
    excessUsd: violation.excessUsd,
  }));
}

function applyApprovedTransfersToPlanned(
  plannedRows: PlannedBucketUsd[],
  transfers: NonNullable<PaymentBusinessValidationInput["approvedDebtTransfers"]>,
  eps: number,
): PlannedBucketUsd[] {
  if (!transfers || transfers.length === 0) return plannedRows;
  const map = new Map(plannedRows.map((p) => [p.bucket, { ...p }]));
  for (const t of transfers) {
    if (t.amountUsd <= eps) continue;
    const from = map.get(t.fromBucket);
    if (!from || from.remainingUsd <= eps) continue;
    const take = roundMoney2(Math.min(from.remainingUsd, t.amountUsd));
    from.remainingUsd = roundMoney2(from.remainingUsd - take);
    const to =
      map.get(t.toBucket) ??
      ({
        bucket: t.toBucket,
        label: t.toLabel ?? PAYMENT_BUCKET_LABELS[t.toBucket],
        plannedUsd: 0,
        remainingUsd: 0,
      } satisfies PlannedBucketUsd);
    to.remainingUsd = roundMoney2(to.remainingUsd + take);
    to.plannedUsd = roundMoney2(Math.max(to.plannedUsd, to.remainingUsd));
    map.set(t.fromBucket, from);
    map.set(t.toBucket, to);
  }
  return [...map.values()];
}

/**
 * עודף טהור מעל חוב שנסגר במלואו — לא חריגת אמצעי.
 * תואם ל-classifyMethodIntakeGate בצד הלקוח:
 * כל האמצעים הפתוחים שולמו (אין אמצעי פתוח שלא הוזן), והתשלום > החוב.
 */
export function canTreatMethodViolationsAsPureSurplus(params: {
  plannedByMethod: PlannedBucketUsd[];
  enteredByMethod: EnteredBucketUsd[];
  totalDebtUsd: number;
  totalPaymentUsd: number;
  eps?: number;
}): boolean {
  const eps = params.eps ?? PAYMENT_BUSINESS_EPS;
  const plannedOpenUsd = params.plannedByMethod.reduce(
    (sum, row) => sum + Math.max(0, row.remainingUsd),
    0,
  );
  // אין חוב פתוח ואין אמצעי מתוכנן פתוח — הקליטה נשמרת כיתרת זכות.
  if (params.totalDebtUsd <= eps && plannedOpenUsd <= eps) return params.totalPaymentUsd > eps;
  const surplusUsd = roundMoney2(Math.max(0, params.totalPaymentUsd - params.totalDebtUsd));
  if (params.totalPaymentUsd < params.totalDebtUsd - eps || surplusUsd <= eps) return false;
  const enteredMap = new Map(
    params.enteredByMethod.map((e) => [e.bucket, e.enteredUsd] as const),
  );
  const plannedOpen = params.plannedByMethod.filter((p) => p.remainingUsd > eps);
  const hasUnplannedEntered = params.enteredByMethod.some((entered) => {
    if (entered.enteredUsd <= eps) return false;
    const plan = plannedOpen.find((p) => p.bucket === entered.bucket);
    return !plan || plan.remainingUsd <= eps;
  });
  if (hasUnplannedEntered) return false;
  const openUnpaidOtherMethod = plannedOpen.some((p) => {
    if (p.remainingUsd <= eps) return false;
    return (enteredMap.get(p.bucket) ?? 0) <= eps;
  });
  return !openUnpaidOtherMethod;
}

/**
 * מקור אמת יחיד להחלטה אם קליטת תשלום רשאית להגיע ל-FIFO ולשמירה.
 *
 * סדר החוקים קבוע:
 * אמצעי תשלום → סכום כולל → חוסר → יתרת זכות → עמלות →
 * עמלה שלילית → עודף → אישורים → READY.
 */
export function evaluatePaymentBusinessRules(
  input: PaymentBusinessValidationInput,
): PaymentBusinessDecision {
  const eps = input.eps ?? PAYMENT_BUSINESS_EPS;
  const totalDebtUsd = nonNegative(input.totalDebtUsd);
  const totalPaymentUsd = nonNegative(input.totalPaymentUsd);
  // אין העברת חוב בין אמצעים — אכיפה מול התכנון המקורי בלבד.
  // שינוי אמצעי מתוכנן נעשה במסך «אמצעי תשלום מתוכננים», לא בזמן קליטה.
  // approvedDebtTransfers נשאר בטיפוס לתאימות לאחור אך אינו מיושם.
  const plannedRows = input.plannedByMethod;
  const violations = validatePaymentMethods(plannedRows, input.enteredByMethod, eps);

  const settlementIntent = classifySettlementIntent({
    plannedByMethod: plannedRows,
    enteredByMethod: input.enteredByMethod,
    totalDebtUsd,
    totalPaymentUsd,
    explicitClosureRequested: input.explicitClosureRequested,
    eps,
  });

  const result = (
    code: PaymentBusinessDecisionCode,
    message: string,
    values: Partial<
      Pick<
        PaymentBusinessDecision,
        "creditAppliedUsd" | "commissionAppliedUsd" | "shortageUsd" | "surplusUsd"
      >
    > = {},
  ): PaymentBusinessDecision => ({
    code,
    ok: code === "READY",
    message,
    settlementIntent,
    methodViolations: violations,
    totalDebtUsd,
    totalPaymentUsd,
    creditAppliedUsd: values.creditAppliedUsd ?? 0,
    commissionAppliedUsd: values.commissionAppliedUsd ?? 0,
    shortageUsd: values.shortageUsd ?? 0,
    surplusUsd: values.surplusUsd ?? 0,
  });

  // חריגת אמצעי — חסימה, למעט עודף טהור לאחר סגירת כל החוב
  // (אותו כלל כמו classifyMethodIntakeGate בצד הלקוח). אחרת Confirm של
  // "הוספה לעמלות" נחסם בשרת אחרי שה-Modal כבר הציג Preview תקין.
  if (
    violations.length > 0 &&
    !canTreatMethodViolationsAsPureSurplus({
      plannedByMethod: plannedRows,
      enteredByMethod: input.enteredByMethod,
      totalDebtUsd,
      totalPaymentUsd,
      eps,
    })
  ) {
    return result("INVALID_METHODS", paymentMethodMismatchMessage(violations));
  }

  if (totalPaymentUsd <= eps) {
    return result("INVALID_TOTAL", "יש להזין סכום תשלום תקין");
  }

  let shortageUsd = roundMoney2(Math.max(0, totalDebtUsd - totalPaymentUsd));
  const overpayment = computePaymentOverpayment(totalDebtUsd, totalPaymentUsd, eps);
  const surplusUsd = overpayment.overpaymentUsd;
  let creditAppliedUsd = 0;
  let commissionAppliedUsd = 0;
  // סולם הסגירה (זכות → עמלות → עמלה שלילית) מופעל אך ורק בניסיון סגירה.
  const mustSettleShortage =
    settlementIntent === "CLOSURE_ATTEMPT" && !input.deferShortageResolution;

  if (shortageUsd > eps) {
    const availableCreditUsd = nonNegative(input.availableCreditUsd ?? 0);
    if (mustSettleShortage && availableCreditUsd > eps && !input.useCredit) {
      return result("USE_CREDIT", "קיימת יתרת זכות. יש לבחור אם להשתמש בה לפני המשך הקליטה.", {
        shortageUsd,
      });
    }
    if (input.useCredit) {
      creditAppliedUsd = roundMoney2(Math.min(shortageUsd, availableCreditUsd));
      shortageUsd = roundMoney2(Math.max(0, shortageUsd - creditAppliedUsd));
    }
  }

  if (shortageUsd > eps) {
    const availableCommissionUsd = nonNegative(input.availableCommissionUsd ?? 0);
    if (mustSettleShortage && availableCommissionUsd > eps && !input.useCommission) {
      return result("USE_COMMISSION", "לאחר קיזוז יתרת הזכות נשאר חוסר. יש לבחור אם לקזז אותו מעמלות.", {
        creditAppliedUsd,
        shortageUsd,
      });
    }
    if (input.useCommission) {
      commissionAppliedUsd = roundMoney2(Math.min(shortageUsd, availableCommissionUsd));
      shortageUsd = roundMoney2(Math.max(0, shortageUsd - commissionAppliedUsd));
    }
  }

  if (mustSettleShortage && shortageUsd > eps && !input.allowNegativeCommission) {
    return result(
      "APPROVE_NEGATIVE_COMMISSION",
      "אין מספיק יתרת זכות או עמלות לסגירת החוסר. נדרש אישור לעמלה שלילית.",
      { creditAppliedUsd, commissionAppliedUsd, shortageUsd },
    );
  }

  if (overpayment.hasOverpayment && !input.surplusDisposition) {
    return result(
      "CHOOSE_SURPLUS_DISPOSITION",
      paymentOverpaymentApprovalMessage(surplusUsd),
      { creditAppliedUsd, commissionAppliedUsd, shortageUsd, surplusUsd },
    );
  }

  // אישור מורשה נדרש רק לעמלה שלילית — הוספת עודף לעמלות מותרת לכל מקבל תשלומים.
  if (input.allowNegativeCommission && input.requiredApprovalGranted === false) {
    return result("MISSING_APPROVAL", "נדרש אישור משתמש מורשה להשלמת הפעולה.", {
      creditAppliedUsd,
      commissionAppliedUsd,
      shortageUsd,
      surplusUsd,
    });
  }

  return result("READY", "כל חוקי קליטת התשלום עברו בהצלחה.", {
    creditAppliedUsd,
    commissionAppliedUsd,
    shortageUsd,
    surplusUsd,
  });
}
