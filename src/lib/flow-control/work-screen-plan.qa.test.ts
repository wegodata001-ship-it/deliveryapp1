import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { turkeySettlement, turkeySettlementTone } from "@/lib/flow-control/simple-cash-flow";
import {
  availableBeforeWork,
  buildWeekWorkState,
  emptyWorkSideDraft,
  planWorkScreen,
  purchaseRateFromAmounts,
  purchasedUsdFromIls,
  reconstructFromUsd,
  fxPurchaseIdsForAssignedUsd,
  fxPurchaseIdsFullyConsumed,
  reconstructFromUsdDeducted,
  restoreAvailableBeforeSavedWork,
  splitTurkeyAssignment,
  unassignedFxPurchases,
  suggestedTurkeyUsd,
  turkeyAmountMatchesSources,
  turkeyAssignmentParts,
} from "@/lib/flow-control/work-screen-plan";

describe("work screen plan", () => {
  it("buys dollars as shekels divided by the purchase rate", () => {
    assert.equal(purchasedUsdFromIls(360, 3.6), 100);
    assert.equal(purchasedUsdFromIls(3600, 3.6), 1000);
  });

  it("computes the purchase rate as shekels divided by dollars", () => {
    assert.equal(purchaseRateFromAmounts(10000, 30000), 3);
    assert.equal(purchaseRateFromAmounts(10000, 30000).toFixed(4), "3.0000");
  });

  it("allows a partial shekel purchase and keeps leftover shekels", () => {
    const plan = planWorkScreen({
      psAvailable: { usd: 200, ils: 1000 },
      ilAvailable: { usd: 0, ils: 0 },
      ps: { ...emptyWorkSideDraft(), fxIls: 360, fxRate: 3.6 },
      il: emptyWorkSideDraft(),
    });
    assert.equal(plan.ps.purchasedUsd, 100);
    assert.equal(plan.ps.ilsAfter, 640);
    assert.equal(plan.ps.usdAfter, 200);
    assert.equal(plan.ps.turkeyUsd, 100);
  });

  it("allows buying the entire shekel balance", () => {
    const plan = planWorkScreen({
      psAvailable: { usd: 50, ils: 720 },
      ilAvailable: { usd: 0, ils: 0 },
      ps: { ...emptyWorkSideDraft(), fxIls: 720, fxRate: 3.6 },
      il: emptyWorkSideDraft(),
    });
    assert.equal(plan.ps.ilsAfter, 0);
    assert.equal(plan.ps.ilsOverdraft, false);
    assert.equal(plan.ps.purchasedUsd, 200);
  });

  it("allows a PS purchase above the shekel balance and shows a negative remainder", () => {
    const plan = planWorkScreen({
      psAvailable: { usd: 10, ils: 2650 },
      ilAvailable: { usd: 0, ils: 0 },
      ps: { ...emptyWorkSideDraft(), fxIls: 3600, fxRate: 3.6 },
      il: emptyWorkSideDraft(),
    });
    assert.equal(plan.ps.ilsAfter, -950);
    assert.equal(plan.ps.ilsOverdraft, true);
    assert.equal(plan.ps.purchasedUsd, 1000);
    assert.equal(plan.ps.usdAfter, 10);
  });

  it("transfers part of the existing dollar balance", () => {
    const plan = planWorkScreen({
      psAvailable: { usd: 500, ils: 0 },
      ilAvailable: { usd: 0, ils: 0 },
      ps: { ...emptyWorkSideDraft(), fromUsd: 120 },
      il: emptyWorkSideDraft(),
    });
    assert.equal(plan.ps.turkeyUsd, 120);
    assert.equal(plan.ps.usdAfter, 380);
    assert.equal(plan.turkeyTotal, 120);
  });

  it("moves 1,200 dollars out of PS cash into the PS Turkey transfer once", () => {
    const plan = planWorkScreen({
      psAvailable: { usd: 2000, ils: 0 },
      ilAvailable: { usd: 0, ils: 0 },
      ps: { ...emptyWorkSideDraft(), fromUsd: 1200 },
      il: emptyWorkSideDraft(),
    });
    assert.equal(plan.ps.turkeyUsd, 1200);
    assert.equal(plan.ps.usdAfter, 800);
    assert.equal(plan.turkeyPs, 1200);
  });

  it("adds purchased dollars to PS Turkey without subtracting them twice", () => {
    const plan = planWorkScreen({
      psAvailable: { usd: 200, ils: 4000 },
      ilAvailable: { usd: 0, ils: 0 },
      ps: { ...emptyWorkSideDraft(), fxIls: 3600, fxRate: 3.6 },
      il: emptyWorkSideDraft(),
    });
    assert.equal(plan.ps.purchasedUsd, 1000);
    assert.equal(plan.ps.turkeyUsd, 1000);
    assert.equal(plan.ps.ilsAfter, 400);
    assert.equal(plan.ps.usdAfter, 200);
  });

  it("deducts the PS commission from the Turkey transfer once", () => {
    const plan = planWorkScreen({
      psAvailable: { usd: 400, ils: 720 },
      ilAvailable: { usd: 80, ils: 360 },
      ps: { ...emptyWorkSideDraft(), fromUsd: 50, fxIls: 360, fxRate: 3.6, commissionUsd: 10 },
      il: { ...emptyWorkSideDraft(), fromUsd: 20, fxUsd: 50, fxIls: 180, fxRate: 3.6, commissionIls: 18 },
    });
    assert.equal(plan.ps.turkeyUsd, 140);
    assert.equal(plan.il.turkeyUsd, 20);
    assert.equal(plan.turkeyTotal, 160);
    assert.equal(plan.ps.usdAfter, 350);
    assert.equal(plan.il.usdAfter, 110);
    assert.equal(plan.ps.ilsAfter, 360);
    assert.equal(plan.il.ilsAfter, 162);
  });

  it("moves IL dollars out of the IL cash box into the IL Turkey transfer once", () => {
    const plan = planWorkScreen({
      psAvailable: { usd: 0, ils: 0 },
      ilAvailable: { usd: 500, ils: 0 },
      ps: emptyWorkSideDraft(),
      il: { ...emptyWorkSideDraft(), fromUsd: 120 },
    });
    assert.equal(plan.il.turkeyUsd, 120);
    assert.equal(plan.il.usdAfter, 380);
    assert.equal(plan.turkeyIl, 120);
    assert.equal(plan.turkeyTotal, 120);
  });

  it("subtracts an IL FX purchase from IL shekels and adds the bought dollars once", () => {
    const plan = planWorkScreen({
      psAvailable: { usd: 0, ils: 1450 },
      ilAvailable: { usd: 300, ils: 2830 },
      ps: emptyWorkSideDraft(),
      il: { ...emptyWorkSideDraft(), fxUsd: 100, fxIls: 360 },
    });
    assert.equal(plan.il.ilsAfter, 2470);
    assert.equal(plan.il.usdAfter, 400);
    assert.equal(plan.il.turkeyUsd, 0);
    assert.equal(plan.turkeyIl, 0);
    assert.equal(plan.ps.ilsAfter, 1450);
  });

  it("keeps IL purchased dollars in IL cash and transfers only the cash that left", () => {
    const plan = planWorkScreen({
      psAvailable: { usd: 0, ils: 0 },
      ilAvailable: { usd: 8000, ils: 50000 },
      ps: emptyWorkSideDraft(),
      il: { ...emptyWorkSideDraft(), fromUsd: 8000, fxUsd: 10000, fxIls: 30000 },
    });
    assert.equal(plan.il.purchasedUsd, 10000);
    assert.equal(plan.il.turkeyUsd, 8000);
    assert.equal(plan.il.ilsAfter, 20000);
    assert.equal(plan.il.usdAfter, 10000);
    assert.equal(purchaseRateFromAmounts(10000, 30000).toFixed(4), "3.0000");
  });

  it("does not add an IL shekel commission to the IL Turkey dollar transfer", () => {
    const plan = planWorkScreen({
      psAvailable: { usd: 0, ils: 0 },
      ilAvailable: { usd: 200, ils: 360 },
      ps: emptyWorkSideDraft(),
      il: { ...emptyWorkSideDraft(), fromUsd: 20, fxUsd: 50, fxIls: 180, commissionIls: 36, commissionUsd: 10 },
    });
    assert.equal(plan.il.turkeyUsd, 20);
    assert.equal(plan.il.commissionUsd, 0);
    assert.equal(plan.il.commissionIls, 36);
    assert.equal(plan.il.usdAfter, 230);
    assert.equal(plan.il.ilsAfter, 144);
  });

  it("moves PS dollars and shekels to IL without creating a new receipt", () => {
    const plan = planWorkScreen({
      psAvailable: { usd: 300, ils: 900 },
      ilAvailable: { usd: 40, ils: 100 },
      ps: { ...emptyWorkSideDraft(), transferUsd: 70, transferIls: 250 },
      il: emptyWorkSideDraft(),
    });
    assert.equal(plan.ps.usdAfter, 230);
    assert.equal(plan.ps.ilsAfter, 650);
    assert.equal(plan.il.usdAfter, 110);
    assert.equal(plan.il.ilsAfter, 350);
    assert.equal(plan.turkeyTotal, 0);
    assert.equal(plan.ps.ilsAfter + plan.il.ilsAfter, 1000);
  });

  it("does not deduct an IL dollar commission from the Turkey transfer", () => {
    const plan = planWorkScreen({
      psAvailable: { usd: 0, ils: 0 },
      ilAvailable: { usd: 200, ils: 0 },
      ps: emptyWorkSideDraft(),
      il: { ...emptyWorkSideDraft(), fromUsd: 20, fxUsd: 50, commissionUsd: 10 },
    });
    assert.equal(plan.il.turkeyUsd, 20);
    assert.equal(plan.il.usdAfter, 230);
  });

  it("does not add a historical IL dollar commission into the IL Turkey transfer", () => {
    const plan = planWorkScreen({
      psAvailable: { usd: 0, ils: 0 },
      ilAvailable: { usd: 200, ils: 0 },
      ps: emptyWorkSideDraft(),
      il: { ...emptyWorkSideDraft(), fromUsd: 20, fxUsd: 50, commissionUsd: 10, commissionInTurkey: true },
    });
    assert.equal(plan.il.turkeyUsd, 20);
    assert.equal(plan.il.usdAfter, 230);
  });

  it("keeps an IL shekel commission in shekels and applies the paid direction", () => {
    const plan = planWorkScreen({
      psAvailable: { usd: 0, ils: 0 },
      ilAvailable: { usd: 100, ils: 360 },
      ps: emptyWorkSideDraft(),
      il: { ...emptyWorkSideDraft(), fxRate: 3.6, commissionIls: 36, commissionDirection: "OUT" },
    });
    assert.equal(plan.il.commissionIls, 36);
    assert.equal(plan.il.commissionUsd, 0);
    assert.equal(plan.il.turkeyUsd, 0);
    assert.equal(plan.il.usdAfter, 100);
    assert.equal(plan.il.ilsAfter, 324);
  });

  it("adds a received IL commission to the shekel book", () => {
    const plan = planWorkScreen({
      psAvailable: { usd: 0, ils: 0 },
      ilAvailable: { usd: 0, ils: 100 },
      ps: emptyWorkSideDraft(),
      il: { ...emptyWorkSideDraft(), commissionIls: 20, commissionDirection: "IN" },
    });
    assert.equal(plan.il.ilsAfter, 120);
    assert.equal(plan.il.usdAfter, 0);
  });

  it("leaves existing receipts unchanged when no work action is entered", () => {
    const plan = planWorkScreen({
      psAvailable: { usd: 80, ils: 250 },
      ilAvailable: { usd: 15, ils: 800 },
      ps: emptyWorkSideDraft(),
      il: emptyWorkSideDraft(),
    });
    assert.equal(plan.ps.usdAfter, 80);
    assert.equal(plan.ps.ilsAfter, 250);
    assert.equal(plan.il.usdAfter, 15);
    assert.equal(plan.il.ilsAfter, 800);
    assert.equal(plan.turkeyTotal, 0);
  });

  it("shows a Turkey surplus as credit when more than the due amount is transferred", () => {
    const settlement = turkeySettlement(1000, 700, 400);
    assert.equal(settlement.balanceUsd, -100);
    assert.equal(turkeySettlementTone(settlement.balanceUsd), "credit");
  });

  it("restores available balances before a saved work action", () => {
    const saved = {
      ...emptyWorkSideDraft(),
      fromUsd: 0,
      fxIls: 360,
      fxRate: 3.6,
      fxUsd: 100,
      commissionUsd: 10,
      assignedFxUsd: 100,
      assignedCommissionUsd: 10,
    };
    const restored = restoreAvailableBeforeSavedWork(
      { usd: 340, ils: 360 },
      { ...saved, savedTurkeyUsd: 160 },
      "PS",
      true,
    );
    assert.equal(restored.usd, 340);
    assert.equal(restored.ils, 720);
    assert.equal(reconstructFromUsd(160, 100, 10), 50);
    assert.equal(reconstructFromUsdDeducted(140, 100, 10), 50);
  });

  it("reopens a saved week from stored movements without recreating them", () => {
    const work = buildWeekWorkState(
      {
        week: "AH-154",
        intake: {},
        expenses: [
          { id: "fee", amount: 10, currency: "USD", paymentMethod: "CASH", notes: "SCF|COMMISSION|TURKEY" },
          { id: "to-il", amount: 70, currency: "USD", paymentMethod: "CASH", notes: "SCF|TRANSFER|PS_TO_IL|USD" },
        ],
        fx: [{ id: "fx-ps", track: "PS", ilsAmount: 360, usdReceived: 100, rate: 3.6, commissionUsd: 0, commissionIls: 0, remainderBankIls: 0, note: "בקרת תזרים" }],
        turkey: [{ id: "tr-ps", type: "TRANSFER_TO_TURKEY", currency: "USD", amount: 160, reference: "PS" }],
      },
      3.6,
    );
    assert.equal(work.ps.fromUsd, 0);
    assert.equal(work.ps.fxIls, 360);
    assert.equal(work.ps.fxUsd, 100);
    assert.equal(work.ps.commissionUsd, 10);
    assert.equal(work.ps.savedTurkeyUsd, 160);
    assert.equal(work.ps.pendingTurkeyUsd, 0);
    assert.equal(work.ps.assignedFxUsd, 100);
    assert.equal(work.ps.transferUsd, 70);
    const available = availableBeforeWork(
      {
        PS_USD: { closing: 270 },
        PS_ILS: { closing: 360 },
        IL_USD: { closing: 70 },
        IL_ILS: { closing: 0 },
      },
      work,
    );
    assert.equal(available.ps.usd, 340);
    assert.equal(available.ps.ils, 720);
    assert.equal(available.il.usd, 0);
    const plan = planWorkScreen({
      psAvailable: available.ps,
      ilAvailable: available.il,
      ps: work.ps,
      il: work.il,
    });
    assert.equal(plan.ps.turkeyUsd, 0);
    assert.equal(plan.ps.usdAfter, 270);
  });

  it("keeps a historical PS cash-out expense separate from the Turkey cash amount", () => {
    const work = buildWeekWorkState(
      {
        week: "AH-154",
        intake: {},
        expenses: [{ id: "cash-out", amount: 40, currency: "USD", paymentMethod: "CASH", notes: "SCF|PS_CASH_OUT" }],
        fx: [],
        turkey: [{ id: "tr-ps", type: "TRANSFER_TO_TURKEY", currency: "USD", amount: 50, reference: "PS" }],
      },
      3.6,
    );
    assert.equal(work.ps.fromUsd, 0);
    assert.equal(work.ps.cashOutUsd, 40);
    assert.equal(work.ps.savedTurkeyUsd, 50);
    assert.equal(work.ps.pendingTurkeyUsd, 0);
    const restored = restoreAvailableBeforeSavedWork(
      { usd: 110, ils: 0 },
      { ...work.ps, savedTurkeyUsd: 50 },
      "PS",
      true,
    );
    assert.equal(restored.usd, 150);
    const plan = planWorkScreen({
      psAvailable: restored,
      ilAvailable: { usd: 0, ils: 0 },
      ps: work.ps,
      il: work.il,
    });
    assert.equal(plan.ps.turkeyUsd, 0);
    assert.equal(plan.ps.usdAfter, 110);
  });

  it("keeps later IL FX purchases in IL cash after an earlier saved Turkey transfer", () => {
    const work = buildWeekWorkState(
      {
        week: "AH-154",
        intake: {},
        expenses: [],
        fx: [
          { id: "fx-il-1", track: "IL", ilsAmount: 3600, usdReceived: 1200, rate: 3, commissionUsd: 0, commissionIls: 0, remainderBankIls: 0, turkeyTransferId: "tr-il-1" },
          { id: "fx-il-2", track: "IL", ilsAmount: 2100, usdReceived: 700, rate: 3, commissionUsd: 0, commissionIls: 0, remainderBankIls: 0 },
        ],
        turkey: [{ id: "tr-il-1", type: "TRANSFER_TO_TURKEY", currency: "USD", amount: 1200, reference: "IL", metadata: { assignedFxUsd: 1200, assignedCommissionUsd: 0, fromUsd: 0 } }],
      },
      3,
    );
    assert.equal(work.il.fromUsd, 1200);
    assert.equal(work.il.savedTurkeyUsd, 1200);
    assert.equal(work.il.pendingTurkeyUsd, 0);
    const plan = planWorkScreen({
      psAvailable: { usd: 0, ils: 0 },
      ilAvailable: { usd: 700, ils: 0 },
      ps: emptyWorkSideDraft(),
      il: work.il,
    });
    assert.equal(plan.il.turkeyUsd, 1200);
    assert.equal(plan.il.purchasedUsd, 1900);
    assert.equal(plan.il.usdAfter, 1400);
  });

  it("keeps the calculated Turkey amount as the default and saves a lower manual amount", () => {
    const auto = planWorkScreen({
      psAvailable: { usd: 1000, ils: 0 },
      ilAvailable: { usd: 0, ils: 0 },
      ps: { ...emptyWorkSideDraft(), fromUsd: 1000 },
      il: emptyWorkSideDraft(),
    });
    assert.equal(auto.ps.turkeyUsd, 1000);
    assert.equal(auto.ps.usdAfter, 0);
    const manual = planWorkScreen({
      psAvailable: { usd: 1000, ils: 0 },
      ilAvailable: { usd: 0, ils: 0 },
      ps: { ...emptyWorkSideDraft(), fromUsd: 800, turkeyUsd: 800, turkeyUsdManual: true },
      il: emptyWorkSideDraft(),
    });
    assert.equal(manual.ps.turkeyUsd, 800);
    assert.equal(manual.ps.usdAfter, 200);
    assert.equal(manual.turkeyPs, 800);
  });

  it("allows a manual Turkey amount above the available cash and shows a negative remainder", () => {
    const plan = planWorkScreen({
      psAvailable: { usd: 1000, ils: 0 },
      ilAvailable: { usd: 1000, ils: 0 },
      ps: { ...emptyWorkSideDraft(), fromUsd: 1200, turkeyUsd: 1200, turkeyUsdManual: true },
      il: { ...emptyWorkSideDraft(), fromUsd: 1200, turkeyUsd: 1200, turkeyUsdManual: true },
    });
    assert.equal(plan.ps.turkeyUsd, 1200);
    assert.equal(plan.ps.usdAfter, -200);
    assert.equal(plan.ps.usdOverdraft, true);
    assert.equal(plan.il.turkeyUsd, 1200);
    assert.equal(plan.il.usdAfter, -200);
    assert.equal(plan.il.usdOverdraft, true);
  });

  it("does not let the automatic formula overwrite a manual Turkey amount", () => {
    const draft = { ...emptyWorkSideDraft(), fromUsd: 800, turkeyUsd: 800, turkeyUsdManual: true };
    assert.equal(suggestedTurkeyUsd({ ...draft, fromUsd: 1000, turkeyUsdManual: false }, "PS"), 1000);
    const plan = planWorkScreen({
      psAvailable: { usd: 1000, ils: 0 },
      ilAvailable: { usd: 0, ils: 0 },
      ps: draft,
      il: emptyWorkSideDraft(),
    });
    assert.equal(plan.ps.turkeyUsd, 800);
    assert.equal(turkeyAmountMatchesSources(draft, "PS"), true);
    assert.equal(
      turkeyAmountMatchesSources({ ...emptyWorkSideDraft(), fromUsd: 1000, turkeyUsd: 800, turkeyUsdManual: true }, "PS"),
      false,
    );
  });

  it("assigns only the transferred share of pending FX so a later transfer can use the rest", () => {
    assert.deepEqual(splitTurkeyAssignment(800, 1000, 0), {
      assignedFxUsd: 800,
      assignedCommissionUsd: 0,
      fromUsd: 0,
    });
    const work = buildWeekWorkState(
      {
        week: "AH-154",
        intake: {},
        expenses: [],
        fx: [{ id: "fx-ps-1", track: "PS", ilsAmount: 3600, usdReceived: 1000, rate: 3.6, commissionUsd: 0, commissionIls: 0, remainderBankIls: 0 }],
        turkey: [
          {
            id: "tr-ps-1",
            type: "TRANSFER_TO_TURKEY",
            currency: "USD",
            amount: 800,
            reference: "PS",
            metadata: { assignedFxUsd: 800, assignedCommissionUsd: 0, fromUsd: 0 },
          },
        ],
      },
      3.6,
    );
    assert.equal(work.ps.savedTurkeyUsd, 800);
    assert.equal(work.ps.assignedFxUsd, 800);
    assert.equal(work.ps.pendingTurkeyUsd, 200);
    const plan = planWorkScreen({
      psAvailable: { usd: 0, ils: 0 },
      ilAvailable: { usd: 0, ils: 0 },
      ps: work.ps,
      il: work.il,
    });
    assert.equal(plan.ps.turkeyUsd, 200);
    assert.equal(plan.ps.usdAfter, 0);
  });

  it("nets a sourced Turkey reversal so a cancelled transfer leaves the cash book", () => {
    const work = buildWeekWorkState(
      {
        week: "AH-155",
        intake: {},
        expenses: [],
        fx: [],
        turkey: [
          {
            id: "tr-ps-5",
            type: "TRANSFER_TO_TURKEY",
            currency: "USD",
            amount: 5,
            reference: "PS",
            metadata: { assignedFxUsd: 0, assignedCommissionUsd: 0, fromUsd: 5 },
          },
          {
            id: "tr-ps-5-undo",
            type: "TRANSFER_REVERSAL",
            currency: "USD",
            amount: 5,
            reference: "PS",
            metadata: { reversedMovementId: "tr-ps-5" },
          },
        ],
      },
      3.6,
    );
    assert.equal(work.ps.savedTurkeyUsd, 0);
    assert.equal(work.il.savedTurkeyUsd, 0);
    const reverseSrc = readFileSync("src/lib/flow-control/turkey-transfer-balance-service.ts", "utf8");
    assert.match(reverseSrc, /reference: original\.reference/);
  });

  it("does not reuse a purchase already assigned to a saved transfer", () => {
    const plan = planWorkScreen({
      psAvailable: { usd: 300, ils: 0 },
      ilAvailable: { usd: 0, ils: 0 },
      ps: { ...emptyWorkSideDraft(), fxUsd: 100, fxIls: 360, fxRate: 3.6, assignedFxUsd: 100 },
      il: emptyWorkSideDraft(),
    });
    assert.equal(plan.ps.purchasedUsd, 100);
    assert.equal(plan.ps.turkeyUsd, 0);
    assert.equal(plan.ps.usdAfter, 300);
  });

  it("keeps purchased dollars available and transfers only the selected FX amount", () => {
    const work = buildWeekWorkState(
      {
        week: "AH-155",
        intake: {},
        expenses: [],
        fx: [{ id: "fx-ps-1", track: "PS", ilsAmount: 3000, usdReceived: 1000, rate: 3, commissionUsd: 0, commissionIls: 0, remainderBankIls: 0 }],
        turkey: [],
      },
      3,
    );
    assert.equal(work.ps.pendingTurkeyUsd, 1000);
    const plan = planWorkScreen({
      psAvailable: { usd: 0, ils: 0 },
      ilAvailable: { usd: 0, ils: 0 },
      ps: {
        ...work.ps,
        fromUsd: 0,
        fxTransferUsd: 600,
        fxTransferUsdManual: true,
      },
      il: work.il,
    });
    assert.equal(plan.ps.turkeyUsd, 600);
    assert.equal(plan.ps.usdAfter, 400);
    assert.deepEqual(turkeyAssignmentParts({ ...work.ps, fxTransferUsd: 600, fxTransferUsdManual: true }, "PS"), {
      assignedFxUsd: 600,
      assignedCommissionUsd: 0,
      fromUsd: 0,
      turkeyUsd: 600,
    });
  });

  it("supports three partial transfers from the same FX purchase", () => {
    const purchase = {
      id: "fx-ps-1",
      track: "PS" as const,
      ilsAmount: 3000,
      usdReceived: 1000,
      rate: 3,
      commissionUsd: 0,
      commissionIls: 0,
      remainderBankIls: 0,
    };
    const afterFirst = buildWeekWorkState(
      {
        week: "AH-155",
        intake: {},
        expenses: [],
        fx: [purchase],
        turkey: [{ id: "tr-1", type: "TRANSFER_TO_TURKEY", currency: "USD", amount: 400, reference: "PS", metadata: { assignedFxUsd: 400, assignedCommissionUsd: 0, fromUsd: 0, commissionDeducted: true } }],
      },
      3,
    );
    assert.equal(afterFirst.ps.pendingTurkeyUsd, 600);
    const afterSecond = buildWeekWorkState(
      {
        week: "AH-155",
        intake: {},
        expenses: [],
        fx: [purchase],
        turkey: [
          { id: "tr-1", type: "TRANSFER_TO_TURKEY", currency: "USD", amount: 400, reference: "PS", metadata: { assignedFxUsd: 400, assignedCommissionUsd: 0, fromUsd: 0, commissionDeducted: true } },
          { id: "tr-2", type: "TRANSFER_TO_TURKEY", currency: "USD", amount: 300, reference: "PS", metadata: { assignedFxUsd: 300, assignedCommissionUsd: 0, fromUsd: 0, commissionDeducted: true } },
        ],
      },
      3,
    );
    assert.equal(afterSecond.ps.pendingTurkeyUsd, 300);
    const afterThird = buildWeekWorkState(
      {
        week: "AH-155",
        intake: {},
        expenses: [],
        fx: [purchase],
        turkey: [
          { id: "tr-1", type: "TRANSFER_TO_TURKEY", currency: "USD", amount: 400, reference: "PS", metadata: { assignedFxUsd: 400, assignedCommissionUsd: 0, fromUsd: 0, commissionDeducted: true } },
          { id: "tr-2", type: "TRANSFER_TO_TURKEY", currency: "USD", amount: 300, reference: "PS", metadata: { assignedFxUsd: 300, assignedCommissionUsd: 0, fromUsd: 0, commissionDeducted: true } },
          { id: "tr-3", type: "TRANSFER_TO_TURKEY", currency: "USD", amount: 300, reference: "PS", metadata: { assignedFxUsd: 300, assignedCommissionUsd: 0, fromUsd: 0, commissionDeducted: true } },
        ],
      },
      3,
    );
    assert.equal(afterThird.ps.fxUsd, 1000);
    assert.equal(afterThird.ps.assignedFxUsd, 1000);
    assert.equal(afterThird.ps.pendingTurkeyUsd, 0);
    assert.equal(afterThird.ps.savedTurkeyUsd, 1000);
    const leftover = unassignedFxPurchases(
      [purchase],
      [{ id: "tr-1", type: "TRANSFER_TO_TURKEY", currency: "USD", amount: 400, reference: "PS", metadata: { assignedFxUsd: 400, assignedCommissionUsd: 0, fromUsd: 0, commissionDeducted: true } }],
      "PS",
      400,
      0,
    );
    assert.equal(leftover[0]?.usdReceived, 600);
    assert.deepEqual(fxPurchaseIdsForAssignedUsd(leftover, 300), ["fx-ps-1"]);
    assert.deepEqual(fxPurchaseIdsFullyConsumed(leftover, 300), []);
    assert.deepEqual(fxPurchaseIdsFullyConsumed(leftover, 600), ["fx-ps-1"]);
  });

  it("calculates PS as cash plus selected FX minus commission, and IL as cash out only", () => {
    const ps = planWorkScreen({
      psAvailable: { usd: 1000, ils: 0 },
      ilAvailable: { usd: 0, ils: 0 },
      ps: {
        ...emptyWorkSideDraft(),
        fromUsd: 1000,
        fxUsd: 1000,
        fxIls: 3000,
        fxRate: 3,
        fxTransferUsd: 600,
        fxTransferUsdManual: true,
        commissionUsd: 100,
      },
      il: emptyWorkSideDraft(),
    });
    assert.equal(ps.ps.turkeyUsd, 1500);
    assert.equal(ps.ps.usdAfter, 400);
    const il = planWorkScreen({
      psAvailable: { usd: 0, ils: 0 },
      ilAvailable: { usd: 1000, ils: 3000 },
      ps: emptyWorkSideDraft(),
      il: {
        ...emptyWorkSideDraft(),
        fromUsd: 1000,
        fxUsd: 1000,
        fxIls: 3000,
        commissionUsd: 100,
        commissionIls: 100,
      },
    });
    assert.equal(il.il.turkeyUsd, 1000);
    assert.equal(il.il.usdAfter, 1000);
    assert.equal(il.il.ilsAfter, -100);
  });

  it("does not deduct an already assigned commission on a later transfer", () => {
    const work = buildWeekWorkState(
      {
        week: "AH-155",
        intake: {},
        expenses: [{ id: "fee", amount: 100, currency: "USD", paymentMethod: "CASH", notes: "SCF|COMMISSION" }],
        fx: [],
        turkey: [
          {
            id: "tr-1",
            type: "TRANSFER_TO_TURKEY",
            currency: "USD",
            amount: 900,
            reference: "PS",
            metadata: { assignedFxUsd: 0, assignedCommissionUsd: 100, fromUsd: 1000, commissionDeducted: true },
          },
        ],
      },
      3,
    );
    assert.equal(work.ps.assignedCommissionUsd, 100);
    const plan = planWorkScreen({
      psAvailable: { usd: 200, ils: 0 },
      ilAvailable: { usd: 0, ils: 0 },
      ps: { ...work.ps, fromUsd: 100 },
      il: work.il,
    });
    assert.equal(plan.ps.turkeyUsd, 100);
    assert.equal(plan.ps.usdAfter, 100);
  });

  it("saves a new commission as a cash deduction and keeps historical Turkey commission notes", () => {
    const persist = readFileSync("src/lib/flow-control/work-screen-persist.ts", "utf8");
    const screen = readFileSync("src/components/admin/cashflow-control/CashflowControlScreen.tsx", "utf8");
    assert.match(persist, /notes: WORK_COMMISSION_NOTE/);
    assert.match(persist, /WORK_COMMISSION_IN_TURKEY_NOTE/);
    assert.match(persist, /commissionDeducted: !psDraft.commissionInTurkey/);
    assert.match(persist, /turkeyAmountMatchesSources/);
    assert.match(persist, /fxPurchaseIdsFullyConsumed/);
    assert.match(screen, /רכישות מט״ח זמינות בדולר/);
    assert.match(screen, /כמה להעביר מרכישת מט״ח\?/);
    assert.doesNotMatch(screen, /כמה להעביר לקופת דולר IL\?/);
    assert.doesNotMatch(screen, /סה״כ שקל IL/);
    assert.match(screen, /סה״כ העברה לטורקיה בדולר/);
    assert.match(screen, /עמלת בנק IL בשקלים \(₪\)/);
    assert.match(screen, /העברה לטורקיה IL בדולר/);
    assert.doesNotMatch(screen, /עמלה IL בדולר/);
    assert.doesNotMatch(screen, /scf-work__final/);
    assert.doesNotMatch(screen, /\["יתרת IL בדולר"/);
    assert.doesNotMatch(screen, /\["יתרת IL בשקל"/);
    assert.doesNotMatch(screen, /\["יתרת PS בדולר"/);
    assert.doesNotMatch(screen, /\["יתרת PS בשקל"/);
    assert.match(screen, /צפוי לפני שמירה/);
    assert.match(screen, /שער דולר לרכישה/);
    assert.doesNotMatch(screen, /סכום הדולרים שנרכש בפועל/);
    assert.match(screen, /saveGate/);
  });
});
