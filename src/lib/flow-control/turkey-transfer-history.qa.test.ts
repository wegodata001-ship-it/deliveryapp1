import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { accumulateTurkeySettlement } from "@/lib/flow-control/simple-cash-flow";
import {
  buildTurkeyTransferHistory,
  turkeyHistoryComponents,
  type TurkeyHistoryMovement,
} from "@/lib/flow-control/turkey-transfer-history";

function move(partial: Partial<TurkeyHistoryMovement> & { id: string }): TurkeyHistoryMovement {
  return {
    countryCode: "TR",
    weekCode: "AH-154",
    type: "TRANSFER_TO_TURKEY",
    currency: "USD",
    amount: 100,
    reference: "PS",
    notes: "בקרת תזרים",
    metadata: { fromUsd: 40, assignedFxUsd: 50, assignedCommissionUsd: 10 },
    createdAt: "2026-12-20T10:00:00.000Z",
    createdByName: "Dev Admin",
    ...partial,
  };
}

describe("turkey transfer history", () => {
  it("keeps two transfers in the same week as separate records", () => {
    const result = buildTurkeyTransferHistory({
      countryCode: "TR",
      movements: [
        move({ id: "a", amount: 80, createdAt: "2026-12-20T08:00:00.000Z" }),
        move({ id: "b", amount: 20, createdAt: "2026-12-21T08:00:00.000Z" }),
      ],
    });
    assert.equal(result.rows.length, 2);
    assert.equal(result.kpis.transferCount, 2);
    assert.equal(result.kpis.psUsd, 100);
    assert.equal(result.rows[0]?.id, "b");
  });

  it("splits IL and PS and does not count IL inside PS", () => {
    const result = buildTurkeyTransferHistory({
      countryCode: "TR",
      movements: [
        move({ id: "ps", amount: 70, reference: "PS" }),
        move({ id: "il", amount: 30, reference: "IL", metadata: { fromUsd: 30, assignedFxUsd: 0, assignedCommissionUsd: 0 } }),
      ],
    });
    assert.equal(result.kpis.psUsd, 70);
    assert.equal(result.kpis.ilUsd, 30);
    assert.equal(result.kpis.totalUsd, 100);
    const settlement = accumulateTurkeySettlement(
      ["AH-154"],
      { "AH-154": 0 },
      new Map([
        [
          "AH-154",
          [
            { id: "ps", type: "TRANSFER_TO_TURKEY", currency: "USD", amount: 70, reference: "PS" },
            { id: "il", type: "TRANSFER_TO_TURKEY", currency: "USD", amount: 30, reference: "IL" },
          ],
        ],
      ]),
    ).get("AH-154");
    assert.equal(settlement?.transfersUsd, result.kpis.totalUsd);
    assert.equal(settlement?.psUsd, result.kpis.psUsd);
    assert.equal(settlement?.ilUsd, result.kpis.ilUsd);
  });

  it("excludes reversed, draft, and unsaved amounts", () => {
    const result = buildTurkeyTransferHistory({
      countryCode: "TR",
      movements: [
        move({ id: "kept", amount: 50 }),
        move({ id: "gone", amount: 25 }),
        move({
          id: "rev",
          type: "TRANSFER_REVERSAL",
          amount: 25,
          metadata: { reversedMovementId: "gone" },
        }),
        move({ id: "alloc", type: "CASH_COUNT_ALLOCATION", amount: 200 }),
      ],
    });
    assert.deepEqual(result.rows.map((row) => row.id), ["kept"]);
    assert.equal(result.kpis.totalUsd, 50);
    assert.equal(result.kpis.transferCount, 1);
  });

  it("shows a weekly summary only when no original transfer records exist", () => {
    const withMoves = buildTurkeyTransferHistory({
      countryCode: "TR",
      movements: [move({ id: "ps", amount: 40 })],
      weekSummaries: [{ weekCode: "AH-154", countryCode: "TR", turkeyTransferUsd: 999, turkeyTransferIls: null }],
    });
    assert.equal(withMoves.rows.length, 1);
    assert.equal(withMoves.rows[0]?.kind, "TRANSFER");
    assert.equal(withMoves.kpis.totalUsd, 40);

    const summaryOnly = buildTurkeyTransferHistory({
      countryCode: "TR",
      movements: [],
      weekSummaries: [{ weekCode: "AH-10", countryCode: "TR", turkeyTransferUsd: 15, turkeyTransferIls: null }],
    });
    assert.equal(summaryOnly.rows.length, 1);
    assert.equal(summaryOnly.rows[0]?.kind, "WEEKLY_SUMMARY");
    assert.equal(summaryOnly.rows[0]?.transferNumber, "סיכום היסטורי");
    assert.equal(summaryOnly.kpis.transferCount, 0);
    assert.equal(summaryOnly.kpis.totalUsd, 0);
  });

  it("does not mix China or UAE transfers into Turkey history", () => {
    const result = buildTurkeyTransferHistory({
      countryCode: "TR",
      movements: [
        move({ id: "tr", amount: 10, countryCode: "TR" }),
        move({ id: "cn", amount: 80, countryCode: "CN" }),
        move({ id: "ae", amount: 90, countryCode: "AE" }),
      ],
    });
    assert.deepEqual(result.rows.map((row) => row.id), ["tr"]);
    assert.equal(result.kpis.totalUsd, 10);
  });

  it("filters by source, week, and date without collapsing weeks", () => {
    const result = buildTurkeyTransferHistory({
      countryCode: "TR",
      movements: [
        move({ id: "old", weekCode: "AH-150", createdAt: "2026-11-22T08:00:00.000Z", amount: 12 }),
        move({ id: "il", weekCode: "AH-154", reference: "IL", createdAt: "2026-12-20T08:00:00.000Z", amount: 8 }),
        move({ id: "ps", weekCode: "AH-154", reference: "PS", createdAt: "2026-12-21T08:00:00.000Z", amount: 9 }),
      ],
      filters: { fromWeek: "AH-154", toWeek: "AH-154", source: "IL" },
    });
    assert.deepEqual(result.rows.map((row) => row.id), ["il"]);
    assert.equal(result.kpis.ilUsd, 8);
    assert.equal(result.kpis.psUsd, 0);
  });

  it("loads history from original transfer records and the active country", () => {
    const action = readFileSync("src/app/admin/cash-flow/turkey-transfer-history-action.ts", "utf8");
    const screen = readFileSync("src/components/admin/cashflow-control/CashflowControlScreen.tsx", "utf8");
    assert.match(action, /requireExplicitCountryScope/);
    assert.match(action, /turkeyTransferMovement\.findMany/);
    assert.match(action, /countryCode: scope\.workCountry/);
    assert.match(screen, /היסטוריית העברות לטורקיה/);
    assert.match(screen, /TurkeyTransferHistoryModal/);
    assert.match(screen, /העברות לטורקיה מ-PS/);
    assert.match(screen, /העברות לטורקיה מ-IL/);
    assert.match(screen, /סה״כ העברות לטורקיה/);
    assert.match(screen, /יתרה להעברה לטורקיה/);
    assert.match(screen, /openHistory\("PS", true\)/);
    assert.match(screen, /openHistory\("IL", true\)/);
    assert.match(screen, /turkeySettlement\(ordersAmount, turkeyOutUsd\.PS, turkeyOutUsd\.IL\)/);
  });

  it("keeps IL transfers out of the PS total and remaining equal to orders minus both sources", () => {
    const settlement = accumulateTurkeySettlement(
      ["AH-154"],
      { "AH-154": 13410.55 },
      new Map([
        [
          "AH-154",
          [
            { id: "ps", type: "TRANSFER_TO_TURKEY", currency: "USD" as const, amount: 4686.33, reference: "PS" },
            { id: "il", type: "TRANSFER_TO_TURKEY", currency: "USD" as const, amount: 1000, reference: "IL" },
          ],
        ],
      ]),
    ).get("AH-154");
    assert.equal(settlement?.psUsd, 4686.33);
    assert.equal(settlement?.ilUsd, 1000);
    assert.equal(settlement?.transfersUsd, 5686.33);
    assert.equal(settlement?.balanceUsd, 7724.22);
  });

  it("reconstructs cash from a deducted commission without rewriting historical included commission", () => {
    const deducted = turkeyHistoryComponents(1500, {
      assignedFxUsd: 600,
      assignedCommissionUsd: 100,
      commissionDeducted: true,
    });
    assert.equal(deducted.fromUsd, 1000);
    assert.equal(deducted.commissionDeducted, true);
    const historical = turkeyHistoryComponents(160, {
      assignedFxUsd: 100,
      assignedCommissionUsd: 10,
    });
    assert.equal(historical.fromUsd, 50);
    assert.equal(historical.commissionDeducted, false);
  });
});
