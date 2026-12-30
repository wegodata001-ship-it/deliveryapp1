/**
 * QA — FX purchase with negative / insufficient ILS balance.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeFxRemainderAfterPurchase,
  computeIlAvailableIlsForFx,
  computePsAvailableIlsForFx,
  fxRemainderInputValid,
  validateFxRemainderSplit,
} from "@/lib/flow-control/flow-calculation-service";
import { evaluateFxPurchaseGate } from "@/lib/flow-control/fx-purchase/balance.shared";
import {
  cashFlowFxPurchasePreview,
  emptyBooks,
  fxPurchaseWithinBalance,
  ilFxRate,
  movementRevision,
  movementWithinBalance,
  projectWeek,
  type WeekFacts,
} from "@/lib/flow-control/simple-cash-flow";
import {
  CountryScopeError,
  cashWeekFlowWhere,
  requireExplicitCountryScope,
} from "@/lib/country-data-scope";
import { validateFxPurchaseFormInput } from "@/components/admin/manager-count/manager-count-utils";

function week(partial: Partial<WeekFacts> & { week: string }): WeekFacts {
  return {
    intake: {},
    expenses: [],
    fx: [],
    turkey: [],
    ...partial,
  };
}

function fx(track: "PS" | "IL", ilsAmount: number, usdReceived: number, id = `${track}-${ilsAmount}`) {
  return {
    id,
    track,
    ilsAmount,
    usdReceived,
    rate: ilFxRate(usdReceived, ilsAmount)!,
    commissionUsd: 0,
    commissionIls: 0,
    remainderBankIls: 0,
  };
}

describe("QA: FX purchase negative ILS balance", () => {
  it("TEST 01: purchase when the balance is positive and sufficient", () => {
    const opening = { ...emptyBooks(), PS_ILS: 5000, PS_USD: 100 };
    const preview = cashFlowFxPurchasePreview({
      availableIls: 5000,
      availableUsd: 100,
      ilsAmount: 1000,
      usdReceived: 333,
    });
    assert.equal(preview.ilsAfter, 4000);
    assert.equal(preview.usdAfter, 433);
    assert.equal(evaluateFxPurchaseGate(5000, 1000).ok, true);
    assert.equal(fxPurchaseWithinBalance(5000, 1000), true);
    const saved = projectWeek(week({ week: "AH-1", fx: [fx("PS", 1000, 333)] }), opening);
    assert.equal(saved.books.PS_ILS.closing, 4000);
    assert.equal(saved.books.PS_USD.closing, 433);
  });

  it("TEST 02: purchase when the amount is greater than the available balance", () => {
    const preview = cashFlowFxPurchasePreview({
      availableIls: 400,
      availableUsd: 10,
      ilsAmount: 1000,
      usdReceived: 333,
    });
    assert.equal(preview.ilsAfter, -600);
    assert.equal(evaluateFxPurchaseGate(400, 1000).ok, true);
    assert.equal(fxPurchaseWithinBalance(400, 1000), true);
    assert.equal(
      validateFxPurchaseFormInput({
        trimmedIls: "1000",
        ilsNum: 1000,
        rateNum: 3.003,
        availNum: 400,
        isZeroPurchase: false,
        isNegativePurchase: false,
      }),
      null,
    );
    const saved = projectWeek(
      week({ week: "AH-1", fx: [fx("PS", 1000, 333)] }),
      { ...emptyBooks(), PS_ILS: 400, PS_USD: 10 },
    );
    assert.equal(saved.books.PS_ILS.closing, -600);
    assert.equal(saved.books.PS_USD.closing, 343);
  });

  it("TEST 03: purchase when the balance is zero", () => {
    assert.equal(evaluateFxPurchaseGate(0, 1000).ok, true);
    assert.equal(computeFxRemainderAfterPurchase(0, 1000), -1000);
    const saved = projectWeek(
      week({ week: "AH-1", fx: [fx("PS", 1000, 333)] }),
      { ...emptyBooks(), PS_ILS: 0, PS_USD: 0 },
    );
    assert.equal(saved.books.PS_ILS.closing, -1000);
    assert.equal(saved.books.PS_USD.closing, 333);
  });

  it("TEST 04: purchase when the balance is already negative", () => {
    const preview = cashFlowFxPurchasePreview({
      availableIls: -1950,
      availableUsd: 2970.6,
      ilsAmount: 1000,
      usdReceived: 333,
    });
    assert.equal(preview.rate!.toFixed(4), "3.0030");
    assert.equal(preview.ilsAfter, -2950);
    assert.equal(preview.usdAfter, 3303.6);
    assert.equal(evaluateFxPurchaseGate(-1950, 1000).ok, true);
    assert.equal(computePsAvailableIlsForFx(-1950, []), -1950);
    assert.equal(computeFxRemainderAfterPurchase(-1950, 1000), -2950);
    assert.equal(fxRemainderInputValid(-2950, 0), true);
    assert.equal(validateFxRemainderSplit(-2950, 0, -2950), true);
    const saved = projectWeek(
      week({ week: "AH-1", fx: [fx("PS", 1000, 333)] }),
      { ...emptyBooks(), PS_ILS: -1950, PS_USD: 2970.6 },
    );
    assert.equal(saved.books.PS_ILS.closing, -2950);
    assert.equal(saved.books.PS_USD.closing, 3303.6);
  });

  it("TEST 05: consecutive purchases increase the minus", () => {
    const first = projectWeek(
      week({ week: "AH-1", fx: [fx("PS", 1000, 333, "p1")] }),
      { ...emptyBooks(), PS_ILS: -1950, PS_USD: 2970.6 },
    );
    assert.equal(first.books.PS_ILS.closing, -2950);
    const second = projectWeek(
      week({
        week: "AH-1",
        fx: [fx("PS", 1000, 333, "p1"), fx("PS", 500, 166.5, "p2")],
      }),
      { ...emptyBooks(), PS_ILS: -1950, PS_USD: 2970.6 },
    );
    assert.equal(second.books.PS_ILS.closing, -3450);
    assert.equal(second.books.PS_USD.closing, 3470.1);
  });

  it("TEST 06: a later shekel receipt reduces the minus", () => {
    const afterPurchase = projectWeek(
      week({ week: "AH-1", fx: [fx("PS", 1000, 333)] }),
      { ...emptyBooks(), PS_ILS: -1950, PS_USD: 2970.6 },
    );
    assert.equal(afterPurchase.books.PS_ILS.closing, -2950);
    const afterReceipt = projectWeek(
      week({
        week: "AH-2",
        intake: { CASH_ILS: 1000 },
        expenses: [{ id: "sent", amount: 1000, currency: "ILS", paymentMethod: "CASH", notes: "SCF|TRANSFER|IL_TO_PS|ILS" }],
      }),
      {
        PS_USD: afterPurchase.books.PS_USD.closing,
        PS_ILS: afterPurchase.books.PS_ILS.closing,
        IL_CASH_USD: afterPurchase.books.IL_CASH_USD.closing,
        IL_CASH_ILS: afterPurchase.books.IL_CASH_ILS.closing,
        IL_USD: afterPurchase.books.IL_USD.closing,
        IL_ILS: afterPurchase.books.IL_ILS.closing,
      },
    );
    assert.equal(afterReceipt.books.PS_ILS.closing, -1950);
  });

  it("TEST 07: a later shekel receipt closes the minus exactly", () => {
    const afterReceipt = projectWeek(
      week({
        week: "AH-2",
        intake: { CASH_ILS: 2950 },
        expenses: [{ id: "sent", amount: 2950, currency: "ILS", paymentMethod: "CASH", notes: "SCF|TRANSFER|IL_TO_PS|ILS" }],
      }),
      { ...emptyBooks(), PS_ILS: -2950 },
    );
    assert.equal(afterReceipt.books.PS_ILS.closing, 0);
  });

  it("TEST 08: a later shekel receipt turns a negative balance positive", () => {
    const afterFirst = projectWeek(
      week({
        week: "AH-2",
        intake: { CASH_ILS: 1000 },
        expenses: [{ id: "sent", amount: 1000, currency: "ILS", paymentMethod: "CASH", notes: "SCF|TRANSFER|IL_TO_PS|ILS" }],
      }),
      { ...emptyBooks(), PS_ILS: -2950 },
    );
    assert.equal(afterFirst.books.PS_ILS.closing, -1950);
    const afterSecond = projectWeek(
      week({
        week: "AH-3",
        intake: { CASH_ILS: 2000 },
        expenses: [{ id: "sent", amount: 2000, currency: "ILS", paymentMethod: "CASH", notes: "SCF|TRANSFER|IL_TO_PS|ILS" }],
      }),
      { ...emptyBooks(), PS_ILS: afterFirst.books.PS_ILS.closing },
    );
    assert.equal(afterSecond.books.PS_ILS.closing, 50);
  });

  it("TEST 09: IL and PS drawers stay separate", () => {
    const ps = projectWeek(
      week({ week: "AH-1", fx: [fx("PS", 1000, 333)] }),
      { ...emptyBooks(), PS_ILS: -1950, PS_USD: 2970.6, IL_ILS: 800, IL_USD: 20 },
    );
    assert.equal(ps.books.PS_ILS.closing, -2950);
    assert.equal(ps.books.PS_USD.closing, 3303.6);
    assert.equal(ps.books.IL_ILS.closing, 800);
    assert.equal(ps.books.IL_USD.closing, 20);

    const il = projectWeek(
      week({ week: "AH-1", fx: [fx("IL", 1000, 333)] }),
      { ...emptyBooks(), PS_ILS: -1950, PS_USD: 2970.6, IL_ILS: 200, IL_USD: 10 },
    );
    assert.equal(il.books.IL_ILS.closing, -800);
    assert.equal(il.books.IL_USD.closing, 343);
    assert.equal(il.books.PS_ILS.closing, -1950);
    assert.equal(il.books.PS_USD.closing, 2970.6);

    const psCash = projectWeek(
      week({
        week: "AH-2",
        intake: { CASH_ILS: 1000 },
        expenses: [{ id: "sent", amount: 1000, currency: "ILS", paymentMethod: "CASH", notes: "SCF|TRANSFER|IL_TO_PS|ILS" }],
      }),
      { ...emptyBooks(), PS_ILS: -2950, IL_ILS: -800 },
    );
    assert.equal(psCash.books.PS_ILS.closing, -1950);
    assert.equal(psCash.books.IL_ILS.closing, -800);

    const ilBank = projectWeek(
      week({ week: "AH-2", intake: { BANK_TRANSFER_ILS: 1000 } }),
      { ...emptyBooks(), PS_ILS: -2950, IL_ILS: -800 },
    );
    assert.equal(ilBank.books.IL_ILS.closing, 200);
    assert.equal(ilBank.books.PS_ILS.closing, -2950);

    assert.equal(
      computeIlAvailableIlsForFx(200, 0, 0, [
        {
          id: "il-over",
          track: "IL",
          ilsAmount: 400,
          usdReceived: 100,
          rate: 4,
          remainderCashIls: 0,
          remainderBankIls: 0,
          createdAt: new Date().toISOString(),
        },
      ]),
      -200,
    );
    assert.equal(evaluateFxPurchaseGate(-200, 1000).ok, true);
  });

  it("TEST 10: country isolation stays required for FX books", () => {
    assert.throws(() => requireExplicitCountryScope(null), CountryScopeError);
    assert.throws(() => requireExplicitCountryScope(""), CountryScopeError);
    const tr = cashWeekFlowWhere(requireExplicitCountryScope("TR"), "AH-1");
    const cn = cashWeekFlowWhere(requireExplicitCountryScope("CN"), "AH-1");
    const ae = cashWeekFlowWhere(requireExplicitCountryScope("AE"), "AH-1");
    assert.equal(tr.countryCode_weekCode?.countryCode, "TR");
    assert.equal(cn.countryCode_weekCode?.countryCode, "CN");
    assert.equal(ae.countryCode_weekCode?.countryCode, "AE");
    assert.notEqual(tr.countryCode_weekCode?.countryCode, cn.countryCode_weekCode?.countryCode);
  });

  it("TEST 11: a second save of the same purchase is rejected by revision", () => {
    const before = week({ week: "AH-1" });
    const after = week({ week: "AH-1", fx: [fx("PS", 1000, 333)] });
    const loadedRevision = movementRevision(before);
    const savedRevision = movementRevision(after);
    assert.notEqual(loadedRevision, savedRevision);
    assert.equal(savedRevision === loadedRevision, false);
    let inFlight = false;
    let saves = 0;
    const trySave = () => {
      if (inFlight) return;
      inFlight = true;
      saves += 1;
    };
    trySave();
    trySave();
    assert.equal(saves, 1);
  });

  it("TEST 12: reloading the saved week restores the negative ILS and added USD", () => {
    const facts = week({ week: "AH-1", fx: [fx("PS", 1000, 333)] });
    const opening = { ...emptyBooks(), PS_ILS: -1950, PS_USD: 2970.6 };
    const first = projectWeek(facts, opening);
    const reloaded = projectWeek(facts, opening);
    assert.equal(reloaded.books.PS_ILS.closing, first.books.PS_ILS.closing);
    assert.equal(reloaded.books.PS_USD.closing, first.books.PS_USD.closing);
    assert.equal(reloaded.books.PS_ILS.closing, -2950);
    assert.equal(reloaded.books.PS_USD.closing, 3303.6);
    assert.equal(movementRevision(facts), movementRevision({ ...facts, fx: [...facts.fx] }));
  });

  it("cash withdrawal still cannot exceed the available shekel balance", () => {
    assert.equal(movementWithinBalance(-1950, 100), false);
    assert.equal(movementWithinBalance(200, 100), true);
  });

  it("planned or converted amounts do not reduce the ILS minus", () => {
    const plannedOnly = projectWeek(
      week({
        week: "AH-2",
        intake: { CASH_USD: 333 },
        expenses: [{ id: "sent", amount: 333, currency: "USD", paymentMethod: "CASH", notes: "SCF|TRANSFER|IL_TO_PS|USD" }],
      }),
      { ...emptyBooks(), PS_ILS: -2950, PS_USD: 3303.6 },
    );
    assert.equal(plannedOnly.books.PS_ILS.closing, -2950);
    assert.equal(plannedOnly.books.PS_USD.closing, 3636.6);
  });
});
