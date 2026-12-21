import { paymentMethodBucketKey } from "@/lib/payment-breakdown-shared";
import type { PaymentIntakeOrderRow } from "@/lib/payment-intake";

const EPS = 0.02;

export type CaptureOrderAllocation = {
  orderId: string;
  amountUsd: number;
  method: string | null;
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function num(value: { toString(): string } | number | null | undefined): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

export function restoreIntakeOrdersForExistingCapture(
  orders: PaymentIntakeOrderRow[],
  allocations: CaptureOrderAllocation[],
): PaymentIntakeOrderRow[] {
  const byOrder = new Map<string, CaptureOrderAllocation[]>();
  for (const allocation of allocations) {
    const list = byOrder.get(allocation.orderId) ?? [];
    list.push(allocation);
    byOrder.set(allocation.orderId, list);
  }

  return orders.map((order) => {
    const restored = byOrder.get(order.id);
    if (!restored || restored.length === 0) return order;
    const addUsd = round2(restored.reduce((sum, row) => sum + row.amountUsd, 0));
    const paid = Math.max(0, round2(Number(order.dbPaidUsd) - addUsd));
    const remaining = round2(Number(order.dbRemainingUsd) + addUsd);
    const breakdown = order.breakdown.map((line) => ({ ...line }));
    for (const allocation of restored) {
      let left = allocation.amountUsd;
      const bucket = paymentMethodBucketKey(allocation.method);
      for (const line of breakdown) {
        if (left <= EPS) break;
        if (paymentMethodBucketKey(line.method) !== bucket) continue;
        const restore = Math.min(left, Math.max(0, line.paidUsd));
        line.paidUsd = round2(line.paidUsd - restore);
        line.remainingUsd = round2(line.remainingUsd + restore);
        left = round2(left - restore);
      }
      for (const line of breakdown) {
        if (left <= EPS) break;
        const restore = Math.min(left, Math.max(0, line.paidUsd));
        line.paidUsd = round2(line.paidUsd - restore);
        line.remainingUsd = round2(line.remainingUsd + restore);
        left = round2(left - restore);
      }
    }
    return {
      ...order,
      dbPaidUsd: paid.toFixed(2),
      dbRemainingUsd: remaining.toFixed(2),
      breakdown,
    };
  });
}

export function restoreBreakdownLinesForExistingCapture<
  T extends {
    orderId: string;
    paymentMethod: string;
    paidAmount: { toString(): string } | number;
    remainingAmount: { toString(): string } | number;
    amount: { toString(): string } | number;
  },
>(lines: T[], allocations: CaptureOrderAllocation[]): T[] {
  const next = lines.map((line) => ({ ...line }));
  for (const allocation of allocations) {
    let left = allocation.amountUsd;
    const bucket = paymentMethodBucketKey(allocation.method);
    for (const line of next) {
      if (left <= EPS) break;
      if (line.orderId !== allocation.orderId) continue;
      if (paymentMethodBucketKey(line.paymentMethod) !== bucket) continue;
      const paid = num(line.paidAmount);
      const restore = Math.min(left, Math.max(0, paid));
      const remaining = num(line.remainingAmount);
      (line as { paidAmount: number; remainingAmount: number }).paidAmount = round2(paid - restore);
      (line as { paidAmount: number; remainingAmount: number }).remainingAmount = round2(remaining + restore);
      left = round2(left - restore);
    }
    for (const line of next) {
      if (left <= EPS) break;
      if (line.orderId !== allocation.orderId) continue;
      const paid = num(line.paidAmount);
      const restore = Math.min(left, Math.max(0, paid));
      const remaining = num(line.remainingAmount);
      (line as { paidAmount: number; remainingAmount: number }).paidAmount = round2(paid - restore);
      (line as { paidAmount: number; remainingAmount: number }).remainingAmount = round2(remaining + restore);
      left = round2(left - restore);
    }
  }
  return next;
}
