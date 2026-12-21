import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  freshCapturePaymentPlanRemainingUsd,
  shouldAttachDraftDocumentsAfterSave,
} from "@/lib/order-intake-new-capture";

describe("order intake new capture", () => {
  it("skips draft document attach when no files were uploaded", () => {
    assert.equal(shouldAttachDraftDocumentsAfterSave(0), false);
  });

  it("attaches draft documents only after a successful save with uploads", () => {
    assert.equal(shouldAttachDraftDocumentsAfterSave(2), true);
  });

  it("keeps unpaid fresh-order payment-plan remaining equal to the order total", () => {
    assert.equal(freshCapturePaymentPlanRemainingUsd(1.13), 1.13);
    assert.equal(freshCapturePaymentPlanRemainingUsd(0), 0);
  });
});
