"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import {
  WEGO_ORDER_COMPLETION_CHANGED_EVENT,
  type OrderCompletionChangedDetail,
} from "@/lib/orders-list-refresh-bus";

export function OrderCompletionLiveRefresh({ orderId }: { orderId: string }) {
  const router = useRouter();

  useEffect(() => {
    const onCompletionChanged = (event: Event) => {
      const detail = (event as CustomEvent<OrderCompletionChangedDetail>).detail;
      if (!detail || detail.orderId !== orderId) return;
      router.refresh();
    };
    window.addEventListener(WEGO_ORDER_COMPLETION_CHANGED_EVENT, onCompletionChanged);
    return () => window.removeEventListener(WEGO_ORDER_COMPLETION_CHANGED_EVENT, onCompletionChanged);
  }, [orderId, router]);

  return null;
}
