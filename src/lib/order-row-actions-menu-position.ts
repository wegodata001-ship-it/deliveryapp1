export type OrderActionsMenuRect = {
  top: number;
  bottom: number;
  left: number;
  right: number;
};

export type OrderActionsMenuPlacement = {
  top: number;
  left: number;
  flipUp: boolean;
};

const DEFAULT_GAP_PX = 4;
const DEFAULT_MARGIN_PX = 8;

export function placeOrderActionsMenu(opts: {
  trigger: OrderActionsMenuRect;
  menuWidth: number;
  menuHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  gapPx?: number;
  marginPx?: number;
}): OrderActionsMenuPlacement {
  const gap = opts.gapPx ?? DEFAULT_GAP_PX;
  const margin = opts.marginPx ?? DEFAULT_MARGIN_PX;
  const spaceBelow = opts.viewportHeight - opts.trigger.bottom - gap - margin;
  const spaceAbove = opts.trigger.top - gap - margin;
  const flipUp = spaceBelow < opts.menuHeight && spaceAbove > spaceBelow;
  const unclampedTop = flipUp
    ? opts.trigger.top - gap - opts.menuHeight
    : opts.trigger.bottom + gap;
  const maxTop = Math.max(margin, opts.viewportHeight - opts.menuHeight - margin);
  const top = Math.min(Math.max(margin, unclampedTop), maxTop);

  const unclampedLeft = opts.trigger.left;
  const maxLeft = Math.max(margin, opts.viewportWidth - opts.menuWidth - margin);
  const left = Math.min(Math.max(margin, unclampedLeft), maxLeft);

  return { top, left, flipUp };
}
