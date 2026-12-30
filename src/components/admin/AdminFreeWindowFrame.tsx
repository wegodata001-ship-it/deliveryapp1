"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { Maximize2, Minus, Minimize2 } from "lucide-react";
import {
  clampAdminFreeWindowGeometry,
  clampMinimizedAdminFreeWindowGeometry,
  displayAdminFreeWindowGeometry,
  maximizedAdminFreeWindowGeometry,
  minimizedAdminFreeWindowGeometry,
  readPreferredAdminFreeWindowGeometry,
  resizeAdminFreeWindowGeometry,
  writeAdminFreeWindowGeometry,
  type AdminFreeWindowGeometry,
  type ResizeEdge,
  type ViewportSize,
} from "@/lib/admin-free-window-geometry";

const EDGES: ResizeEdge[] = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];
const MOBILE_MAX_WIDTH = 720;

type Props = {
  title: ReactNode;
  isTop: boolean;
  onClose: () => void;
  storageKey: string;
  panelClassName?: string;
  bodyClassName?: string;
  allowMinimize?: boolean;
  defaultGeometry?: (viewport: ViewportSize) => AdminFreeWindowGeometry;
  onFocus?: () => void;
  children: ReactNode;
};

function viewportSize() {
  return { width: window.innerWidth, height: window.innerHeight };
}

function isMobileViewport(viewport = viewportSize()) {
  return viewport.width < MOBILE_MAX_WIDTH;
}

export function AdminFreeWindowFrame({
  title,
  isTop,
  onClose,
  storageKey,
  panelClassName,
  bodyClassName,
  allowMinimize = true,
  defaultGeometry,
  onFocus,
  children,
}: Props) {
  const [geometry, setGeometry] = useState<AdminFreeWindowGeometry | null>(null);
  const [minimized, setMinimized] = useState(false);
  const [mobile, setMobile] = useState(false);
  const restoreRef = useRef<AdminFreeWindowGeometry | null>(null);
  const minimizeRestoreRef = useRef<AdminFreeWindowGeometry | null>(null);
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; origin: AdminFreeWindowGeometry } | null>(
    null,
  );
  const resizeRef = useRef<{
    pointerId: number;
    edge: ResizeEdge;
    startX: number;
    startY: number;
    origin: AdminFreeWindowGeometry;
  } | null>(null);
  const preferredRef = useRef<AdminFreeWindowGeometry | null>(null);

  const persist = useCallback(
    (next: AdminFreeWindowGeometry) => {
      preferredRef.current = next;
      const viewport = viewportSize();
      setGeometry(isMobileViewport(viewport) ? maximizedAdminFreeWindowGeometry(viewport) : displayAdminFreeWindowGeometry(next, viewport));
      writeAdminFreeWindowGeometry(storageKey, next);
    },
    [storageKey],
  );

  useLayoutEffect(() => {
    const viewport = viewportSize();
    const mobileNow = isMobileViewport(viewport);
    setMobile(mobileNow);
    const preferred = readPreferredAdminFreeWindowGeometry(
      storageKey,
      viewport,
      defaultGeometry?.(viewport),
    );
    preferredRef.current = preferred;
    if (preferred.maximized) {
      restoreRef.current = clampAdminFreeWindowGeometry({ ...preferred, maximized: false }, viewport);
    }
    setGeometry(mobileNow ? maximizedAdminFreeWindowGeometry(viewport) : displayAdminFreeWindowGeometry(preferred, viewport));
  }, [storageKey, defaultGeometry]);

  useEffect(() => {
    const onResize = () => {
      const viewport = viewportSize();
      const mobileNow = isMobileViewport(viewport);
      setMobile(mobileNow);
      const preferred = preferredRef.current;
      if (!preferred) return;
      if (mobileNow) {
        setGeometry(maximizedAdminFreeWindowGeometry(viewport));
        return;
      }
      if (minimized) {
        setGeometry((current) =>
          clampMinimizedAdminFreeWindowGeometry(current ?? preferred, viewport),
        );
        return;
      }
      setGeometry(displayAdminFreeWindowGeometry(preferred, viewport));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [minimized]);

  useEffect(() => {
    const onPointerMove = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (drag && drag.pointerId === event.pointerId) {
        const next = {
          ...drag.origin,
          x: drag.origin.x + (event.clientX - drag.startX),
          y: drag.origin.y + (event.clientY - drag.startY),
          maximized: false,
        };
        setGeometry(
          drag.origin.h <= 60
            ? clampMinimizedAdminFreeWindowGeometry(next, viewportSize())
            : clampAdminFreeWindowGeometry(next, viewportSize()),
        );
        return;
      }
      const resize = resizeRef.current;
      if (!resize || resize.pointerId !== event.pointerId) return;
      setGeometry(
        resizeAdminFreeWindowGeometry(
          resize.origin,
          resize.edge,
          event.clientX - resize.startX,
          event.clientY - resize.startY,
          viewportSize(),
        ),
      );
    };
    const onPointerUp = (event: PointerEvent) => {
      const drag = dragRef.current;
      const resize = resizeRef.current;
      if (drag && drag.pointerId === event.pointerId) dragRef.current = null;
      if (resize && resize.pointerId === event.pointerId) resizeRef.current = null;
      if ((drag && drag.pointerId === event.pointerId) || (resize && resize.pointerId === event.pointerId)) {
        setGeometry((current) => {
          if (current && current.h > 60) {
            preferredRef.current = current;
            writeAdminFreeWindowGeometry(storageKey, current);
          } else if (current && minimizeRestoreRef.current) {
            minimizeRestoreRef.current = {
              ...minimizeRestoreRef.current,
              x: current.x,
              y: current.y,
            };
          }
          return current;
        });
      }
    };
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    };
  }, [storageKey]);

  const toggleMinimize = () => {
    if (!geometry || !allowMinimize || mobile) return;
    if (minimized) {
      const restored = minimizeRestoreRef.current ?? preferredRef.current ?? { ...geometry, maximized: false };
      setMinimized(false);
      if (restored.maximized) {
        persist(maximizedAdminFreeWindowGeometry(viewportSize()));
        return;
      }
      persist({ ...clampAdminFreeWindowGeometry(restored, viewportSize()), maximized: false });
      return;
    }
    minimizeRestoreRef.current = preferredRef.current ?? { ...geometry, maximized: Boolean(geometry.maximized) };
    setMinimized(true);
    setGeometry(minimizedAdminFreeWindowGeometry(geometry, viewportSize()));
  };

  const onHeaderPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    onFocus?.();
    if (!geometry) return;
    if ((event.target as HTMLElement).closest("button")) return;
    if (minimized) {
      event.preventDefault();
      toggleMinimize();
      return;
    }
    if (geometry.maximized || mobile || !isTop) return;
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* capture is optional; window listeners continue the drag */
    }
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      origin: geometry,
    };
  };

  const onHeaderPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const next = {
      ...drag.origin,
      x: drag.origin.x + (event.clientX - drag.startX),
      y: drag.origin.y + (event.clientY - drag.startY),
      maximized: false,
    };
    setGeometry(
      minimized
        ? clampMinimizedAdminFreeWindowGeometry(next, viewportSize())
        : clampAdminFreeWindowGeometry(next, viewportSize()),
    );
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setGeometry((current) => {
      if (current && !minimized) {
        preferredRef.current = current;
        writeAdminFreeWindowGeometry(storageKey, current);
      } else if (current && minimized && minimizeRestoreRef.current) {
        minimizeRestoreRef.current = {
          ...minimizeRestoreRef.current,
          x: current.x,
          y: current.y,
        };
      }
      return current;
    });
  };

  const onResizePointerDown = (edge: ResizeEdge, event: ReactPointerEvent<HTMLDivElement>) => {
    if (!geometry || geometry.maximized || minimized || mobile || !isTop) return;
    event.preventDefault();
    event.stopPropagation();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* capture is optional; window listeners continue the resize */
    }
    resizeRef.current = {
      pointerId: event.pointerId,
      edge,
      startX: event.clientX,
      startY: event.clientY,
      origin: geometry,
    };
  };

  const onResizePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const resize = resizeRef.current;
    if (!resize || resize.pointerId !== event.pointerId) return;
    setGeometry(
      resizeAdminFreeWindowGeometry(
        resize.origin,
        resize.edge,
        event.clientX - resize.startX,
        event.clientY - resize.startY,
        viewportSize(),
      ),
    );
  };

  const endResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    const resize = resizeRef.current;
    if (!resize || resize.pointerId !== event.pointerId) return;
    resizeRef.current = null;
    setGeometry((current) => {
      if (current) {
        preferredRef.current = current;
        writeAdminFreeWindowGeometry(storageKey, current);
      }
      return current;
    });
  };

  const toggleMaximize = () => {
    if (!geometry || mobile) return;
    const base = minimized
      ? (minimizeRestoreRef.current ?? preferredRef.current ?? geometry)
      : geometry;
    if (minimized) {
      setMinimized(false);
      restoreRef.current = { ...base, maximized: false };
      persist(maximizedAdminFreeWindowGeometry(viewportSize()));
      return;
    }
    if (geometry.maximized) {
      const restored = clampAdminFreeWindowGeometry(
        restoreRef.current ?? { ...geometry, maximized: false },
        viewportSize(),
      );
      persist({ ...restored, maximized: false });
      return;
    }
    restoreRef.current = { ...geometry, maximized: false };
    persist(maximizedAdminFreeWindowGeometry(viewportSize()));
  };

  const displayGeometry =
    geometry && minimized ? clampMinimizedAdminFreeWindowGeometry(geometry, viewportSize()) : geometry;
  const style: CSSProperties | undefined = displayGeometry
    ? {
        left: displayGeometry.x,
        top: displayGeometry.y,
        width: displayGeometry.w,
        height: displayGeometry.h,
        ["--adm-free-window-w" as string]: `${displayGeometry.w}px`,
        ["--adm-free-window-h" as string]: `${displayGeometry.h}px`,
      }
    : undefined;

  return (
    <div
      className={[
        "adm-win-panel",
        "adm-win-panel--free",
        panelClassName,
        geometry?.maximized || mobile ? "adm-win-panel--free-max" : "",
        minimized ? "adm-win-panel--free-min" : "",
        isTop ? "adm-win-panel--free-active" : "adm-win-panel--free-inactive",
        geometry ? "adm-win-panel--free-ready" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      style={style}
      role="dialog"
      aria-modal="false"
      dir="rtl"
      onPointerDown={() => onFocus?.()}
    >
      <div
        className="adm-win-header adm-win-header--free"
        onPointerDown={onHeaderPointerDown}
        onPointerMove={onHeaderPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        {title}
        <div className="adm-win-header__tools">
          {allowMinimize && !mobile ? (
            <button
              type="button"
              className="adm-win-tool"
              onClick={toggleMinimize}
              aria-label={minimized ? "שחזור החלון" : "מזעור החלון"}
              title={minimized ? "שחזור" : "מזעור"}
            >
              {minimized ? <Maximize2 size={15} strokeWidth={2.2} /> : <Minus size={15} strokeWidth={2.2} />}
            </button>
          ) : null}
          {!mobile ? (
            <button
              type="button"
              className="adm-win-tool"
              onClick={toggleMaximize}
              aria-label={geometry?.maximized ? "שחזור גודל החלון" : "הגדלה למסך מלא"}
              title={geometry?.maximized ? "שחזור" : "מסך מלא"}
            >
              {geometry?.maximized ? <Minimize2 size={15} strokeWidth={2.2} /> : <Maximize2 size={15} strokeWidth={2.2} />}
            </button>
          ) : null}
          <button type="button" className="ui-close" onClick={onClose} aria-label="סגירה">
            ×
          </button>
        </div>
      </div>
      {minimized ? null : (
        <div className={["adm-win-body", bodyClassName].filter(Boolean).join(" ")}>{children}</div>
      )}
      {!geometry?.maximized && !minimized && !mobile
        ? EDGES.map((edge) => (
            <div
              key={edge}
              role="separator"
              tabIndex={0}
              className={`adm-win-resize adm-win-resize--${edge}`}
              aria-label={`שינוי גודל ${edge}`}
              title={`שינוי גודל ${edge}`}
              onPointerDown={(event) => onResizePointerDown(edge, event)}
              onPointerMove={onResizePointerMove}
              onPointerUp={endResize}
              onPointerCancel={endResize}
            >
              <span className="adm-win-resize-label">{`שינוי גודל ${edge}`}</span>
            </div>
          ))
        : null}
    </div>
  );
}
