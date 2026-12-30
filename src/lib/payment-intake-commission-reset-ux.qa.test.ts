import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  paymentCommissionResetDebtUsd,
  shouldShowPaymentCommissionResetButton,
} from "@/lib/payment-intake-commission-reset-ux";

const base = {
  hasCustomer: true,
  loading: false,
  historical: false,
  cancelled: false,
  correctionRows: 0,
  customerNetBalanceUsd: -200,
  orderRemainderAfterPaymentUsd: 200,
  orderOverpaymentAfterPaymentUsd: 0,
};

describe("Payment intake commission reset button", () => {
  it("shows when debt remains after the draft payment", () => {
    assert.equal(shouldShowPaymentCommissionResetButton(base), true);
    assert.equal(paymentCommissionResetDebtUsd(200), 200);
  });

  it("hides when the customer is balanced", () => {
    assert.equal(
      shouldShowPaymentCommissionResetButton({
        ...base,
        customerNetBalanceUsd: 0,
        orderRemainderAfterPaymentUsd: 0,
      }),
      false,
    );
  });

  it("hides when overpayment leaves customer credit", () => {
    assert.equal(
      shouldShowPaymentCommissionResetButton({
        ...base,
        customerNetBalanceUsd: 200,
        orderRemainderAfterPaymentUsd: 0,
        orderOverpaymentAfterPaymentUsd: 200,
      }),
      false,
    );
  });

  it("shows when debt remains even before a payment amount is entered", () => {
    assert.equal(
      shouldShowPaymentCommissionResetButton({
        ...base,
        customerNetBalanceUsd: -1000,
        orderRemainderAfterPaymentUsd: 1000,
      }),
      true,
    );
  });
});

describe("Payment intake save no longer opens the reset dialog", () => {
  it("default save leaves remaining debt open", () => {
    const modal = readFileSync("src/components/admin/PaymentModalUpdated.tsx", "utf8");
    const saveClose = modal.slice(modal.indexOf("async function onSaveAndClose"));
    const saveCloseBody = saveClose.slice(0, saveClose.indexOf("async function onOverageConfirm"));
    assert.equal(saveCloseBody.includes("openInlineShortfallResetModal"), false);
    assert.equal(saveCloseBody.includes("performSave(null)"), true);

    const saveNew = modal.slice(modal.indexOf("async function onSaveAndNew"));
    const saveNewBody = saveNew.slice(0, saveNew.indexOf("async function onSaveAndClose"));
    assert.equal(saveNewBody.includes("openInlineShortfallResetModal"), false);

    const finish = modal.slice(modal.indexOf("async function finishAfterSuccessfulSave"));
    const finishBody = finish.slice(0, finish.indexOf("performSaveRef.current"));
    assert.equal(finishBody.includes("setShortfallModalOpen(true)"), false);
    assert.equal(finishBody.includes("finishSaveAndNew(result.primaryPaymentCode)"), true);
    assert.equal(finishBody.includes("finishSaveAndClose()"), true);
    assert.equal(finishBody.includes("mode === \"new\""), true);
  });

  it("explicit confirm saves payment and commission reset in one action", () => {
    const modal = readFileSync("src/components/admin/PaymentModalUpdated.tsx", "utf8");
    const resolveStart = modal.indexOf("async function onShortfallAfterSaveResolve");
    const resolveEnd = modal.indexOf("async function onSaveAndNew");
    const resolve = modal.slice(resolveStart, resolveEnd);
    const previewEnd = resolve.indexOf("if (resolution === \"leave_open\")", resolve.indexOf("applyCustomerBalanceReset: true"));
    const preview = resolve.slice(0, previewEnd);
    assert.equal(preview.includes("applyCustomerBalanceReset: true"), true);
    assert.equal(preview.includes("resetCustomerOutstandingBalancesAction"), false);
    assert.equal(preview.includes("finishSaveAndClose()"), true);
    assert.equal(preview.includes("finishSaveAndNew"), false);
    assert.match(modal, /איפוס יתרה דרך עמלות/);

    const actions = readFileSync("src/app/admin/payments-updated/actions.ts", "utf8");
    assert.equal(actions.includes("shortfallOnly: true"), true);
    const resetCall = actions.indexOf("} else if (form.applyCustomerBalanceReset)");
    assert.equal(resetCall > 0, true);
    assert.equal(actions.slice(resetCall, resetCall + 700).includes("applyCustomerOutstandingBalanceResetInTx"), true);
  });
});
