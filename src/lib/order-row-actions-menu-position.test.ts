import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { placeOrderActionsMenu } from "@/lib/order-row-actions-menu-position";

describe("order row actions menu placement", () => {
  it("opens below the trigger when there is room", () => {
    const placed = placeOrderActionsMenu({
      trigger: { top: 120, bottom: 150, left: 24, right: 54 },
      menuWidth: 148,
      menuHeight: 108,
      viewportWidth: 1440,
      viewportHeight: 900,
    });
    assert.equal(placed.flipUp, false);
    assert.equal(placed.top, 154);
    assert.equal(placed.left, 24);
  });

  it("opens above the trigger when the row is near the bottom", () => {
    const placed = placeOrderActionsMenu({
      trigger: { top: 820, bottom: 850, left: 24, right: 54 },
      menuWidth: 148,
      menuHeight: 108,
      viewportWidth: 1440,
      viewportHeight: 900,
    });
    assert.equal(placed.flipUp, true);
    assert.equal(placed.top, 708);
  });

  it("keeps the menu inside the viewport", () => {
    const placed = placeOrderActionsMenu({
      trigger: { top: 40, bottom: 70, left: 1400, right: 1430 },
      menuWidth: 148,
      menuHeight: 108,
      viewportWidth: 1440,
      viewportHeight: 900,
    });
    assert.equal(placed.left, 1284);
    assert.ok(placed.top >= 8);
  });
});
