import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  INVOICE_CANCEL_REASONS,
  invoiceCancelActivityDetail,
  isInvoiceCancelReason,
} from "./invoice-cancel-reasons";

describe("invoice cancel reasons", () => {
  it("accepts only the closed reason list", () => {
    assert.equal(INVOICE_CANCEL_REASONS.length, 11);
    assert.equal(isInvoiceCancelReason(""), false);
    assert.equal(isInvoiceCancelReason("טעות קליטה"), false);
    for (const reason of INVOICE_CANCEL_REASONS) {
      assert.equal(isInvoiceCancelReason(reason), true);
    }
  });

  it("keeps reason and optional notes on the activity detail", () => {
    assert.equal(
      invoiceCancelActivityDetail({ cancelReason: "תשלום כפול.", notes: "קבלה כפולה" }),
      "סיבה: תשלום כפול. · הערות: קבלה כפולה",
    );
    assert.equal(invoiceCancelActivityDetail({ reason: "אחר.", notes: null }), "סיבה: אחר.");
  });
});
