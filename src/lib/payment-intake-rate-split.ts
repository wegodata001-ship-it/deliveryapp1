/**
 * התאמת שער הזמנה לשער קליטת התשלום.
 * שער התשלום נשאר. הזמנה שמשולמת במלואה בשער החדש מתעדכנת.
 * תשלום חלקי מפצל את הסכום שהוקצה, בלי להגדיל את סך הדולרים ובלי לשכפל עמלה.
 */

import { previewOrderIlsSummary } from "@/lib/order-capture-preview";
import { roundMoney2 } from "@/lib/payment-updated";

export const ORDER_RATE_SPLIT_REASON = "התאמת שער דולר";
export const ORDER_RATE_SPLIT_ACTION = "ORDER_RATE_SPLIT";

export type RateSplitSourceOrder = {
  id: string;
  orderNumber: string;
  totalUsd: number;
  paidUsd: number;
  remainingUsd: number;
  commissionUsd: number;
  rate: number;
  vatPercent?: number;
  rootOrderId?: string | null;
  splitSequence?: number | null;
};

export type RateSplitPreviewRow = {
  originalOrderNumber: string;
  orderNumber: string;
  amountUsd: number;
  rate: number;
  ilsValue: number;
  paymentUsd: number;
  remainingUsd: number;
  kind: "original" | "split" | "unchanged";
};

export type RateSplitAction =
  | {
      kind: "update-rate";
      orderId: string;
      orderNumber: string;
      amountUsd: number;
      commissionUsd: number;
      fromRate: number;
      toRate: number;
      ilsBefore: number;
      ilsAfter: number;
    }
  | {
      kind: "split";
      orderId: string;
      rootOrderId: string;
      rootOrderNumber: string;
      sequence: number;
      splitOrderNumber: string;
      originalAmountUsd: number;
      originalCommissionUsd: number;
      originalRate: number;
      splitAmountUsd: number;
      splitRate: number;
      originalIlsBefore: number;
      originalIlsAfter: number;
      splitIls: number;
      differenceIls: number;
    };

export type RateSplitOrderPlan = {
  orderId: string;
  orderNumber: string;
  action: "none" | "update-rate" | "split";
  allocatedUsd: number;
  before: RateSplitPreviewRow;
  after: RateSplitPreviewRow[];
  split: RateSplitAction | null;
};

export type RateSplitPlan = {
  paymentRate: number;
  requiresSplit: boolean;
  actions: RateSplitAction[];
  orders: RateSplitOrderPlan[];
  totalUsdBefore: number;
  totalUsdAfter: number;
  message: string | null;
};

function ilsValue(amountUsd: number, commissionUsd: number, rate: number, vatPercent = 18): number {
  return previewOrderIlsSummary(amountUsd, commissionUsd, rate, vatPercent)?.totalIlsWithVat ?? roundMoney2(amountUsd * rate);
}

export function commercialRootOrderNumber(orderNumber: string): string {
  const value = orderNumber.trim();
  const match = value.match(/^(.*-\d{4})-(\d{1,3})$/);
  return match?.[1] ?? value;
}

export function nextRateSplitOrderNumber(rootOrderNumber: string, existingNumbers: string[]): string {
  const root = commercialRootOrderNumber(rootOrderNumber);
  const pattern = new RegExp(`^${root.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-(\\d{1,3})$`);
  let max = 0;
  for (const number of existingNumbers) {
    const match = number.trim().match(pattern);
    if (match) max = Math.max(max, Number(match[1]) || 0);
  }
  return `${root}-${max + 1}`;
}

export function planOrderRateSplits(input: {
  orders: RateSplitSourceOrder[];
  allocatedUsdByOrderId: Map<string, number> | Record<string, number>;
  paymentRate: number;
  existingOrderNumbers?: string[];
}): RateSplitPlan {
  const paymentRate = roundMoney2(input.paymentRate);
  const allocated =
    input.allocatedUsdByOrderId instanceof Map
      ? input.allocatedUsdByOrderId
      : new Map(Object.entries(input.allocatedUsdByOrderId).map(([id, amount]) => [id, Number(amount) || 0]));
  const numbers = [...(input.existingOrderNumbers ?? input.orders.map((order) => order.orderNumber))];
  const actions: RateSplitAction[] = [];
  const orders: RateSplitOrderPlan[] = [];

  for (const order of input.orders) {
    const totalUsd = roundMoney2(Math.max(0, order.totalUsd));
    const paidUsd = roundMoney2(Math.max(0, order.paidUsd));
    const remainingUsd = roundMoney2(Math.max(0, order.remainingUsd));
    const commissionUsd = roundMoney2(Math.max(0, order.commissionUsd));
    const principalUsd = roundMoney2(Math.max(0, totalUsd - commissionUsd));
    const rate = order.rate;
    const vat = order.vatPercent ?? 18;
    const allocatedUsd = roundMoney2(Math.min(Math.max(0, allocated.get(order.id) ?? 0), remainingUsd));
    const before: RateSplitPreviewRow = {
      originalOrderNumber: order.orderNumber,
      orderNumber: order.orderNumber,
      amountUsd: totalUsd,
      rate,
      ilsValue: ilsValue(principalUsd, commissionUsd, rate, vat),
      paymentUsd: 0,
      remainingUsd,
      kind: "original",
    };
    if (remainingUsd <= 0.001) {
      continue;
    }
    const ratesDiffer = rate > 0 && paymentRate > 0 && Math.abs(rate - paymentRate) > 0.0001;
    if (!(allocatedUsd > 0.001) || !ratesDiffer) {
      orders.push({
        orderId: order.id,
        orderNumber: order.orderNumber,
        action: "none",
        allocatedUsd,
        before,
        after: [{ ...before, paymentUsd: allocatedUsd, remainingUsd: roundMoney2(Math.max(0, remainingUsd - allocatedUsd)) }],
        split: null,
      });
      continue;
    }

    const unpaidPrincipal = roundMoney2(Math.min(remainingUsd, principalUsd));
    const splitUsd = roundMoney2(Math.min(allocatedUsd, unpaidPrincipal));
    const fullyUnpaid = paidUsd <= 0.01;
    const coversWholeOrder = fullyUnpaid && splitUsd + 0.01 >= totalUsd;
    if (coversWholeOrder) {
      const ilsBefore = before.ilsValue;
      const ilsAfter = ilsValue(principalUsd, commissionUsd, paymentRate, vat);
      const action: RateSplitAction = {
        kind: "update-rate",
        orderId: order.id,
        orderNumber: order.orderNumber,
        amountUsd: principalUsd,
        commissionUsd,
        fromRate: rate,
        toRate: paymentRate,
        ilsBefore,
        ilsAfter,
      };
      actions.push(action);
      orders.push({
        orderId: order.id,
        orderNumber: order.orderNumber,
        action: "update-rate",
        allocatedUsd: splitUsd,
        before,
        after: [
          {
            originalOrderNumber: order.orderNumber,
            orderNumber: order.orderNumber,
            amountUsd: totalUsd,
            rate: paymentRate,
            ilsValue: ilsAfter,
            paymentUsd: splitUsd,
            remainingUsd: roundMoney2(Math.max(0, totalUsd - splitUsd)),
            kind: "original",
          },
        ],
        split: action,
      });
      continue;
    }

    const rootNumber = commercialRootOrderNumber(order.orderNumber);
    const rootOrderId = order.rootOrderId || order.id;
    const splitOrderNumber = nextRateSplitOrderNumber(rootNumber, numbers);
    numbers.push(splitOrderNumber);
    const sequence = Number(splitOrderNumber.slice(rootNumber.length + 1)) || 1;
    const originalPrincipalAfter = roundMoney2(Math.max(0, principalUsd - splitUsd));
    const originalTotalAfter = roundMoney2(originalPrincipalAfter + commissionUsd);
    const originalIlsBefore = before.ilsValue;
    const originalIlsAfter = ilsValue(originalPrincipalAfter, commissionUsd, rate, vat);
    const splitIls = ilsValue(splitUsd, 0, paymentRate, vat);
    const action: RateSplitAction = {
      kind: "split",
      orderId: order.id,
      rootOrderId,
      rootOrderNumber: rootNumber,
      sequence,
      splitOrderNumber,
      originalAmountUsd: originalPrincipalAfter,
      originalCommissionUsd: commissionUsd,
      originalRate: rate,
      splitAmountUsd: splitUsd,
      splitRate: paymentRate,
      originalIlsBefore,
      originalIlsAfter,
      splitIls,
      differenceIls: roundMoney2(originalIlsAfter + splitIls - originalIlsBefore),
    };
    actions.push(action);
    const originalRemaining = roundMoney2(Math.max(0, originalTotalAfter - paidUsd));
    orders.push({
      orderId: order.id,
      orderNumber: order.orderNumber,
      action: "split",
      allocatedUsd: splitUsd,
      before,
      after: [
        {
          originalOrderNumber: order.orderNumber,
          orderNumber: order.orderNumber,
          amountUsd: originalTotalAfter,
          rate,
          ilsValue: originalIlsAfter,
          paymentUsd: 0,
          remainingUsd: originalRemaining,
          kind: "original",
        },
        {
          originalOrderNumber: order.orderNumber,
          orderNumber: splitOrderNumber,
          amountUsd: splitUsd,
          rate: paymentRate,
          ilsValue: splitIls,
          paymentUsd: splitUsd,
          remainingUsd: 0,
          kind: "split",
        },
      ],
      split: action,
    });
  }

  const totalUsdBefore = roundMoney2(
    input.orders.reduce((sum, order) => {
      const remainingUsd = roundMoney2(Math.max(0, order.remainingUsd));
      return remainingUsd > 0.001 ? sum + Math.max(0, order.totalUsd) : sum;
    }, 0),
  );
  const totalUsdAfter = roundMoney2(
    orders.reduce((sum, order) => sum + order.after.reduce((inner, row) => inner + row.amountUsd, 0), 0),
  );
  return {
    paymentRate,
    requiresSplit: actions.some((action) => action.kind === "split"),
    actions,
    orders,
    totalUsdBefore,
    totalUsdAfter,
    message: actions.some((action) => action.kind === "split")
      ? "התשלום מכסה חלק מההזמנה בשער חדש. המערכת תפצל את ההזמנה בהתאם."
      : null,
  };
}

export function rateSplitPlanKey(plan: RateSplitPlan): string {
  return plan.actions
    .map((action) =>
      action.kind === "split"
        ? `split:${action.rootOrderId}:${action.sequence}:${action.splitAmountUsd}:${action.splitRate}`
        : `rate:${action.orderId}:${action.toRate}:${action.amountUsd}`,
    )
    .join("|");
}
