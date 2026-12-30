import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

describe("Payment intake save flow", () => {
  const modal = readFileSync("src/components/admin/PaymentModalUpdated.tsx", "utf8");
  const actions = readFileSync("src/app/admin/payments-updated/actions.ts", "utf8");

  it("normal save closes the intake screen", () => {
    const saveClose = modal.slice(modal.indexOf("async function onSaveAndClose"));
    const body = saveClose.slice(0, saveClose.indexOf("async function onOverageConfirm"));
    assert.equal(body.includes("finishAfterSuccessfulSave(\"close\""), true);
    const finish = modal.slice(modal.indexOf("async function finishAfterSuccessfulSave"));
    const finishBody = finish.slice(0, finish.indexOf("performSaveRef.current"));
    assert.equal(finishBody.includes("finishSaveAndClose()"), true);
    assert.equal(modal.includes("function finishSaveAndClose()"), true);
    assert.equal(modal.includes("onClose()"), true);
  });

  it("reset-and-save closes the intake screen", () => {
    const resolve = modal.slice(
      modal.indexOf("async function onShortfallAfterSaveResolve"),
      modal.indexOf("async function onSaveAndNew"),
    );
    assert.equal(resolve.includes("applyCustomerBalanceReset: true"), true);
    assert.equal(resolve.includes("finishSaveAndClose()"), true);
    assert.equal(actions.includes("applyCustomerOutstandingBalanceResetInTx"), true);
    assert.equal(actions.includes("skipCompletionCheck: true"), true);
  });

  it("save after automatic adjustment closes unless save-and-new was requested", () => {
    assert.equal(modal.includes("finish(saveIntentRef.current, saved)"), true);
    assert.equal(modal.includes("await finish(\"new\", saved)"), false);
  });

  it("only save-and-new opens a clean form and keeps the week", () => {
    const saveNew = modal.slice(
      modal.indexOf("async function onSaveAndNew"),
      modal.indexOf("async function onSaveAndClose"),
    );
    assert.equal(saveNew.includes("finishAfterSuccessfulSave(\"new\""), true);
    const reset = modal.slice(
      modal.indexOf("function finishSaveAndNewOptimistic"),
      modal.indexOf("async function finishSaveAndNew"),
    );
    assert.equal(reset.includes("setCustomer(null)"), true);
    assert.equal(reset.includes("EMPTY_CUSTOMER_DRAFT"), true);
    assert.equal(reset.includes("keptWeek"), true);
    assert.equal(reset.includes("setWeekDraft"), false);
    assert.equal(reset.includes("refreshPaymentCodePreview") || reset.includes("previewPaymentCodeForCaptureAction"), true);
  });

  it("save failure keeps the form open and does not clear entered data", () => {
    const perform = modal.slice(
      modal.indexOf("async function performSave"),
      modal.indexOf("function finishSaveAndNewOptimistic"),
    );
    assert.equal(perform.includes("if (!res.ok)"), true);
    assert.equal(perform.includes("setSaveErr(paymentIntakeUserErrorMessage(res.error))"), true);
    assert.equal(perform.includes("setPayments([createDefaultLine()])"), false);
    assert.equal(perform.includes("setCustomer(null)"), false);
  });

  it("double-click cannot start a second save", () => {
    const perform = modal.slice(
      modal.indexOf("async function performSave"),
      modal.indexOf("function finishSaveAndNewOptimistic"),
    );
    const lockAt = perform.indexOf("saveLockRef.current = true");
    const firstAwait = perform.indexOf("await ");
    assert.equal(perform.includes("if (saveBusy || saveLockRef.current) return { ok: false }"), true);
    assert.equal(lockAt > 0 && firstAwait > lockAt, true);
  });

  it("reset and save stay in one transaction and keep SSOT balance formulas", () => {
    const saveFn = actions.slice(actions.indexOf("export async function savePaymentUpdatedAction"));
    const txAt = saveFn.indexOf("await prisma.$transaction");
    const resetAt = saveFn.indexOf("applyCustomerOutstandingBalanceResetInTx", txAt);
    assert.equal(txAt > 0 && resetAt > txAt, true);
    assert.equal(saveFn.includes("getCustomerInternalBalanceUsd"), true);
    assert.equal(saveFn.includes("projectCustomerNetBalanceUsd"), false);
    assert.equal(actions.includes("Promise.all"), true);
  });
});
