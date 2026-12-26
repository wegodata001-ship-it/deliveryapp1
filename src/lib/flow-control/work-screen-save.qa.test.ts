import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  buildWeekWorkState,
  pendingCommissionUsd,
  pendingFxUsd,
  planWorkScreen,
  suggestedTurkeyUsd,
  turkeyAmountMatchesSources,
} from "@/lib/flow-control/work-screen-plan";
import type { WeekFacts } from "@/lib/flow-control/simple-cash-flow";
import { cashflowWorkSaveUserError } from "@/lib/flow-control/work-screen-save-error";

function ah154Facts(): WeekFacts {
  return {
    week: "AH-154",
    intake: {},
    expenses: [
      { id: "fee", amount: 120, currency: "USD", paymentMethod: "CASH", notes: "SCF|COMMISSION" },
      { id: "bank", amount: 1000, currency: "ILS", paymentMethod: "CASH", notes: "SCF|TRANSFER|PS_TO_IL|ILS" },
    ],
    fx: [
      { id: "fx-ps-1", track: "PS" as const, ilsAmount: 100, usdReceived: 33.33, rate: 3, commissionUsd: 0, commissionIls: 0, remainderBankIls: 0, turkeyTransferId: "old-ps" },
      { id: "fx-ps-2", track: "PS" as const, ilsAmount: 6, usdReceived: 2, rate: 3, commissionUsd: 0, commissionIls: 0, remainderBankIls: 0, turkeyTransferId: "old-ps" },
      { id: "fx-ps-3", track: "PS" as const, ilsAmount: 1000, usdReceived: 333.33, rate: 3, commissionUsd: 0, commissionIls: 0, remainderBankIls: 0 },
    ],
    turkey: [
      {
        id: "old-ps",
        type: "TRANSFER_TO_TURKEY",
        currency: "USD",
        amount: 36.33,
        reference: "PS",
        metadata: { assignedFxUsd: 35.33, assignedCommissionUsd: 0, fromUsd: 1, commissionDeducted: true },
      },
      {
        id: "rev-ps",
        type: "TRANSFER_REVERSAL",
        currency: "USD",
        amount: 36.33,
        reference: "PS",
        metadata: { reversedMovementId: "old-ps" },
      },
      {
        id: "saved-ps",
        type: "TRANSFER_TO_TURKEY",
        currency: "USD",
        amount: 202,
        reference: "PS",
        metadata: { assignedFxUsd: 222, assignedCommissionUsd: 120, fromUsd: 100, commissionDeducted: true },
      },
    ],
  };
}

describe("work screen save consistency", () => {
  it("keeps the saved Turkey total separate from the current transfer", () => {
    const work = buildWeekWorkState(ah154Facts(), 3.6);
    assert.equal(work.ps.savedTurkeyUsd, 202);
    assert.equal(work.ps.assignedFxUsd, 222);
    assert.equal(work.ps.assignedCommissionUsd, 120);
    assert.equal(pendingFxUsd(work.ps, "PS"), 146.66);
    assert.equal(pendingCommissionUsd(work.ps, "PS"), 0);
    assert.equal(suggestedTurkeyUsd({ ...work.ps, fromUsd: 0, turkeyUsdManual: false }, "PS"), 146.66);
    const remaining = 1515 - 202;
    assert.equal(remaining, 1313);
  });

  it("does not deduct an already assigned PS commission from the next transfer", () => {
    const work = buildWeekWorkState(ah154Facts(), 3.6);
    const plan = planWorkScreen({
      psAvailable: { usd: 46.66, ils: -2106 },
      ilAvailable: { usd: 114.06, ils: 0 },
      ps: { ...work.ps, fromUsd: 0, fxTransferUsd: 146.66, fxTransferUsdManual: true, turkeyUsd: 146.66, turkeyUsdManual: true },
      il: work.il,
    });
    assert.equal(plan.turkeyPs, 146.66);
    assert.equal(plan.ps.ilsOverdraft, true);
    assert.equal(
      turkeyAmountMatchesSources(
        { ...work.ps, fromUsd: 0, fxTransferUsd: 146.66, fxTransferUsdManual: true, turkeyUsd: 146.66, turkeyUsdManual: true },
        "PS",
      ),
      true,
    );
  });

  it("fails the old reverse-then-validate path when commission becomes pending again", () => {
    const work = buildWeekWorkState(ah154Facts(), 3.6);
    const reversed = {
      ...work.ps,
      assignedFxUsd: 35.33,
      assignedCommissionUsd: 0,
      fromUsd: 0,
      fxTransferUsd: 146.66,
      fxTransferUsdManual: true,
      turkeyUsd: 146.66,
      turkeyUsdManual: true,
    };
    assert.equal(suggestedTurkeyUsd({ ...reversed, turkeyUsdManual: false }, "PS"), 26.66);
    assert.equal(turkeyAmountMatchesSources(reversed, "PS"), false);
  });

  it("appends a new Turkey transfer and does not reverse saved transfers on save", () => {
    const persist = readFileSync("src/lib/flow-control/work-screen-persist.ts", "utf8").replace(/\r\n/g, "\n");
    const saveFn = persist.slice(persist.indexOf("export async function persistWorkScreen"), persist.indexOf("export async function cancelWorkScreen"));
    const cancelFn = persist.slice(persist.indexOf("export async function cancelWorkScreen"));
    assert.doesNotMatch(saveFn, /reverseOpenTurkeyTransfers/);
    assert.match(cancelFn, /reverseOpenTurkeyTransfers/);
    assert.match(saveFn, /saveRequestId/);
    assert.match(saveFn, /appendTurkeyTransfer/);
    assert.doesNotMatch(saveFn, /movementWithinBalance/);
  });

  it("shows save errors next to the work-screen buttons and keeps entered data", () => {
    const screen = readFileSync("src/components/admin/cashflow-control/CashflowControlScreen.tsx", "utf8").replace(/\r\n/g, "\n");
    const action = readFileSync("src/app/admin/cash-flow/work-screen-action.ts", "utf8").replace(/\r\n/g, "\n");
    assert.match(screen, /התנועות נשמרו בהצלחה/);
    assert.match(screen, /scf-work__footer/);
    assert.match(screen, /saveError/);
    assert.match(screen, /סה״כ הועבר לטורקיה עד כה/);
    assert.match(screen, /העברה נוכחית לטורקיה PS/);
    assert.match(screen, /יתרה לפני/);
    assert.match(screen, /סכום התנועה/);
    assert.match(screen, /יתרה צפויה אחרי/);
    assert.doesNotMatch(screen, /שקלים שהועברו מ-PS ל-IL/);
    assert.match(action, /workSaveAlreadyCompleted/);
    assert.match(action, /cashflowWorkSaveUserError/);
    assert.match(action, /requireExplicitCountryScope/);
    assert.match(action, /console\.error\("\[cashflow-work-save\]"/);
  });

  it("maps a silent server failure to a Hebrew retry message", () => {
    assert.equal(
      cashflowWorkSaveUserError(new Error("An error occurred in the Server Components render.")),
      "השמירה נכשלה בשרת. הנתונים נשארו בטופס ואפשר לנסות שוב.",
    );
    assert.equal(
      cashflowWorkSaveUserError("סכום ההעברה לטורקיה ב-PS אינו תואם לדולר מהקופה, למט״ח שנבחר ולעמלה שנוכתה"),
      "סכום ההעברה לטורקיה ב-PS אינו תואם לדולר מהקופה, למט״ח שנבחר ולעמלה שנוכתה",
    );
  });
});
