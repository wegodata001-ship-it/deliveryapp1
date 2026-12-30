import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyPendingOrderCompletion } from "@/lib/order-completion-pending";

describe("pending order completion", () => {
  it("keeps an unlock against a later stale row until the pending value expires", () => {
    const pending = new Map([["o1", { isCompleted: false, at: 1_000 }]]);
    const stale = applyPendingOrderCompletion(
      [{ id: "o1", isCompleted: true }],
      pending,
      1_500,
    );
    assert.equal(stale[0]?.isCompleted, false);
    assert.equal(pending.has("o1"), true);

    const fresh = applyPendingOrderCompletion(
      [{ id: "o1", isCompleted: false }],
      pending,
      1_600,
    );
    assert.equal(fresh[0]?.isCompleted, false);
    assert.equal(pending.has("o1"), true);

    const staleAgain = applyPendingOrderCompletion(
      [{ id: "o1", isCompleted: true }],
      pending,
      1_700,
    );
    assert.equal(staleAgain[0]?.isCompleted, false);
  });

  it("does not keep a previous lock after the pending value expires", () => {
    const pending = new Map([["o1", { isCompleted: true, at: 1_000 }]]);
    const rows = applyPendingOrderCompletion(
      [{ id: "o1", isCompleted: false }],
      pending,
      20_000,
    );
    assert.equal(rows[0]?.isCompleted, false);
    assert.equal(pending.has("o1"), false);
  });
});
