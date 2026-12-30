export const WEGO_ORDERS_LIST_REFRESH_EVENT = "wego:orders-list-refresh";
export const WEGO_ORDER_COMPLETION_CHANGED_EVENT = "wego:order-completion-changed";

export type OrdersListRefreshDetail = {
  orderId?: string | null;
  orderNumber?: string | null;
};

export type OrderCompletionChangedDetail = {
  orderId: string;
  isCompleted: boolean;
};

/** מודיע למסך רשימת הזמנות לרענון אחרי יצירה/עריכה/תשלום */
export function dispatchOrdersListRefresh(detail: OrdersListRefreshDetail = {}): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<OrdersListRefreshDetail>(WEGO_ORDERS_LIST_REFRESH_EVENT, { detail }),
  );
}

/** מודיע לחלון העריכה ולדף ההזמנה שהסימון הושלם השתנה בשרת */
export function dispatchOrderCompletionChanged(detail: OrderCompletionChangedDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<OrderCompletionChangedDetail>(WEGO_ORDER_COMPLETION_CHANGED_EVENT, { detail }),
  );
}
