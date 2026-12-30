import { ORDER_OPERATION_COMPLETED_READONLY_ERROR } from "@/lib/order-completion-lock";
import { OS } from "@/lib/order-status-slugs";

/** משך פתיחת נעילה לאחר אישור מנהל (ברירת מחדל: 30 דקות) */
export const ORDER_EDIT_UNLOCK_DURATION_MS = 30 * 60 * 1000;

export const ORDER_EXECUTED_EMPLOYEE_EDIT_DENIED = "הזמנה בסטטוס בוצע ניתנת לעריכה למנהל בלבד";

export const ORDER_CANCELLED_EDIT_DENIED =
  "הזמנה במצב ״מבוטל״ נעולה לעריכה. נדרש אישור מנהל — שלחו בקשת עריכה מהמסך.";

/**
 * אישור מנהל לפני עריכה נשאר רק להזמנה מבוטלת.
 * «בוצע» (COMPLETED) אינו «הושלם» (isCompleted).
 */
export function orderStatusRequiresEditApproval(status: string): boolean {
  return status === OS.CANCELLED;
}

export function hasActiveEditUnlock(params: {
  editUnlockedForUserId: string | null;
  editUnlockedUntil: Date | null;
  viewerUserId: string;
}): boolean {
  if (!params.editUnlockedForUserId || !params.editUnlockedUntil) return false;
  if (params.editUnlockedForUserId !== params.viewerUserId) return false;
  return params.editUnlockedUntil.getTime() > Date.now();
}

export type OrderEditActor = {
  id: string;
  role: "ADMIN" | "EMPLOYEE";
};

export type OrderEditAccessOrder = {
  status: string;
  isCompleted?: boolean | null;
  editUnlockedForUserId?: string | null;
  editUnlockedUntil?: Date | null;
  /** עובד שכבר קיבל אישור זמני לעריכת הזמנה מבוטלת */
  cancelledEditUnlocked?: boolean;
};

/**
 * מקור הרשאות עריכת הזמנה.
 * הושלם: חסום לכולם. בוצע: מנהל בלבד. מבוטל: האישור הקיים. יתר הסטטוסים: ללא נעילת סטטוס.
 */
export function orderEditDeniedReason(
  user: OrderEditActor,
  order: OrderEditAccessOrder,
): string | null {
  if (order.isCompleted === true) return ORDER_OPERATION_COMPLETED_READONLY_ERROR;
  if ((order.status ?? "").trim() === OS.COMPLETED && user.role !== "ADMIN") {
    return ORDER_EXECUTED_EMPLOYEE_EDIT_DENIED;
  }
  if (!orderStatusRequiresEditApproval(order.status)) return null;
  if (user.role === "ADMIN") return null;
  const unlocked =
    order.cancelledEditUnlocked === true ||
    hasActiveEditUnlock({
      editUnlockedForUserId: order.editUnlockedForUserId ?? null,
      editUnlockedUntil: order.editUnlockedUntil ?? null,
      viewerUserId: user.id,
    });
  return unlocked ? null : ORDER_CANCELLED_EDIT_DENIED;
}

export function canUserEditOrder(user: OrderEditActor, order: OrderEditAccessOrder): boolean {
  return orderEditDeniedReason(user, order) == null;
}

/** תאימות לקריאות הקיימות. «בוצע» אינו נפתח לעובד גם אחרי אישור זמני. */
export function canUserEditCompletedOrder(user: OrderEditActor, order: OrderEditAccessOrder): boolean {
  return canUserEditOrder(user, order);
}

export type OrderEditUnlockFields = OrderEditAccessOrder & {
  editUnlockedForUserId: string | null;
  editUnlockedUntil: Date | null;
};

export { orderSensitiveStatusHe } from "@/constants/order-status";
