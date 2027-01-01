/**
 * Matching Engine — owned entirely by Finance Data Layer.
 *
 * Order debt (breakdown planned/remaining/paid) is USD.
 * USD payments close USD rows; ILS payments close USD debt (same bucket) via rate,
 * with appliedLines in ILS for physical cash control.
 */

import {
  PAYMENT_BUCKET_LABELS,
  normalizeMatchingCurrency,
  paymentMethodBucketKey,
  type MatchingCurrency,
  type PaymentBucketKey,
} from "./payment-buckets";
import { FINANCE_EPS, roundMoney2 } from "@/lib/finance-data/types/money";
import {
  convertIlsBreakdownNativeToUsd,
  ilsBreakdownNativeIncludesVat,
} from "@/lib/payment-intent-vat";
import type { PaymentLineVatMode } from "@/lib/payment-updated";

export const MATCHING_EPS = FINANCE_EPS;

export type MethodBalanceStatus = "paid" | "partial" | "open";

export type MethodBalanceRow = {
  breakdownId?: string;
  orderId: string;
  method: string;
  bucket: PaymentBucketKey;
  label: string;
  currency: MatchingCurrency;
  planned: number;
  paid: number;
  remaining: number;
  status: MethodBalanceStatus;
};

export type EnteredBucketAmount = {
  bucket: PaymentBucketKey;
  label: string;
  currency: MatchingCurrency;
  entered: number;
};

export type DebtTransferInput = {
  fromBucket: PaymentBucketKey;
  toBucket: PaymentBucketKey;
  amount: number;
  currency: MatchingCurrency;
  orderId?: string;
};

export type MatchingEngineInput = {
  balances: MethodBalanceRow[];
  enteredByBucket: EnteredBucketAmount[];
  orderIdsOldestFirst: string[];
  debtTransfers?: DebtTransferInput[] | null;
  currency?: MatchingCurrency;
  rateByOrderId?: Map<string, number>;
  vatModeByBucket?: VatModeByBucket;
  orderUsdByOrderId?: Map<string, number>;
  eps?: number;
};

export type MethodApplyLine = {
  orderId: string;
  bucket: PaymentBucketKey;
  method: string;
  currency: MatchingCurrency;
  amount: number;
  debtCurrency?: MatchingCurrency;
};

export type VatModeByBucket = Partial<Record<PaymentBucketKey, PaymentLineVatMode>>;

export type MatchingEngineResult = {
  balances: MethodBalanceRow[];
  appliedLines: MethodApplyLine[];
  amountByOrderId: Map<string, number>;
  surplus: number;
  surplusCurrency: MatchingCurrency;
  transfersApplied: DebtTransferInput[];
};

export type DualCurrencyMatchingResult = {
  usd: MatchingEngineResult;
  ils: MatchingEngineResult;
  balances: MethodBalanceRow[];
  appliedLines: MethodApplyLine[];
  transfersApplied: DebtTransferInput[];
  surplusUsd: number;
  surplusIls: number;
  /** Ledger USD allocation: USD applied + ILS applied converted by order rate */
  amountUsdByOrderId: Map<string, number>;
};

export function deriveMethodStatus(paid: number, remaining: number): MethodBalanceStatus {
  if (remaining <= MATCHING_EPS) return "paid";
  if (paid > MATCHING_EPS) return "partial";
  return "open";
}

export function withMethodStatus(row: MethodBalanceRow): MethodBalanceRow {
  return {
    ...row,
    paid: roundMoney2(row.paid),
    remaining: roundMoney2(Math.max(0, row.remaining)),
    planned: roundMoney2(row.planned),
    status: deriveMethodStatus(row.paid, row.remaining),
  };
}

/** @deprecated use normalizeMatchingCurrency — kept for call-site clarity */
export function normalizeBreakdownCurrency(raw: string | null | undefined): MatchingCurrency {
  return normalizeMatchingCurrency(raw);
}

/**
 * Debt transfer — same currency only.
 * Cross-currency transfers are ignored (not applied).
 */
export function applyDebtTransfersToBalances(
  balances: MethodBalanceRow[],
  transfers: DebtTransferInput[],
  orderIdsOldestFirst: string[],
  eps = MATCHING_EPS,
): { balances: MethodBalanceRow[]; transfersApplied: DebtTransferInput[] } {
  const rows = balances.map((b) => ({ ...b }));
  const applied: DebtTransferInput[] = [];

  for (const t of transfers) {
    if (t.amount <= eps) continue;
    let left = roundMoney2(t.amount);
    const orderQueue = t.orderId ? [t.orderId] : orderIdsOldestFirst;

    for (const orderId of orderQueue) {
      if (left <= eps) break;
      const fromIdx = rows.findIndex(
        (r) =>
          r.orderId === orderId &&
          r.currency === t.currency &&
          r.bucket === t.fromBucket &&
          r.remaining > eps,
      );
      if (fromIdx < 0) continue;
      const from = rows[fromIdx]!;
      const take = roundMoney2(Math.min(left, from.remaining));
      if (take <= eps) continue;

      from.remaining = roundMoney2(from.remaining - take);
      rows[fromIdx] = withMethodStatus(from);

      let toIdx = rows.findIndex(
        (r) => r.orderId === orderId && r.currency === t.currency && r.bucket === t.toBucket,
      );
      if (toIdx < 0) {
        rows.push(
          withMethodStatus({
            orderId,
            method: t.toBucket,
            bucket: t.toBucket,
            label: PAYMENT_BUCKET_LABELS[t.toBucket],
            currency: t.currency,
            planned: 0,
            paid: 0,
            remaining: take,
            status: "open",
          }),
        );
        toIdx = rows.length - 1;
      } else {
        const to = rows[toIdx]!;
        to.remaining = roundMoney2(to.remaining + take);
        rows[toIdx] = withMethodStatus(to);
      }

      applied.push({
        fromBucket: t.fromBucket,
        toBucket: t.toBucket,
        amount: take,
        currency: t.currency,
        orderId,
      });
      left = roundMoney2(left - take);
    }
  }

  return { balances: rows.map(withMethodStatus), transfersApplied: applied };
}

function applyIlsPaymentMatching(input: MatchingEngineInput): MatchingEngineResult {
  const eps = input.eps ?? MATCHING_EPS;
  const rateByOrderId = input.rateByOrderId ?? new Map<string, number>();

  let usdWorking = input.balances
    .filter((b) => b.currency === "USD")
    .map((b) => withMethodStatus({ ...b }));
  let ilsWorking = input.balances
    .filter((b) => b.currency === "ILS")
    .map((b) => withMethodStatus({ ...b }));

  let transfersApplied: DebtTransferInput[] = [];
  const scopedTransfers = (input.debtTransfers ?? []).filter((t) => t.currency === "ILS");
  if (scopedTransfers.length > 0) {
    const tr = applyDebtTransfersToBalances(
      ilsWorking,
      scopedTransfers,
      input.orderIdsOldestFirst,
      eps,
    );
    ilsWorking = tr.balances;
    transfersApplied = tr.transfersApplied;
  }

  const appliedLines: MethodApplyLine[] = [];
  const amountByOrderId = new Map<string, number>();
  let surplus = 0;

  const enteredScoped = input.enteredByBucket.filter(
    (e) => e.currency === "ILS" && e.entered > eps,
  );

  for (const entered of enteredScoped) {
    let leftIls = roundMoney2(entered.entered);

    for (const orderId of input.orderIdsOldestFirst) {
      if (leftIls <= eps) break;
      const rate = rateByOrderId.get(orderId) ?? 0;

      if (rate > eps) {
        const usdIdx = usdWorking.findIndex(
          (r) => r.orderId === orderId && r.bucket === entered.bucket && r.remaining > eps,
        );
        if (usdIdx >= 0) {
          const row = usdWorking[usdIdx]!;
          const maxIls = roundMoney2(row.remaining * rate);
          const takeIls = roundMoney2(Math.min(leftIls, maxIls));
          if (takeIls > eps) {
            const takeUsd = roundMoney2(takeIls / rate);
            row.paid = roundMoney2(row.paid + takeUsd);
            row.remaining = roundMoney2(Math.max(0, row.remaining - takeUsd));
            usdWorking[usdIdx] = withMethodStatus(row);
            appliedLines.push({
              orderId,
              bucket: entered.bucket,
              method: row.method,
              currency: "ILS",
              amount: takeIls,
              debtCurrency: "USD",
            });
            amountByOrderId.set(orderId, roundMoney2((amountByOrderId.get(orderId) ?? 0) + takeIls));
            leftIls = roundMoney2(leftIls - takeIls);
          }
        }
      }

      if (leftIls <= eps) break;

      const ilsIdx = ilsWorking.findIndex(
        (r) => r.orderId === orderId && r.bucket === entered.bucket && r.remaining > eps,
      );
      if (ilsIdx < 0) continue;
      const row = ilsWorking[ilsIdx]!;
      const takeIls = roundMoney2(Math.min(leftIls, row.remaining));
      if (takeIls <= eps) continue;

      row.paid = roundMoney2(row.paid + takeIls);
      row.remaining = roundMoney2(Math.max(0, row.remaining - takeIls));
      ilsWorking[ilsIdx] = withMethodStatus(row);
      appliedLines.push({
        orderId,
        bucket: entered.bucket,
        method: row.method,
        currency: "ILS",
        amount: takeIls,
        debtCurrency: "ILS",
      });
      amountByOrderId.set(orderId, roundMoney2((amountByOrderId.get(orderId) ?? 0) + takeIls));
      leftIls = roundMoney2(leftIls - takeIls);
    }

    if (leftIls > eps) {
      surplus = roundMoney2(surplus + leftIls);
    }
  }

  return {
    balances: [...usdWorking, ...ilsWorking].map(withMethodStatus),
    appliedLines,
    amountByOrderId,
    surplus,
    surplusCurrency: "ILS",
    transfersApplied,
  };
}

/** USD rows only; ILS intake uses applyIlsPaymentMatching. */
export function applyPaymentMethodMatching(input: MatchingEngineInput): MatchingEngineResult {
  const eps = input.eps ?? MATCHING_EPS;
  const currency = input.currency ?? "USD";

  if (currency === "ILS") {
    return applyIlsPaymentMatching(input);
  }

  let working = input.balances
    .filter((b) => b.currency === currency)
    .map((b) => withMethodStatus({ ...b }));

  const otherBalances = input.balances
    .filter((b) => b.currency !== currency)
    .map((b) => withMethodStatus({ ...b }));

  let transfersApplied: DebtTransferInput[] = [];
  const scopedTransfers = (input.debtTransfers ?? []).filter((t) => t.currency === currency);

  if (scopedTransfers.length > 0) {
    const tr = applyDebtTransfersToBalances(
      working,
      scopedTransfers,
      input.orderIdsOldestFirst,
      eps,
    );
    working = tr.balances;
    transfersApplied = tr.transfersApplied;
  }

  const appliedLines: MethodApplyLine[] = [];
  const amountByOrderId = new Map<string, number>();
  let surplus = 0;

  const enteredScoped = input.enteredByBucket.filter(
    (e) => e.currency === currency && e.entered > eps,
  );

  for (const entered of enteredScoped) {
    let left = roundMoney2(entered.entered);

    for (const orderId of input.orderIdsOldestFirst) {
      if (left <= eps) break;
      const idx = working.findIndex(
        (r) =>
          r.orderId === orderId &&
          r.currency === currency &&
          r.bucket === entered.bucket &&
          r.remaining > eps,
      );
      if (idx < 0) continue;
      const row = working[idx]!;
      const take = roundMoney2(Math.min(left, row.remaining));
      if (take <= eps) continue;

      row.paid = roundMoney2(row.paid + take);
      row.remaining = roundMoney2(Math.max(0, row.remaining - take));
      working[idx] = withMethodStatus(row);

      appliedLines.push({
        orderId,
        bucket: entered.bucket,
        method: row.method,
        currency,
        amount: take,
      });
      amountByOrderId.set(orderId, roundMoney2((amountByOrderId.get(orderId) ?? 0) + take));
      left = roundMoney2(left - take);
    }

    if (left > eps) {
      surplus = roundMoney2(surplus + left);
    }
  }

  return {
    balances: [...otherBalances, ...working.map(withMethodStatus)],
    appliedLines,
    amountByOrderId,
    surplus,
    surplusCurrency: currency,
    transfersApplied,
  };
}

/**
 * Runs USD and ILS engines separately, then merges.
 * rateByOrderId is only for ILS→USD ledger Payment amount — not for Matching itself.
 */
export function applyDualCurrencyMatching(params: {
  balances: MethodBalanceRow[];
  enteredByBucket: EnteredBucketAmount[];
  orderIdsOldestFirst: string[];
  debtTransfers?: DebtTransferInput[] | null;
  rateByOrderId?: Map<string, number>;
  vatModeByBucket?: VatModeByBucket;
  orderUsdByOrderId?: Map<string, number>;
  eps?: number;
}): DualCurrencyMatchingResult {
  const usd = applyPaymentMethodMatching({
    ...params,
    currency: "USD",
  });
  const ils = applyPaymentMethodMatching({
    balances: usd.balances,
    enteredByBucket: params.enteredByBucket,
    orderIdsOldestFirst: params.orderIdsOldestFirst,
    debtTransfers: params.debtTransfers,
    rateByOrderId: params.rateByOrderId,
    currency: "ILS",
    eps: params.eps,
  });

  const amountUsdByOrderId = new Map<string, number>();
  for (const [orderId, amt] of usd.amountByOrderId) {
    amountUsdByOrderId.set(orderId, roundMoney2(amt));
  }
  for (const line of ils.appliedLines) {
    const rate = params.rateByOrderId?.get(line.orderId) ?? 0;
    const orderUsd = params.orderUsdByOrderId?.get(line.orderId) ?? 0;
    const nativeIncludesVat = ilsBreakdownNativeIncludesVat({
      rows: params.balances
        .filter((row) => row.orderId === line.orderId)
        .map((row) => ({ method: row.method, currency: row.currency, native: row.planned })),
      rate,
      orderUsd,
    });
    const asUsd =
      !(rate > 0) || !(line.amount > 0)
        ? 0
        : (line.debtCurrency ?? "USD") !== "ILS"
          ? roundMoney2(line.amount / rate)
          : convertIlsBreakdownNativeToUsd({
              native: line.amount,
              rate,
              method: line.bucket,
              nativeIncludesVat,
            });
    if (asUsd <= MATCHING_EPS) continue;
    amountUsdByOrderId.set(line.orderId, roundMoney2((amountUsdByOrderId.get(line.orderId) ?? 0) + asUsd));
  }

  return {
    usd,
    ils,
    balances: ils.balances,
    appliedLines: [...usd.appliedLines, ...ils.appliedLines],
    transfersApplied: [...usd.transfersApplied, ...ils.transfersApplied],
    surplusUsd: usd.surplus,
    surplusIls: ils.surplus,
    amountUsdByOrderId,
  };
}

export function methodBalanceFromBreakdownRow(params: {
  breakdownId: string;
  orderId: string;
  paymentMethod: string;
  amount: number;
  currency: string;
  paidAmount: number;
  remainingAmount: number | null;
}): MethodBalanceRow {
  const currency = normalizeMatchingCurrency(params.currency);
  const planned = roundMoney2(Math.max(0, params.amount));
  const paid = roundMoney2(Math.max(0, params.paidAmount));
  const remaining =
    params.remainingAmount != null
      ? roundMoney2(Math.max(0, params.remainingAmount))
      : roundMoney2(Math.max(0, planned - paid));
  const bucket = paymentMethodBucketKey(params.paymentMethod);
  return withMethodStatus({
    breakdownId: params.breakdownId,
    orderId: params.orderId,
    method: params.paymentMethod,
    bucket,
    label: PAYMENT_BUCKET_LABELS[bucket],
    currency,
    planned,
    paid,
    remaining,
    status: "open",
  });
}
