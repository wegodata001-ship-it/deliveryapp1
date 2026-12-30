import "server-only";

import {
  HISTORICAL_OPEN_ORDER_DELETED_NOTICE,
  HISTORICAL_OPEN_ORDER_FINANCE_BLOCKED_MESSAGE,
  HISTORICAL_OPEN_ORDER_NOT_SAVED_MESSAGE,
  isOpenStatus,
  shouldHardDeleteExistingOpenOrderInClosedWeek,
  shouldRejectNewOpenOrderInClosedWeek,
} from "@/lib/historical-week-order-status";
import { hardDeleteOrderChangingToOpenInClosedWeek } from "@/lib/week-open-order-auto-cancel";
import { deriveAhWeekCodeFromOrderDateYmd } from "@/lib/weeks/order-week-dates";
import { formatLocalYmd } from "@/lib/work-week";

export function rejectNewHistoricalOpenOrder(input: {
  status: string | null | undefined;
  orderWeekCode: string | null | undefined;
}): { ok: false; error: string } | null {
  if (!shouldRejectNewOpenOrderInClosedWeek(input)) return null;
  return { ok: false, error: HISTORICAL_OPEN_ORDER_NOT_SAVED_MESSAGE };
}

export function resolveOrderWeekCodeForHistoricalRule(input: {
  weekCode?: string | null;
  orderDate?: Date | null;
}): string | null {
  const fromCode = (input.weekCode ?? "").trim();
  if (fromCode) return fromCode;
  if (!input.orderDate) return null;
  return deriveAhWeekCodeFromOrderDateYmd(formatLocalYmd(input.orderDate));
}

export async function applyHistoricalOpenStatusOnExistingOrder(input: {
  orderId: string;
  nextStatus: string;
  currentStatus: string;
  weekCode?: string | null;
  orderDate?: Date | null;
  actor: { userId: string | null; fullName: string };
  dryRun?: boolean;
}): Promise<
  | { action: "allow" }
  | { action: "deleted"; notice: string }
  | { action: "blocked"; error: string }
> {
  const weekCode = resolveOrderWeekCodeForHistoricalRule(input);
  if (
    !shouldHardDeleteExistingOpenOrderInClosedWeek({
      nextStatus: input.nextStatus,
      orderWeekCode: weekCode,
    })
  ) {
    return { action: "allow" };
  }

  if (input.dryRun) {
    return { action: "blocked", error: HISTORICAL_OPEN_ORDER_NOT_SAVED_MESSAGE };
  }

  const result = await hardDeleteOrderChangingToOpenInClosedWeek(input.orderId, input.actor);
  if (result === "deleted") {
    return { action: "deleted", notice: HISTORICAL_OPEN_ORDER_DELETED_NOTICE };
  }
  if (result === "blocked") {
    if (isOpenStatus(input.currentStatus)) return { action: "allow" };
    return { action: "blocked", error: HISTORICAL_OPEN_ORDER_FINANCE_BLOCKED_MESSAGE };
  }
  return { action: "blocked", error: "הזמנה לא נמצאה" };
}
