import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  clampOrderCaptureWindowGeometry,
  defaultOrderCaptureWindowGeometry,
  displayOrderCaptureWindowGeometry,
  maximizedOrderCaptureWindowGeometry,
  resizeOrderCaptureWindowGeometry,
} from "@/lib/order-capture-window-geometry";

const viewport = { width: 1440, height: 900 };

describe("order capture window geometry", () => {
  it("keeps the default window inside the screen", () => {
    const geo = defaultOrderCaptureWindowGeometry(viewport);
    assert.ok(geo.x >= 8);
    assert.ok(geo.y >= 8);
    assert.ok(geo.x + geo.w <= viewport.width - 8);
    assert.ok(geo.y + geo.h <= viewport.height - 8);
  });

  it("pulls an off-screen window back into view", () => {
    const geo = clampOrderCaptureWindowGeometry({ x: -400, y: 2000, w: 900, h: 700, maximized: false }, viewport);
    assert.equal(geo.x, 8);
    assert.ok(geo.y + geo.h <= viewport.height - 8);
  });

  it("resizes from the east edge without leaving the screen", () => {
    const start = { x: 40, y: 40, w: 1000, h: 700, maximized: false };
    const next = resizeOrderCaptureWindowGeometry(start, "e", 800, 0, viewport);
    assert.ok(next.w > start.w);
    assert.ok(next.x >= 8);
    assert.ok(next.x + next.w <= viewport.width - 8);
  });

  it("keeps the preferred size after a temporary viewport shrink", () => {
    const preferred = { x: 40, y: 40, w: 1200, h: 760, maximized: false };
    const shrunk = displayOrderCaptureWindowGeometry(preferred, { width: 900, height: 700 });
    assert.ok(shrunk.w <= 900 - 16);
    const restored = displayOrderCaptureWindowGeometry(preferred, viewport);
    assert.equal(restored.w, 1200);
    assert.equal(restored.h, 760);
  });

  it("maximizes with a small screen margin", () => {
    const geo = maximizedOrderCaptureWindowGeometry(viewport);
    assert.equal(geo.maximized, true);
    assert.equal(geo.x, 8);
    assert.equal(geo.y, 8);
    assert.equal(geo.w, viewport.width - 16);
    assert.equal(geo.h, viewport.height - 16);
  });
});
