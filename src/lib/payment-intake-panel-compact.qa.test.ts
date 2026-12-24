import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

describe("Compact payment intake panel", () => {
  it("keeps a fixed header, scrolling payment cards, and a fixed footer", () => {
    const modal = readFileSync("src/components/admin/PaymentModalUpdated.tsx", "utf8");
    const card = readFileSync("src/components/admin/PaymentLineDualCard.tsx", "utf8");
    const css = readFileSync("src/app/admin/admin.css", "utf8");

    assert.equal(modal.includes("payment-modal-side-head"), true);
    assert.equal(modal.includes("payment-upd-lines"), true);
    assert.equal(modal.includes("payment-modal-side-sticky"), true);
    assert.equal(modal.includes("collapsed={paymentCardCollapsed(p, idx)}"), true);
    assert.equal(modal.includes("scrollToPaymentLineIndex(0)"), true);
    assert.equal(card.includes("payment-upd-linecard--collapsed"), true);
    assert.equal(card.includes("פירוט חישוב"), true);
    assert.equal(card.includes("פרטי צ׳יקים"), true);
    assert.equal(card.includes("סכום 1"), true);
    assert.equal(card.includes("סכום 2"), true);
    assert.equal(css.includes(".payment-modal-side-head"), true);
    assert.equal(css.includes(".payment-upd-linecard--collapsed"), true);
    assert.equal(css.includes("overflow-y: auto"), true);
    assert.equal(css.includes("flex-direction: row"), true);
    assert.equal(css.includes("height: 36px !important"), true);
    assert.equal(css.includes(".adm-page:has(.payment-modal)"), true);
    assert.equal(css.includes(".adm-win-panel.adm-win-panel--payment-capture-updated"), true);
  });
});
