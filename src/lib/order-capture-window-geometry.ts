import {
  clampAdminFreeWindowGeometry,
  defaultAdminFreeWindowGeometry,
  displayAdminFreeWindowGeometry,
  maximizedAdminFreeWindowGeometry,
  readPreferredAdminFreeWindowGeometry,
  resizeAdminFreeWindowGeometry,
  writeAdminFreeWindowGeometry,
  type AdminFreeWindowGeometry,
  type ResizeEdge,
  type ViewportSize,
} from "@/lib/admin-free-window-geometry";

export const ORDER_CAPTURE_WINDOW_STORAGE_KEY = "wego-order-capture-window";

export type OrderCaptureWindowGeometry = AdminFreeWindowGeometry;
export type { ResizeEdge, ViewportSize };

export function defaultOrderCaptureWindowGeometry(viewport: ViewportSize): OrderCaptureWindowGeometry {
  return defaultAdminFreeWindowGeometry(viewport);
}

export function maximizedOrderCaptureWindowGeometry(viewport: ViewportSize): OrderCaptureWindowGeometry {
  return maximizedAdminFreeWindowGeometry(viewport);
}

export function clampOrderCaptureWindowGeometry(
  raw: Partial<OrderCaptureWindowGeometry> | null | undefined,
  viewport: ViewportSize,
): OrderCaptureWindowGeometry {
  return clampAdminFreeWindowGeometry(raw, viewport);
}

export function readPreferredOrderCaptureWindowGeometry(viewport: ViewportSize): OrderCaptureWindowGeometry {
  return readPreferredAdminFreeWindowGeometry(ORDER_CAPTURE_WINDOW_STORAGE_KEY, viewport);
}

export function displayOrderCaptureWindowGeometry(
  preferred: OrderCaptureWindowGeometry,
  viewport: ViewportSize,
): OrderCaptureWindowGeometry {
  return displayAdminFreeWindowGeometry(preferred, viewport);
}

export function readOrderCaptureWindowGeometry(viewport: ViewportSize): OrderCaptureWindowGeometry {
  return displayOrderCaptureWindowGeometry(readPreferredOrderCaptureWindowGeometry(viewport), viewport);
}

export function writeOrderCaptureWindowGeometry(geometry: OrderCaptureWindowGeometry): void {
  writeAdminFreeWindowGeometry(ORDER_CAPTURE_WINDOW_STORAGE_KEY, geometry);
}

export function resizeOrderCaptureWindowGeometry(
  start: OrderCaptureWindowGeometry,
  edge: ResizeEdge,
  dx: number,
  dy: number,
  viewport: ViewportSize,
): OrderCaptureWindowGeometry {
  return resizeAdminFreeWindowGeometry(start, edge, dx, dy, viewport);
}
