/**
 * QA — financial windows inherit the active Country Context.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  COUNTRY_SCOPE_REQUIRED_ERROR,
  CountryScopeError,
  countryScopeErrorMessage,
  isStaleCountryResponse,
  requireExplicitCountryScope,
} from "@/lib/country-data-scope";
import { normalizeWorkCountryCode } from "@/lib/work-country";

function src(path: string): string {
  return readFileSync(path, "utf8");
}

describe("country context inheritance", () => {
  it("maps the main-screen country to TR / CN / AE without a financial default", () => {
    assert.equal(normalizeWorkCountryCode("TURKEY"), "TR");
    assert.equal(normalizeWorkCountryCode("CHINA"), "CN");
    assert.equal(normalizeWorkCountryCode("UAE"), "AE");
    assert.equal(normalizeWorkCountryCode("TR"), "TR");
    assert.equal(normalizeWorkCountryCode(""), null);
    assert.equal(normalizeWorkCountryCode(null), null);
    assert.throws(() => requireExplicitCountryScope(null), CountryScopeError);
    assert.throws(() => requireExplicitCountryScope(""), CountryScopeError);
    assert.equal(countryScopeErrorMessage(new CountryScopeError()), COUNTRY_SCOPE_REQUIRED_ERROR);
  });

  it("does not treat a frozen open-window country as the newly selected country", () => {
    assert.equal(isStaleCountryResponse("TR", "CN"), true);
    assert.equal(isStaleCountryResponse("CN", "CN"), false);
    assert.equal(isStaleCountryResponse(null, "TR"), true);
  });

  it("cash-flow FX save sends the inherited work country", () => {
    const screen = src("src/components/admin/cashflow-control/CashflowControlScreen.tsx");
    assert.equal(screen.includes("normalizeWorkCountryCode(globalCountry)"), true);
    assert.equal(screen.includes("workCountryFromOrderSourceCountry"), false);
    assert.equal(screen.includes("workCountry: saveCountry"), true);
    assert.equal(screen.includes("country: workCountry"), true);
    assert.equal(screen.includes("מדינה:"), true);
  });

  it("legacy FX and Turkey transfer saves send workCountry", () => {
    const tabs = src("src/components/admin/cashflow-control/CashflowWeekTabs.tsx");
    const turkey = src("src/components/admin/flow-control/TurkeyTransferModal.tsx");
    const fx = src("src/components/admin/manager-count/ManagerCountFxPurchaseFlow.tsx");
    assert.equal(tabs.includes("workCountry: input.workCountry ?? workCountry"), true);
    assert.equal(turkey.includes("workCountry,"), true);
    assert.equal(fx.includes("workCountry: inheritedCountry"), true);
  });

  it("cash expense windows inherit the active country", () => {
    const form = src("src/components/admin/CashExpenseFormModal.tsx");
    const employee = src("src/components/admin/EmployeeExpenseEntryModal.tsx");
    const quick = src("src/components/admin/cash-control/CashExpenseQuickModal.tsx");
    const list = src("src/components/admin/CashExpensesClient.tsx");
    const week = src("src/components/admin/cash-control/WeekExpensesPanel.tsx");
    assert.equal(form.includes("workCountry,"), true);
    assert.equal(employee.includes("workCountry,"), true);
    assert.equal(quick.includes("workCountry,"), true);
    assert.equal(list.includes("workCountry: workCountry ?? undefined"), true);
    assert.equal(week.includes("workCountry: workCountry ?? undefined"), true);
  });

  it("balance reset stays inside the active country", () => {
    const payment = src("src/components/admin/PaymentModalUpdated.tsx");
    const actions = src("src/app/admin/payments-updated/actions.ts");
    assert.equal(payment.includes("workCountry: intakeDocumentWorkCountry"), true);
    assert.equal(actions.includes("requireExplicitCountryScope(input.workCountry)"), true);
    assert.equal(actions.includes("countryCode: requireExplicitCountryScope(params.workCountry ?? params.paymentCaptureContext?.payWorkCountry).workCountry"), true);
  });
});
