import { OS } from "@/lib/order-status-slugs";
import type { OrdersKpiFilterKey } from "@/lib/orders-status-kpi-filter";

/** מבוטלות מוצגות רק כשמסנן מבוטל נבחר במפורש — ריבוע KPI או סטטוס מתקדם. */
export function ordersListExplicitlyRequestsCancelled(input: {
  kpiKeys?: readonly OrdersKpiFilterKey[] | null;
  statusValues?: readonly string[] | null;
}): boolean {
  if (input.kpiKeys?.includes("cancelled")) return true;
  return (input.statusValues ?? []).some((status) => status.trim() === OS.CANCELLED);
}

export function orderVisibleInOrdersListView(
  status: string | null | undefined,
  explicitCancelled: boolean,
): boolean {
  if (explicitCancelled) return true;
  return (status ?? "").trim() !== OS.CANCELLED;
}

export function ordersListCancelledExclusionWhere(
  explicitCancelled: boolean,
): { status: { not: typeof OS.CANCELLED } } | undefined {
  if (explicitCancelled) return undefined;
  return { status: { not: OS.CANCELLED } };
}
