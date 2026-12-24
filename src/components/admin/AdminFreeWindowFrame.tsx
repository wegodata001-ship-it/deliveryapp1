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
import { Maximize2, Minimize2 } from "lucide-react";
import {
  clampAdminFreeWindowGeometry,
  displayAdminFreeWindowGeometry,
  maximizedAdminFreeWindowGeometry,
  readPreferredAdminFreeWindowGeometry,
  resizeAdminFreeWindowGeometry,
  writeAdminFreeWindowGeometry,
  type AdminFreeWindowGeometry,
  type ResizeEdge,
} from "@/lib/admin-free-window-geometry";

const EDGES: ResizeEdge[] = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];

type Props = {
  title: ReactNode;
  isTop: boolean;
  onClose: () => void;
  storageKey: string;
  panelClassName?: string;
  bodyClassName?: string;
  children: ReactNode;
};

function viewportSize() {
  return { width: window.innerWidth, height: window.innerHeight };
}

export function AdminFreeWindowFrame({
  title,
  isTop,
  onClose,
  storageKey,
  panelClassName,
  bodyClassName,
  children,
}: Props) {
  const [geometry, setGeometry] = useState<AdminFreeWindowGeometry | null>(null);
  const restoreRef = useRef<AdminFreeWindowGeometry | null>(null);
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
      setGeometry(displayAdminFreeWindowGeometry(next, viewportSize()));
      writeAdminFreeWindowGeometry(storageKey, next);
    },
    [storageKey],
  );

  useLayoutEffect(() => {
    const preferred = readPreferredAdminFreeWindowGeometry(storageKey, viewportSize());
    preferredRef.current = preferred;
    if (preferred.maximized) {
      restoreRef.current = clampAdminFreeWindowGeometry({ ...preferred, maximized: false }, viewportSize());
    }
    setGeometry(displayAdminFreeWindowGeometry(preferred, viewportSize()));
  }, [storageKey]);

  useEffect(() => {
    const onResize = () => {
      const preferred = preferredRef.current;
      if (!preferred) return;
      setGeometry(displayAdminFreeWindowGeometry(preferred, viewportSize()));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    const onPointerMove = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (drag && drag.pointerId === event.pointerId) {
        setGeometry(
          clampAdminFreeWindowGeometry(
            {
              ...drag.origin,
              x: drag.origin.x + (event.clientX - drag.startX),
              y: drag.origin.y + (event.clientY - drag.startY),
              maximized: false,
            },
            viewportSize(),
          ),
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
          if (current) {
            preferredRef.current = current;
            writeAdminFreeWindowGeometry(storageKey, current);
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

  const onHeaderPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!geometry || geometry.maximized || !isTop) return;
    if ((event.target as HTMLElement).closest("button")) return;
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
    setGeometry(
      clampAdminFreeWindowGeometry(
        {
          ...drag.origin,
          x: drag.origin.x + (event.clientX - drag.startX),
          y: drag.origin.y + (event.clientY - drag.startY),
          maximized: false,
        },
        viewportSize(),
      ),
    );
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setGeometry((current) => {
      if (current) {
        preferredRef.current = current;
        writeAdminFreeWindowGeometry(storageKey, current);
      }
      return current;
    });
  };

  const onResizePointerDown = (edge: ResizeEdge, event: ReactPointerEvent<HTMLDivElement>) => {
    if (!geometry || geometry.maximized || !isTop) return;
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
    if (!geometry) return;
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

  const style: CSSProperties | undefined = geometry
    ? {
        left: geometry.x,
        top: geometry.y,
        width: geometry.w,
        height: geometry.h,
        ["--adm-free-window-w" as string]: `${geometry.w}px`,
        ["--adm-free-window-h" as string]: `${geometry.h}px`,
      }
    : undefined;

  return (
    <div
      className={[
        "adm-win-panel",
        "adm-win-panel--free",
        panelClassName,
        geometry?.maximized ? "adm-win-panel--free-max" : "",
        geometry ? "adm-win-panel--free-ready" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      style={style}
      role="dialog"
      aria-modal="true"
      dir="rtl"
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
          <button
            type="button"
            className="adm-win-tool"
            onClick={toggleMaximize}
            aria-label={geometry?.maximized ? "שחזור גודל החלון" : "הגדלה למסך מלא"}
            title={geometry?.maximized ? "שחזור" : "מסך מלא"}
          >
            {geometry?.maximized ? <Minimize2 size={15} strokeWidth={2.2} /> : <Maximize2 size={15} strokeWidth={2.2} />}
          </button>
          <button type="button" className="ui-close" onClick={onClose} aria-label="סגירה">
            ×
          </button>
        </div>
      </div>
      <div className={["adm-win-body", bodyClassName].filter(Boolean).join(" ")}>{children}</div>
      {!geometry?.maximized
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
