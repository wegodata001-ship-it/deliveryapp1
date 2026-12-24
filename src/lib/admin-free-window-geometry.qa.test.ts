import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  clampAdminFreeWindowGeometry,
  defaultAdminFreeWindowGeometry,
  displayAdminFreeWindowGeometry,
  maximizedAdminFreeWindowGeometry,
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
});
