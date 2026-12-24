export type AdminFreeWindowGeometry = {
  x: number;
  y: number;
  w: number;
  h: number;
  maximized: boolean;
};

export type ViewportSize = {
  width: number;
  height: number;
};

export type ResizeEdge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

const MARGIN = 8;
const MIN_W = 640;
const MIN_H = 420;

function finite(n: unknown, fallback: number): number {
  return typeof n === "number" && Number.isFinite(n) ? n : fallback;
}

export function defaultAdminFreeWindowGeometry(viewport: ViewportSize): AdminFreeWindowGeometry {
  const w = Math.min(Math.max(MIN_W, Math.round(viewport.width * 0.94)), Math.max(MIN_W, viewport.width - MARGIN * 2));
  const h = Math.min(Math.max(MIN_H, Math.round(viewport.height * 0.9)), Math.max(MIN_H, viewport.height - MARGIN * 2));
  return clampAdminFreeWindowGeometry(
    {
      x: Math.round((viewport.width - w) / 2),
      y: Math.round((viewport.height - h) / 2),
      w,
      h,
      maximized: false,
    },
    viewport,
  );
}

export function maximizedAdminFreeWindowGeometry(viewport: ViewportSize): AdminFreeWindowGeometry {
  return {
    x: MARGIN,
    y: MARGIN,
    w: Math.max(MIN_W, viewport.width - MARGIN * 2),
    h: Math.max(MIN_H, viewport.height - MARGIN * 2),
    maximized: true,
  };
}

export function clampAdminFreeWindowGeometry(
  raw: Partial<AdminFreeWindowGeometry> | null | undefined,
  viewport: ViewportSize,
): AdminFreeWindowGeometry {
  const maxW = Math.max(320, viewport.width - MARGIN * 2);
  const maxH = Math.max(280, viewport.height - MARGIN * 2);
  const minW = Math.min(MIN_W, maxW);
  const minH = Math.min(MIN_H, maxH);
  const w = Math.min(maxW, Math.max(minW, Math.round(finite(raw?.w, maxW))));
  const h = Math.min(maxH, Math.max(minH, Math.round(finite(raw?.h, maxH))));
  const x = Math.min(viewport.width - MARGIN - w, Math.max(MARGIN, Math.round(finite(raw?.x, MARGIN))));
  const y = Math.min(viewport.height - MARGIN - h, Math.max(MARGIN, Math.round(finite(raw?.y, MARGIN))));
  return {
    x,
    y,
    w,
    h,
    maximized: Boolean(raw?.maximized),
  };
}

export function readPreferredAdminFreeWindowGeometry(
  storageKey: string,
  viewport: ViewportSize,
): AdminFreeWindowGeometry {
  const fallback = defaultAdminFreeWindowGeometry(viewport);
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<AdminFreeWindowGeometry>;
    return {
      x: Math.round(finite(parsed.x, fallback.x)),
      y: Math.round(finite(parsed.y, fallback.y)),
      w: Math.round(finite(parsed.w, fallback.w)),
      h: Math.round(finite(parsed.h, fallback.h)),
      maximized: Boolean(parsed.maximized),
    };
  } catch {
    return fallback;
  }
}

export function displayAdminFreeWindowGeometry(
  preferred: AdminFreeWindowGeometry,
  viewport: ViewportSize,
): AdminFreeWindowGeometry {
  return preferred.maximized
    ? maximizedAdminFreeWindowGeometry(viewport)
    : clampAdminFreeWindowGeometry(preferred, viewport);
}

export function writeAdminFreeWindowGeometry(storageKey: string, geometry: AdminFreeWindowGeometry): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(geometry));
  } catch {
    /* ignore quota / private mode */
  }
}

export function resizeAdminFreeWindowGeometry(
  start: AdminFreeWindowGeometry,
  edge: ResizeEdge,
  dx: number,
  dy: number,
  viewport: ViewportSize,
): AdminFreeWindowGeometry {
  let { x, y, w, h } = start;
  if (edge.includes("e")) w = start.w + dx;
  if (edge.includes("s")) h = start.h + dy;
  if (edge.includes("w")) {
    w = start.w - dx;
    x = start.x + dx;
  }
  if (edge.includes("n")) {
    h = start.h - dy;
    y = start.y + dy;
  }
  return clampAdminFreeWindowGeometry({ x, y, w, h, maximized: false }, viewport);
}
