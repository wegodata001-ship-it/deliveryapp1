/** שיוך מסמכי טיוטה רק אם הועלו קבצים — בלי server action מיותר אחרי שמירה */
export function shouldAttachDraftDocumentsAfterSave(draftDocCount: number): boolean {
  return draftDocCount > 0;
}

/**
 * יתרת תוכנית תשלום להזמנה חדשה.
 * בזמן יצירה החישוב הישן רץ על חיבור נפרד ולא רואה את ההזמנה שטרם נשמרה,
 * ולכן היתרה שנשמרת היא total−paid עם paid=0. אותה תוצאה, בלי שאילתת גבייה כבדה.
 */
export function freshCapturePaymentPlanRemainingUsd(totalUsd: number): number {
  const n = Number(totalUsd);
  if (!Number.isFinite(n)) return 0;
  return Math.round(Math.max(0, n) * 100) / 100;
}
