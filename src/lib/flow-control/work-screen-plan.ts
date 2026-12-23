/**
 * תוכנית מסך העבודה השבועי.
 * דולר שנרכש ב-PS = שקלים / שער. ב-IL נשאר סכום הדולר שהוזן, או שקלים / שער.
 * שער רכישה ב-PS הוא השער שהוזן. ב-IL שער רכישה = שקלים / דולרים.
 * העברת PS לטורקיה = דולר שיצא מקופת PS + דולר שנרכש + עמלת PS.
 * העברת IL לטורקיה = דולר שיצא מקופת IL + דולר שנרכש + עמלת דולר המיועדת להעברה.
 * עמלת IL בשקלים נשארת בשקלים ואינה מחוברת לדולר בלי המרה.
 */

import {
  ilFxRate,
  roundMoney,
  TRANSFER_NOTE,
  usdFromIls,
  type WeekFacts,
} from "@/lib/flow-control/simple-cash-flow";

export const WORK_FX_NOTE = "בקרת תזרים";
export const WORK_COMMISSION_NOTE = "SCF|COMMISSION";
export const WORK_COMMISSION_IN_TURKEY_NOTE = "SCF|COMMISSION|TURKEY";
export const WORK_CASH_OUT_NOTE = "SCF|PS_CASH_OUT";
export const WORK_TRANSFER_USD_NOTE = "SCF|TRANSFER|PS_TO_IL|USD";
export const WORK_TRANSFER_ILS_NOTE = "SCF|TRANSFER|PS_TO_IL|ILS";

export type CommissionDirection = "IN" | "OUT";

export type WorkSideDraft = {
  fromUsd: number;
  fxUsd: number;
  fxIls: number;
  fxRate: number;
  commissionUsd: number;
  commissionIls: number;
  commissionDirection: CommissionDirection;
  turkeyUsd: number;
  transferUsd: number;
  transferIls: number;
  cashOutUsd: number;
  cashOutIls: number;
  commissionInTurkey: boolean;
};

export type WorkSideAvailable = {
  usd: number;
  ils: number;
};

export type WorkSidePlan = {
  purchasedUsd: number;
  commissionUsd: number;
  commissionIls: number;
  turkeyUsd: number;
  usdAfter: number;
  ilsAfter: number;
  usdOverdraft: boolean;
  ilsOverdraft: boolean;
};

export type WorkScreenPlan = {
  ps: WorkSidePlan;
  il: WorkSidePlan;
  turkeyPs: number;
  turkeyIl: number;
  turkeyTotal: number;
};

export function emptyWorkSideDraft(): WorkSideDraft {
  return {
    fromUsd: 0,
    fxUsd: 0,
    fxIls: 0,
    fxRate: 0,
    commissionUsd: 0,
    commissionIls: 0,
    commissionDirection: "OUT",
    turkeyUsd: 0,
    transferUsd: 0,
    transferIls: 0,
    cashOutUsd: 0,
    cashOutIls: 0,
    commissionInTurkey: false,
  };
}

export function parseWorkAmount(raw: string): number {
  const n = Number(String(raw ?? "").replace(",", ".").trim());
  if (!Number.isFinite(n) || n < 0) return 0;
  return roundMoney(n);
}

export function parseWorkRate(raw: string): number {
  const n = Number(String(raw ?? "").replace(",", ".").trim());
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n * 10000) / 10000;
}

export function commissionUsdFromIls(ils: number, rate: number): number {
  if (!(ils > 0) || !(rate > 0)) return 0;
  return usdFromIls(ils, rate) ?? 0;
}

export function purchasedUsdFromIls(ils: number, rate: number): number {
  if (!(ils > 0) || !(rate > 0)) return 0;
  return usdFromIls(ils, rate) ?? 0;
}

export function purchaseRateFromAmounts(usd: number, ils: number): number {
  const rate = ilFxRate(usd, ils);
  if (rate == null) return 0;
  return Math.round(rate * 10000) / 10000;
}

export function purchasedUsdFromDraft(
  draft: Pick<WorkSideDraft, "fxUsd" | "fxIls" | "fxRate">,
  side: "PS" | "IL" = "IL",
): number {
  if (side === "PS") {
    if (draft.fxUsd > 0) return roundMoney(draft.fxUsd);
    return purchasedUsdFromIls(draft.fxIls, draft.fxRate);
  }
  if (draft.fxUsd > 0) return roundMoney(draft.fxUsd);
  return purchasedUsdFromIls(draft.fxIls, draft.fxRate);
}

export function purchaseRateFromDraft(
  draft: Pick<WorkSideDraft, "fxUsd" | "fxIls" | "fxRate">,
  side: "PS" | "IL" = "IL",
): number {
  if (side === "PS" && draft.fxRate > 0) return parseWorkRate(String(draft.fxRate));
  if (draft.fxUsd > 0 && draft.fxIls > 0) return purchaseRateFromAmounts(draft.fxUsd, draft.fxIls);
  return draft.fxRate > 0 ? parseWorkRate(String(draft.fxRate)) : 0;
}

export function psTurkeyUsd(draft: Pick<WorkSideDraft, "fromUsd" | "commissionUsd">, purchasedUsd: number): number {
  return roundMoney(draft.fromUsd + purchasedUsd + draft.commissionUsd);
}

export function ilTurkeyUsd(
  draft: Pick<WorkSideDraft, "fromUsd" | "commissionUsd" | "commissionInTurkey">,
  purchasedUsd: number,
): number {
  const commissionUsd = draft.commissionInTurkey ? roundMoney(draft.commissionUsd) : 0;
  return roundMoney(draft.fromUsd + purchasedUsd + commissionUsd);
}

function signedCommissionIls(draft: WorkSideDraft): number {
  const amount = roundMoney(Math.abs(draft.commissionIls));
  if (!(amount > 0)) return 0;
  return draft.commissionDirection === "IN" ? -amount : amount;
}

export function planWorkSide(
  available: WorkSideAvailable,
  draft: WorkSideDraft,
  side: "PS" | "IL",
): WorkSidePlan {
  const purchasedUsd = purchasedUsdFromDraft(draft, side);
  const commissionUsd = side === "PS" ? roundMoney(draft.commissionUsd) : 0;
  const commissionIls = side === "IL" ? signedCommissionIls(draft) : 0;
  const turkeyUsd =
    side === "PS"
      ? psTurkeyUsd({ fromUsd: draft.fromUsd, commissionUsd }, purchasedUsd)
      : ilTurkeyUsd(draft, purchasedUsd);
  const usdIn = side === "IL" ? roundMoney(draft.transferUsd) : 0;
  const usdOut =
    turkeyUsd + (side === "PS" ? roundMoney(draft.transferUsd + draft.cashOutUsd) : 0);
  const ilsIn =
    (side === "IL" ? roundMoney(draft.transferIls) : 0) + (commissionIls < 0 ? -commissionIls : 0);
  const ilsOut =
    roundMoney(draft.fxIls) +
    (side === "PS" ? roundMoney(draft.transferIls + draft.cashOutIls) : 0) +
    (commissionIls > 0 ? commissionIls : 0);
  const usdAfter = roundMoney(available.usd + usdIn + purchasedUsd - usdOut);
  const ilsAfter = roundMoney(available.ils + ilsIn - ilsOut);
  return {
    purchasedUsd,
    commissionUsd,
    commissionIls,
    turkeyUsd,
    usdAfter,
    ilsAfter,
    usdOverdraft: usdAfter < -0.001,
    ilsOverdraft: ilsAfter < -0.001,
  };
}

export function planWorkScreen(input: {
  psAvailable: WorkSideAvailable;
  ilAvailable: WorkSideAvailable;
  ps: WorkSideDraft;
  il: WorkSideDraft;
}): WorkScreenPlan {
  const ps = planWorkSide(input.psAvailable, input.ps, "PS");
  const il = planWorkSide(
    input.ilAvailable,
    {
      ...input.il,
      transferUsd: input.ps.transferUsd,
      transferIls: input.ps.transferIls,
    },
    "IL",
  );
  return {
    ps,
    il,
    turkeyPs: ps.turkeyUsd,
    turkeyIl: il.turkeyUsd,
    turkeyTotal: roundMoney(ps.turkeyUsd + il.turkeyUsd),
  };
}

export function restoreAvailableBeforeSavedWork(
  closing: WorkSideAvailable,
  saved: WorkSideDraft & { savedTurkeyUsd?: number },
  side: "PS" | "IL",
  commissionAlreadyInTurkey: boolean,
  incoming?: { transferUsd: number; transferIls: number },
): WorkSideAvailable {
  const purchasedUsd = purchasedUsdFromDraft(saved, side);
  const turkeyOut = roundMoney(saved.savedTurkeyUsd ?? 0);
  if (side === "PS") {
    return {
      usd: roundMoney(
        closing.usd -
          purchasedUsd +
          turkeyOut +
          saved.transferUsd +
          saved.cashOutUsd +
          (commissionAlreadyInTurkey ? 0 : saved.commissionUsd),
      ),
      ils: roundMoney(closing.ils + saved.fxIls + saved.transferIls + saved.cashOutIls),
    };
  }
  const transferUsd = incoming?.transferUsd ?? saved.transferUsd;
  const transferIls = incoming?.transferIls ?? saved.transferIls;
  const commissionIls = signedCommissionIls(saved);
  return {
    usd: roundMoney(
      closing.usd -
        transferUsd -
        purchasedUsd +
        turkeyOut +
        (commissionAlreadyInTurkey ? 0 : saved.commissionUsd),
    ),
    ils: roundMoney(closing.ils - transferIls + saved.fxIls + commissionIls),
  };
}

export function reconstructFromUsd(savedTurkey: number, purchasedUsd: number, commissionUsd: number): number {
  return roundMoney(Math.max(0, savedTurkey - purchasedUsd - commissionUsd));
}

export function isWorkCommissionNote(notes: string | null | undefined): boolean {
  const value = (notes ?? "").trim();
  return value === WORK_COMMISSION_NOTE || value === WORK_COMMISSION_IN_TURKEY_NOTE;
}

export function commissionIncludedInTurkey(notes: string | null | undefined): boolean {
  return (notes ?? "").trim() === WORK_COMMISSION_IN_TURKEY_NOTE;
}

export type WeekWorkState = {
  weekRate: number;
  ps: WorkSideDraft & {
    fxId: string | null;
    commissionId: string | null;
    turkeyId: string | null;
    transferUsdId: string | null;
    transferIlsId: string | null;
    cashOutUsdId: string | null;
    cashOutIlsId: string | null;
    savedTurkeyUsd: number;
    commissionInTurkey: boolean;
  };
  il: WorkSideDraft & {
    fxId: string | null;
    commissionId: string | null;
    turkeyId: string | null;
    savedTurkeyUsd: number;
    commissionInTurkey: boolean;
  };
};

function firstId(rows: Array<{ id: string }>): string | null {
  return rows[0]?.id ?? null;
}

export function buildWeekWorkState(facts: WeekFacts, weekRate: number): WeekWorkState {
  const psFx = facts.fx.filter((row) => row.track !== "IL");
  const ilFx = facts.fx.filter((row) => row.track === "IL");
  const psFxIls = roundMoney(psFx.reduce((sum, row) => sum + row.ilsAmount, 0));
  const ilFxIls = roundMoney(ilFx.reduce((sum, row) => sum + row.ilsAmount, 0));
  const psFxUsd = roundMoney(psFx.reduce((sum, row) => sum + (row.usdReceived || purchasedUsdFromIls(row.ilsAmount, row.rate)), 0));
  const ilFxUsd = roundMoney(ilFx.reduce((sum, row) => sum + (row.usdReceived || purchasedUsdFromIls(row.ilsAmount, row.rate)), 0));
  const psRate = psFx.length === 1 ? psFx[0]!.rate : psFxIls > 0 && psFxUsd > 0 ? purchaseRateFromAmounts(psFxUsd, psFxIls) : weekRate;
  const ilRate = ilFx.length === 1 ? ilFx[0]!.rate : ilFxIls > 0 && ilFxUsd > 0 ? purchaseRateFromAmounts(ilFxUsd, ilFxIls) : weekRate;

  const psCommission = facts.expenses.filter(
    (row) => isWorkCommissionNote(row.notes) && row.paymentMethod.trim().toUpperCase() === "CASH",
  );
  const ilCommission = facts.expenses.filter(
    (row) => isWorkCommissionNote(row.notes) && row.paymentMethod.trim().toUpperCase() !== "CASH",
  );
  const psCommissionUsd = roundMoney(
    psCommission.filter((row) => row.currency === "USD").reduce((sum, row) => sum + row.amount, 0),
  );
  const ilCommissionUsd = roundMoney(
    ilCommission.filter((row) => row.currency === "USD").reduce((sum, row) => sum + row.amount, 0),
  );
  const ilCommissionIlsSigned = roundMoney(
    ilCommission.filter((row) => row.currency !== "USD").reduce((sum, row) => sum + row.amount, 0),
  );
  const cashUsd = facts.expenses.filter((row) => (row.notes ?? "").trim() === WORK_CASH_OUT_NOTE && row.currency === "USD");
  const cashIls = facts.expenses.filter((row) => (row.notes ?? "").trim() === WORK_CASH_OUT_NOTE && row.currency !== "USD");
  const transferUsd = facts.expenses.filter((row) => (row.notes ?? "").trim() === WORK_TRANSFER_USD_NOTE);
  const transferIls = facts.expenses.filter((row) => (row.notes ?? "").trim() === WORK_TRANSFER_ILS_NOTE);
  const psTurkey = facts.turkey.filter(
    (row) => row.type.trim().toUpperCase() === "TRANSFER_TO_TURKEY" && row.currency !== "ILS" && row.reference === "PS",
  );
  const ilTurkey = facts.turkey.filter(
    (row) => row.type.trim().toUpperCase() === "TRANSFER_TO_TURKEY" && row.currency !== "ILS" && row.reference === "IL",
  );
  const psTurkeyUsd = netTurkeyUsd(facts, "PS");
  const ilTurkeyUsd = netTurkeyUsd(facts, "IL");
  const psCommissionInTurkey = psCommission.some((row) => commissionIncludedInTurkey(row.notes));
  const ilCommissionInTurkey = ilCommission.some((row) => commissionIncludedInTurkey(row.notes));
  const ilCommissionForTurkey = ilCommissionInTurkey && ilCommissionUsd > 0 ? ilCommissionUsd : 0;

  return {
    weekRate,
    ps: {
      ...emptyWorkSideDraft(),
      fromUsd: reconstructFromUsd(psTurkeyUsd, psFxUsd, psCommissionUsd),
      fxUsd: psFxUsd,
      fxIls: psFxIls,
      fxRate: psFxIls > 0 ? psRate : 0,
      commissionUsd: Math.abs(psCommissionUsd),
      turkeyUsd: psTurkeyUsd,
      transferUsd: roundMoney(transferUsd.reduce((sum, row) => sum + row.amount, 0)),
      transferIls: roundMoney(transferIls.reduce((sum, row) => sum + row.amount, 0)),
      cashOutUsd: roundMoney(cashUsd.reduce((sum, row) => sum + row.amount, 0)),
      cashOutIls: roundMoney(cashIls.reduce((sum, row) => sum + row.amount, 0)),
      fxId: firstId(psFx),
      commissionId: firstId(psCommission),
      turkeyId: firstId(psTurkey),
      transferUsdId: firstId(transferUsd),
      transferIlsId: firstId(transferIls),
      cashOutUsdId: firstId(cashUsd),
      cashOutIlsId: firstId(cashIls),
      savedTurkeyUsd: psTurkeyUsd,
      commissionInTurkey: psCommissionInTurkey,
    },
    il: {
      ...emptyWorkSideDraft(),
      fromUsd: reconstructFromUsd(ilTurkeyUsd, ilFxUsd, ilCommissionInTurkey ? ilCommissionForTurkey : 0),
      fxUsd: ilFxUsd,
      fxIls: ilFxIls,
      fxRate: ilFxIls > 0 ? ilRate : 0,
      commissionUsd: ilCommissionUsd,
      commissionIls: Math.abs(ilCommissionIlsSigned),
      commissionDirection: ilCommissionIlsSigned < 0 ? "IN" : "OUT",
      turkeyUsd: ilTurkeyUsd,
      commissionInTurkey: ilCommissionInTurkey,
      fxId: firstId(ilFx),
      commissionId: firstId(ilCommission),
      turkeyId: firstId(ilTurkey),
      savedTurkeyUsd: ilTurkeyUsd,
    },
  };
}

export function workTransferNote(notes: string | null | undefined): boolean {
  return TRANSFER_NOTE.test((notes ?? "").trim());
}

function netTurkeyUsd(facts: WeekFacts, source: "PS" | "IL"): number {
  let total = 0;
  for (const row of facts.turkey) {
    if (row.currency === "ILS" || row.reference !== source) continue;
    const type = row.type.trim().toUpperCase();
    if (type === "TRANSFER_TO_TURKEY") total += row.amount;
    if (type === "TRANSFER_REVERSAL") total -= row.amount;
  }
  return roundMoney(total);
}

export function hasSavedWork(work: WeekWorkState): boolean {
  const ps = work.ps;
  const il = work.il;
  return (
    ps.fxIls > 0 ||
    ps.commissionUsd > 0 ||
    ps.savedTurkeyUsd > 0 ||
    ps.transferUsd > 0 ||
    ps.transferIls > 0 ||
    ps.cashOutUsd > 0 ||
    ps.cashOutIls > 0 ||
    il.fxIls > 0 ||
    il.commissionUsd > 0 ||
    il.commissionIls > 0 ||
    il.savedTurkeyUsd > 0
  );
}

export function availableBeforeWork(
  books: { PS_USD: { closing: number }; PS_ILS: { closing: number }; IL_USD: { closing: number }; IL_ILS: { closing: number } },
  work: WeekWorkState,
): { ps: WorkSideAvailable; il: WorkSideAvailable } {
  return {
    ps: restoreAvailableBeforeSavedWork(
      { usd: books.PS_USD.closing, ils: books.PS_ILS.closing },
      work.ps,
      "PS",
      work.ps.commissionInTurkey,
    ),
    il: restoreAvailableBeforeSavedWork(
      { usd: books.IL_USD.closing, ils: books.IL_ILS.closing },
      work.il,
      "IL",
      work.il.commissionInTurkey,
      { transferUsd: work.ps.transferUsd, transferIls: work.ps.transferIls },
    ),
  };
}

export function emptyWeekWorkState(weekRate = 0): WeekWorkState {
  return buildWeekWorkState({ week: "", intake: {}, expenses: [], fx: [], turkey: [] }, weekRate);
}

export function amountText(value: number): string {
  return value > 0 ? String(value) : "";
}
