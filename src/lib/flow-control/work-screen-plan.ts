/**
 * תוכנית מסך העבודה השבועי.
 * דולר שנרכש ב-PS = שקלים / שער. ב-IL נשאר סכום הדולר שהוזן, או שקלים / שער.
 * שער רכישה ב-PS הוא השער שהוזן. ב-IL שער רכישה = שקלים / דולרים.
 * רכישת מט״ח נשמרת כיתרה זמינה. המשתמש בוחר כמה ממנה להעביר.
 * העברה לטורקיה = דולר מהקופה + דולר שנבחר מרכישות מט״ח − עמלה.
 * עמלה היסטורית שנשמרה כ-SCF|COMMISSION|TURKEY נשארת בחישוב הישן ולא משתנה רטרואקטיבית.
 * הסכום המחושב הוא ברירת המחדל. סכום ידני חייב להתאים למקורות: קופה + מט״ח שנבחר − עמלה.
 * יתרה שלילית בקופה מותרת ואינה חוסמת שמירה.
 * עמלת IL בשקלים נשארת בשקלים ואינה נכנסת לנוסחת הדולר.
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
  turkeyUsdManual: boolean;
  fxTransferUsd: number;
  fxTransferUsdManual: boolean;
  fxToCashUsd: number;
  fxTrackedUsd?: number;
  assignedTrackedFxUsd?: number;
  fxSavedToCashUsd?: number;
  transferUsd: number;
  transferIls: number;
  cashOutUsd: number;
  cashOutIls: number;
  commissionInTurkey: boolean;
  assignedFxUsd: number;
  assignedCommissionUsd: number;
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
    turkeyUsdManual: false,
    fxTransferUsd: 0,
    fxTransferUsdManual: false,
    fxToCashUsd: 0,
    transferUsd: 0,
    transferIls: 0,
    cashOutUsd: 0,
    cashOutIls: 0,
    commissionInTurkey: false,
    assignedFxUsd: 0,
    assignedCommissionUsd: 0,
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

export function pendingFxUsd(
  draft: Pick<WorkSideDraft, "fxUsd" | "fxIls" | "fxRate" | "assignedFxUsd" | "fxTrackedUsd" | "assignedTrackedFxUsd" | "fxSavedToCashUsd">,
  side: "PS" | "IL",
): number {
  if (side === "IL" && draft.fxTrackedUsd != null) {
    return roundMoney(
      Math.max(
        0,
        roundMoney(draft.fxTrackedUsd) - roundMoney(draft.assignedTrackedFxUsd ?? 0) - roundMoney(draft.fxSavedToCashUsd ?? 0),
      ),
    );
  }
  return roundMoney(Math.max(0, purchasedUsdFromDraft(draft, side) - roundMoney(draft.assignedFxUsd ?? 0)));
}

export function selectedFxToCashUsd(
  draft: Pick<WorkSideDraft, "fxUsd" | "fxIls" | "fxRate" | "assignedFxUsd" | "fxTransferUsd" | "fxTransferUsdManual" | "fxToCashUsd" | "fxTrackedUsd" | "assignedTrackedFxUsd">,
  side: "PS" | "IL",
): number {
  if (side !== "IL" || draft.fxTrackedUsd == null) return 0;
  const selected = selectedFxUsd(draft, side);
  const pool = pendingFxUsd(draft, side);
  return roundMoney(Math.min(Math.max(0, pool - selected), Math.max(0, draft.fxToCashUsd ?? 0)));
}

export function pendingCommissionUsd(
  draft: Pick<WorkSideDraft, "commissionUsd" | "assignedCommissionUsd">,
  _side: "PS" | "IL" = "PS",
): number {
  return roundMoney(Math.max(0, roundMoney(draft.commissionUsd) - roundMoney(draft.assignedCommissionUsd ?? 0)));
}

export function selectedFxUsd(
  draft: Pick<WorkSideDraft, "fxUsd" | "fxIls" | "fxRate" | "assignedFxUsd" | "fxTransferUsd" | "fxTransferUsdManual">,
  side: "PS" | "IL",
): number {
  const pending = pendingFxUsd(draft, side);
  if (!draft.fxTransferUsdManual) return pending;
  return roundMoney(Math.min(pending, Math.max(0, draft.fxTransferUsd)));
}

export function deductedCommissionUsd(
  draft: Pick<WorkSideDraft, "fromUsd" | "commissionUsd" | "assignedCommissionUsd" | "commissionInTurkey">,
  selectedFx: number,
  side: "PS" | "IL",
): number {
  const pending = pendingCommissionUsd(draft, side);
  if (draft.commissionInTurkey) return pending;
  return roundMoney(Math.min(pending, roundMoney(Math.max(0, draft.fromUsd) + Math.max(0, selectedFx))));
}

export function turkeyTransferUsd(fromUsd: number, selectedFx: number, commissionUsd: number, commissionInTurkey: boolean): number {
  const sources = roundMoney(Math.max(0, fromUsd) + Math.max(0, selectedFx));
  if (commissionInTurkey) return roundMoney(sources + Math.max(0, commissionUsd));
  return roundMoney(Math.max(0, sources - Math.max(0, commissionUsd)));
}

export function psTurkeyUsd(
  draft: Pick<
    WorkSideDraft,
    "fromUsd" | "commissionUsd" | "assignedCommissionUsd" | "commissionInTurkey" | "fxUsd" | "fxIls" | "fxRate" | "assignedFxUsd" | "fxTransferUsd" | "fxTransferUsdManual"
  >,
  purchasedUsd?: number,
): number {
  const selected = purchasedUsd == null ? selectedFxUsd(draft, "PS") : roundMoney(Math.max(0, purchasedUsd));
  const fee = deductedCommissionUsd(draft, selected, "PS");
  return turkeyTransferUsd(draft.fromUsd, selected, fee, draft.commissionInTurkey);
}

export function ilTurkeyUsd(
  draft: Pick<
    WorkSideDraft,
    "fromUsd" | "commissionUsd" | "commissionInTurkey" | "assignedCommissionUsd" | "fxUsd" | "fxIls" | "fxRate" | "assignedFxUsd" | "fxTransferUsd" | "fxTransferUsdManual"
  >,
  purchasedUsd?: number,
): number {
  const selected = purchasedUsd == null ? selectedFxUsd(draft, "IL") : roundMoney(Math.max(0, purchasedUsd));
  const fee = deductedCommissionUsd(draft, selected, "IL");
  return turkeyTransferUsd(draft.fromUsd, selected, fee, draft.commissionInTurkey);
}

export function suggestedTurkeyUsd(draft: WorkSideDraft, side: "PS" | "IL"): number {
  return side === "PS" ? psTurkeyUsd(draft) : ilTurkeyUsd(draft);
}

export function turkeyAssignmentParts(
  draft: WorkSideDraft,
  side: "PS" | "IL",
): { assignedFxUsd: number; assignedCommissionUsd: number; fromUsd: number; turkeyUsd: number } {
  const assignedFxUsd = selectedFxUsd(draft, side);
  const assignedCommissionUsd = deductedCommissionUsd(draft, assignedFxUsd, side);
  const fromUsd = roundMoney(Math.max(0, draft.fromUsd));
  return {
    assignedFxUsd,
    assignedCommissionUsd,
    fromUsd,
    turkeyUsd: turkeyTransferUsd(fromUsd, assignedFxUsd, assignedCommissionUsd, draft.commissionInTurkey),
  };
}

export function turkeyAmountMatchesSources(draft: WorkSideDraft, side: "PS" | "IL"): boolean {
  const parts = turkeyAssignmentParts(draft, side);
  const entered = draft.turkeyUsdManual ? roundMoney(Math.max(0, draft.turkeyUsd)) : parts.turkeyUsd;
  return Math.abs(entered - parts.turkeyUsd) <= 0.01;
}

export function alignTurkeySources(
  turkeyUsd: number,
  selectedFxUsdAmount: number,
  pendingFxUsdAmount: number,
  pendingCommissionUsdAmount: number,
  commissionInTurkey: boolean,
): { fromUsd: number; fxTransferUsd: number; turkeyUsd: number } {
  const turkey = roundMoney(Math.max(0, turkeyUsd));
  const pendingFx = roundMoney(Math.max(0, pendingFxUsdAmount));
  let fx = roundMoney(Math.min(pendingFx, Math.max(0, selectedFxUsdAmount)));
  const pendingFee = roundMoney(Math.max(0, pendingCommissionUsdAmount));
  if (commissionInTurkey) {
    let fromUsd = roundMoney(turkey - fx - pendingFee);
    if (fromUsd < 0) {
      fx = roundMoney(Math.min(pendingFx, Math.max(0, turkey - pendingFee)));
      fromUsd = roundMoney(Math.max(0, turkey - fx - pendingFee));
    }
    return { fromUsd, fxTransferUsd: fx, turkeyUsd: roundMoney(fromUsd + fx + pendingFee) };
  }
  const feeFor = (fromUsd: number, selected: number) =>
    roundMoney(Math.min(pendingFee, roundMoney(Math.max(0, fromUsd) + Math.max(0, selected))));
  let fromUsd = roundMoney(turkey - fx + feeFor(Math.max(0, turkey - fx), fx));
  if (fromUsd < 0) {
    fx = roundMoney(Math.min(pendingFx, Math.max(0, turkey + feeFor(0, turkey))));
    fromUsd = 0;
  }
  const fee = feeFor(fromUsd, fx);
  return {
    fromUsd: roundMoney(Math.max(0, fromUsd)),
    fxTransferUsd: fx,
    turkeyUsd: turkeyTransferUsd(Math.max(0, fromUsd), fx, fee, false),
  };
}

export function splitTurkeyAssignment(
  transferUsd: number,
  pendingFxUsdAmount: number,
  pendingCommissionUsdAmount: number,
): { assignedFxUsd: number; assignedCommissionUsd: number; fromUsd: number } {
  const transfer = roundMoney(Math.max(0, transferUsd));
  const assignedCommissionUsd = roundMoney(Math.min(Math.max(0, pendingCommissionUsdAmount), transfer));
  const assignedFxUsd = roundMoney(Math.min(Math.max(0, pendingFxUsdAmount), Math.max(0, transfer - assignedCommissionUsd)));
  return {
    assignedFxUsd,
    assignedCommissionUsd,
    fromUsd: roundMoney(Math.max(0, transfer - assignedCommissionUsd - assignedFxUsd)),
  };
}

export function fxPurchaseIdsForAssignedUsd(
  purchases: WeekFacts["fx"],
  assignedFxUsd: number,
): string[] {
  let remaining = roundMoney(Math.max(0, assignedFxUsd));
  const ids: string[] = [];
  for (const row of purchases) {
    const usd = fxPurchaseUsd(row);
    if (!(usd > 0) || remaining <= 0.001) continue;
    ids.push(row.id);
    remaining = roundMoney(Math.max(0, remaining - usd));
  }
  return ids;
}

export function fxPurchaseIdsFullyConsumed(
  purchases: WeekFacts["fx"],
  assignedFxUsd: number,
): string[] {
  let remaining = roundMoney(Math.max(0, assignedFxUsd));
  const ids: string[] = [];
  for (const row of purchases) {
    const usd = fxPurchaseUsd(row);
    if (!(usd > 0)) continue;
    if (remaining + 0.001 < usd) break;
    ids.push(row.id);
    remaining = roundMoney(Math.max(0, remaining - usd));
  }
  return ids;
}

function reversedTurkeyIds(turkey: WeekFacts["turkey"]): Set<string> {
  const reversed = new Set<string>();
  for (const row of turkey) {
    if (row.type.trim().toUpperCase() !== "TRANSFER_REVERSAL") continue;
    const reversedId = (row.metadata?.reversedMovementId ?? "").trim();
    if (reversedId) reversed.add(reversedId);
  }
  return reversed;
}

function openTurkeyUsdTransfers(turkey: WeekFacts["turkey"], source: "PS" | "IL"): WeekFacts["turkey"] {
  const reversed = reversedTurkeyIds(turkey);
  return turkey.filter(
    (row) =>
      row.type.trim().toUpperCase() === "TRANSFER_TO_TURKEY" &&
      row.currency !== "ILS" &&
      row.reference === source &&
      !reversed.has(row.id),
  );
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
  const pendingPurchasedUsd = pendingFxUsd(draft, side);
  const selectedPurchasedUsd = selectedFxUsd(draft, side);
  const commissionUsd = roundMoney(draft.commissionUsd);
  const commissionIls = side === "IL" ? signedCommissionIls(draft) : 0;
  const deductedFee = deductedCommissionUsd(draft, selectedPurchasedUsd, side);
  const autoTurkeyUsd = turkeyTransferUsd(draft.fromUsd, selectedPurchasedUsd, deductedFee, draft.commissionInTurkey);
  const turkeyUsd = draft.turkeyUsdManual ? roundMoney(Math.max(0, draft.turkeyUsd)) : autoTurkeyUsd;
  const feeLeavesCash = draft.commissionInTurkey ? 0 : deductedFee;
  const fxToCash = selectedFxToCashUsd(draft, side);
  const trackedIl = side === "IL" && draft.fxTrackedUsd != null;
  const usdIn = side === "IL" ? roundMoney(draft.transferUsd + fxToCash) : 0;
  const usdOut = trackedIl
    ? roundMoney(draft.fromUsd + feeLeavesCash)
    : turkeyUsd + feeLeavesCash + (side === "PS" ? roundMoney(draft.transferUsd + draft.cashOutUsd) : 0);
  const ilsIn =
    (side === "IL" ? roundMoney(draft.transferIls) : 0) + (commissionIls < 0 ? -commissionIls : 0);
  const ilsOut =
    roundMoney(draft.fxIls) +
    (side === "PS" ? roundMoney(draft.transferIls + draft.cashOutIls) : 0) +
    (commissionIls > 0 ? commissionIls : 0);
  const usdAfter = roundMoney(available.usd + usdIn + (trackedIl ? 0 : pendingPurchasedUsd) - usdOut);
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
  const pendingPurchasedUsd = pendingFxUsd(saved, side);
  const pendingFee = pendingCommissionUsd(saved, side);
  const feeRestore = commissionAlreadyInTurkey ? 0 : pendingFee;
  if (side === "PS") {
    return {
      usd: roundMoney(
        closing.usd -
          pendingPurchasedUsd +
          saved.transferUsd +
          saved.cashOutUsd +
          feeRestore,
      ),
      ils: roundMoney(closing.ils + saved.fxIls + saved.transferIls + saved.cashOutIls),
    };
  }
  const transferUsd = incoming?.transferUsd ?? saved.transferUsd;
  const transferIls = incoming?.transferIls ?? saved.transferIls;
  const commissionIls = signedCommissionIls(saved);
  const trackedIl = saved.fxTrackedUsd != null;
  return {
    usd: roundMoney(closing.usd - transferUsd - (trackedIl ? 0 : pendingPurchasedUsd) + feeRestore),
    ils: roundMoney(closing.ils - transferIls + saved.fxIls + commissionIls),
  };
}

export function reconstructFromUsd(savedTurkey: number, purchasedUsd: number, commissionUsd: number): number {
  return roundMoney(Math.max(0, savedTurkey - purchasedUsd - commissionUsd));
}

export function reconstructFromUsdDeducted(savedTurkey: number, purchasedUsd: number, commissionUsd: number): number {
  return roundMoney(Math.max(0, savedTurkey - purchasedUsd + commissionUsd));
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
    pendingTurkeyUsd: number;
  };
  il: WorkSideDraft & {
    fxId: string | null;
    commissionId: string | null;
    turkeyId: string | null;
    savedTurkeyUsd: number;
    commissionInTurkey: boolean;
    pendingTurkeyUsd: number;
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
  const psAssignedCommissionUsd = assignedCommissionUsd(facts.turkey, "PS", psTurkeyUsd, Math.abs(psCommissionUsd));
  const ilAssignedCommissionUsd = assignedCommissionUsd(facts.turkey, "IL", ilTurkeyUsd, ilCommissionUsd);
  const psAssignedFxUsd = assignedPurchasedUsd(psFx, facts.turkey, "PS", psTurkeyUsd, psAssignedCommissionUsd);
  const ilAssignedFxUsd = assignedPurchasedUsd(ilFx, facts.turkey, "IL", ilTurkeyUsd, ilAssignedCommissionUsd);
  const ilTracked = ilFxUsage(ilFx, ilAssignedFxUsd);
  const psPendingTurkeyUsd = roundMoney(Math.max(0, psFxUsd - psAssignedFxUsd));
  const ilPendingTurkeyUsd = ilTracked.trackedPurchased > 0 ? ilTracked.pending : roundMoney(Math.max(0, ilFxUsd - ilAssignedFxUsd));

  return {
    weekRate,
    ps: {
      ...emptyWorkSideDraft(),
      fromUsd: 0,
      fxUsd: psFxUsd,
      fxIls: psFxIls,
      fxRate: psFxIls > 0 ? psRate : 0,
      commissionUsd: Math.abs(psCommissionUsd),
      assignedFxUsd: psAssignedFxUsd,
      assignedCommissionUsd: psAssignedCommissionUsd,
      pendingTurkeyUsd: psPendingTurkeyUsd,
      turkeyUsd: psTurkeyUsd,
      turkeyUsdManual: false,
      fxTransferUsd: psPendingTurkeyUsd,
      fxTransferUsdManual: false,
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
      fromUsd: 0,
      fxUsd: ilFxUsd,
      fxIls: ilFxIls,
      fxRate: ilFxIls > 0 ? ilRate : 0,
      commissionUsd: ilCommissionUsd,
      commissionIls: Math.abs(ilCommissionIlsSigned),
      commissionDirection: ilCommissionIlsSigned < 0 ? "IN" : "OUT",
      assignedFxUsd: ilAssignedFxUsd,
      assignedCommissionUsd: ilAssignedCommissionUsd,
      pendingTurkeyUsd: ilPendingTurkeyUsd,
      turkeyUsd: ilTurkeyUsd,
      turkeyUsdManual: false,
      fxTransferUsd: ilPendingTurkeyUsd,
      fxToCashUsd: 0,
      fxTrackedUsd: ilTracked.trackedPurchased > 0 ? ilTracked.trackedPurchased : undefined,
      assignedTrackedFxUsd: ilTracked.trackedAssigned,
      fxSavedToCashUsd: ilTracked.savedToCash,
      fxTransferUsdManual: false,
      commissionInTurkey: ilCommissionInTurkey,
      fxId: firstId(ilFx),
      commissionId: firstId(ilCommission),
      turkeyId: firstId(ilTurkey),
      savedTurkeyUsd: ilTurkeyUsd,
    },
  };
}

export function ilFxUsage(
  purchases: WeekFacts["fx"],
  assignedFxUsd: number,
): { trackedPurchased: number; trackedAssigned: number; savedToCash: number; pending: number } {
  let remainingAssigned = roundMoney(Math.max(0, assignedFxUsd));
  let trackedPurchased = 0;
  let trackedAssigned = 0;
  let trackedToCash = 0;
  for (const row of purchases) {
    if (row.track !== "IL") continue;
    const usd = fxPurchaseUsd(row);
    const take = roundMoney(Math.min(usd, remainingAssigned));
    remainingAssigned = roundMoney(Math.max(0, remainingAssigned - take));
    if (!row.allocationTracked) continue;
    trackedPurchased = roundMoney(trackedPurchased + usd);
    trackedAssigned = roundMoney(trackedAssigned + take);
    trackedToCash = roundMoney(trackedToCash + Math.min(Math.max(0, row.usdToCash ?? 0), Math.max(0, usd - take)));
  }
  return {
    trackedPurchased,
    trackedAssigned,
    savedToCash: trackedToCash,
    pending: roundMoney(Math.max(0, trackedPurchased - trackedAssigned - trackedToCash)),
  };
}

export function fxPurchaseUsd(row: WeekFacts["fx"][number]): number {
  return roundMoney(row.usdReceived || purchasedUsdFromIls(row.ilsAmount, row.rate));
}

export function assignedPurchasedUsd(
  purchases: WeekFacts["fx"],
  turkey: WeekFacts["turkey"],
  source: "PS" | "IL",
  savedTurkeyUsd: number,
  assignedCommissionUsd: number,
): number {
  const purchasedUsd = roundMoney(purchases.reduce((sum, row) => sum + fxPurchaseUsd(row), 0));
  const openTransfers = openTurkeyUsdTransfers(turkey, source);
  const metaComplete =
    openTransfers.length > 0 && openTransfers.every((row) => row.metadata?.assignedFxUsd != null);
  if (metaComplete) {
    return roundMoney(
      Math.min(
        purchasedUsd,
        openTransfers.reduce((sum, row) => sum + (row.metadata?.assignedFxUsd ?? 0), 0),
      ),
    );
  }
  const explicit = roundMoney(
    purchases.filter((row) => Boolean(row.turkeyTransferId)).reduce((sum, row) => sum + fxPurchaseUsd(row), 0),
  );
  if (purchases.some((row) => Boolean(row.turkeyTransferId))) return explicit;
  const savedAssignedFx = openTransfers
    .filter((row) => row.metadata?.assignedFxUsd != null)
    .reduce((sum, row) => sum + (row.metadata?.assignedFxUsd ?? 0), 0);
  if (savedAssignedFx > 0) return roundMoney(savedAssignedFx);
  return roundMoney(Math.min(purchasedUsd, Math.max(0, savedTurkeyUsd - assignedCommissionUsd)));
}

export function unassignedFxPurchases(
  purchases: WeekFacts["fx"],
  turkey: WeekFacts["turkey"],
  source: "PS" | "IL",
  savedTurkeyUsd: number,
  assignedCommissionUsd: number,
): WeekFacts["fx"] {
  if (purchases.some((row) => Boolean(row.turkeyTransferId))) {
    return purchases.filter((row) => !row.turkeyTransferId);
  }
  let remainingAssigned = assignedPurchasedUsd(purchases, turkey, source, savedTurkeyUsd, assignedCommissionUsd);
  const unassigned: WeekFacts["fx"] = [];
  for (const row of purchases) {
    const usd = fxPurchaseUsd(row);
    if (remainingAssigned >= usd - 0.001) {
      remainingAssigned = roundMoney(Math.max(0, remainingAssigned - usd));
      continue;
    }
    if (remainingAssigned > 0.001) {
      unassigned.push({ ...row, usdReceived: roundMoney(usd - remainingAssigned) });
      remainingAssigned = 0;
      continue;
    }
    unassigned.push(row);
  }
  return unassigned;
}

function assignedCommissionUsd(
  turkey: WeekFacts["turkey"],
  source: "PS" | "IL",
  savedTurkeyUsd: number,
  commissionUsd: number,
): number {
  const openTransfers = openTurkeyUsdTransfers(turkey, source);
  const explicit = openTransfers
    .filter((row) => row.metadata?.assignedCommissionUsd != null)
    .reduce((sum, row) => sum + (row.metadata?.assignedCommissionUsd ?? 0), 0);
  if (openTransfers.some((row) => row.metadata?.assignedCommissionUsd != null)) {
    return roundMoney(explicit);
  }
  if (!(commissionUsd > 0) || !(savedTurkeyUsd > 0)) return 0;
  return roundMoney(Math.min(commissionUsd, savedTurkeyUsd));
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
