/** הודעת משתמש קבועה — בלי Prisma, SQL או פרטי חיבור. */
export const ORDERS_LIST_LOAD_ERROR = "לא ניתן לטעון את רשימת ההזמנות כרגע.";
export const ORDERS_LIST_STALE_ERROR = "הנתונים המוצגים טרם עודכנו.";

export const ORDERS_LIST_LOAD_ERROR_HE = ORDERS_LIST_LOAD_ERROR;
export const ORDERS_LIST_STALE_ERROR_HE = ORDERS_LIST_STALE_ERROR;

export function ordersListUserErrorMessage(_err?: unknown): string {
  return ORDERS_LIST_LOAD_ERROR;
}

export function publicOrdersListLoadError(_err?: unknown): string {
  return ORDERS_LIST_LOAD_ERROR;
}

export function logOrdersListLoadFailure(scope: string, err: unknown): void {
  console.error(`[orders-list] ${scope}`, err);
}
