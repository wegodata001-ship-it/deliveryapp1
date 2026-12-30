import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  clampAdminFreeWindowGeometry,
  clampMinimizedAdminFreeWindowGeometry,
  commissionDetailsDefaultGeometry,
  defaultAdminFreeWindowGeometry,
  displayAdminFreeWindowGeometry,
  maximizedAdminFreeWindowGeometry,
  minimizedAdminFreeWindowGeometry,
} from "@/lib/admin-free-window-geometry";
import { CUSTOMER_LEDGER_WINDOW_STORAGE_KEY } from "@/lib/customer-ledger-window-geometry";
import { ORDER_CAPTURE_WINDOW_STORAGE_KEY } from "@/lib/order-capture-window-geometry";

const viewport = { width: 1440, height: 900 };

describe("shared admin free window geometry", () => {
  it("keeps customer ledger and order capture storage keys separate", () => {
    assert.notEqual(CUSTOMER_LEDGER_WINDOW_STORAGE_KEY, ORDER_CAPTURE_WINDOW_STORAGE_KEY);
  });

  it("keeps the default window inside the screen", () => {
    const geo = defaultAdminFreeWindowGeometry(viewport);
    assert.ok(geo.x >= 8);
    assert.ok(geo.y >= 8);
    assert.ok(geo.x + geo.w <= viewport.width - 8);
    assert.ok(geo.y + geo.h <= viewport.height - 8);
  });

  it("pulls an off-screen window back into view", () => {
    const geo = clampAdminFreeWindowGeometry({ x: -400, y: 2000, w: 900, h: 700, maximized: false }, viewport);
    assert.equal(geo.x, 8);
    assert.ok(geo.y + geo.h <= viewport.height - 8);
  });

  it("maximizes with a small screen margin", () => {
    const geo = maximizedAdminFreeWindowGeometry(viewport);
    assert.equal(geo.maximized, true);
    assert.equal(geo.w, viewport.width - 16);
    assert.equal(geo.h, viewport.height - 16);
  });

  it("keeps the preferred size after a temporary viewport shrink", () => {
    const preferred = { x: 40, y: 40, w: 1200, h: 760, maximized: false };
    const shrunk = displayAdminFreeWindowGeometry(preferred, { width: 900, height: 700 });
    assert.ok(shrunk.w <= 900 - 16);
    const restored = displayAdminFreeWindowGeometry(preferred, viewport);
    assert.equal(restored.w, 1200);
  });

  it("opens commission details at about 950px and stays inside the screen", () => {
    const geo = commissionDetailsDefaultGeometry(viewport);
    assert.equal(geo.w, 950);
    assert.ok(geo.x >= 8);
    assert.ok(geo.y >= 8);
    assert.ok(geo.x + geo.w <= viewport.width - 8);
    assert.ok(geo.y + geo.h <= viewport.height - 8);
  });

  it("fits commission details to a small screen", () => {
    const small = { width: 390, height: 740 };
    const geo = commissionDetailsDefaultGeometry(small);
    assert.ok(geo.w <= small.width - 16);
    assert.ok(geo.h <= small.height - 16);
    assert.ok(geo.x + geo.w <= small.width - 8);
    assert.ok(geo.y + geo.h <= small.height - 8);
  });

  it("keeps a minimized window inside the screen", () => {
    const geo = minimizedAdminFreeWindowGeometry({ x: -40, y: 20, w: 950, h: 700, maximized: false }, viewport);
    assert.equal(geo.h, 52);
    assert.ok(geo.x >= 8);
    assert.ok(geo.y + geo.h <= viewport.height - 8);
    const dragged = clampMinimizedAdminFreeWindowGeometry({ x: 2000, y: 2000, w: 950, h: 52, maximized: false }, viewport);
    assert.ok(dragged.x + dragged.w <= viewport.width - 8);
    assert.ok(dragged.y + dragged.h <= viewport.height - 8);
  });
});
