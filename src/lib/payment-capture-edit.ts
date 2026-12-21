import { Prisma } from "@prisma/client";
import {
  linkedCapturePaymentWhere,
  linkedCommissionFeeWhere,
  linkedCreditPaymentWhere,
} from "@/lib/payment-cancellation-fees";
import {
  restoreBreakdownLinesForExistingCapture,
  type CaptureOrderAllocation,
} from "@/lib/payment-capture-edit-shared";
import { prisma } from "@/lib/prisma";

export type { CaptureOrderAllocation };
export {
  restoreBreakdownLinesForExistingCapture,
  restoreIntakeOrdersForExistingCapture,
} from "@/lib/payment-capture-edit-shared";

const EPS = 0.02;

export type ExistingCaptureForEdit = {
  paymentId: string;
  customerId: string;
  paymentCode: string;
  paymentNumber: number;
  allocatedUsd: number;
  creditUsd: number;
  allocations: CaptureOrderAllocation[];
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function num(value: { toString(): string } | number | null | undefined): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

export async function loadExistingCaptureForEdit(
  paymentId: string,
  customerId: string,
): Promise<ExistingCaptureForEdit | null> {
  const id = paymentId.trim();
  const cid = customerId.trim();
  if (!id || !cid) return null;

  const row = await prisma.payment.findFirst({
    where: { id, customerId: cid },
    select: {
      id: true,
      paymentCode: true,
      paymentNumber: true,
      customerId: true,
      status: true,
    },
  });
  if (!row?.customerId || row.status === "CANCELLED") return null;
  if (row.paymentNumber == null || !row.paymentCode?.trim()) return null;

  const captureWhere = linkedCapturePaymentWhere({
    customerId: cid,
    paymentIds: [row.id],
    paymentNumber: row.paymentNumber,
    paymentCaptureCode: row.paymentCode,
  });
  const rows = await prisma.payment.findMany({
    where: { ...captureWhere, status: { not: "CANCELLED" } },
    select: {
      orderId: true,
      amountUsd: true,
      paymentMethod: true,
      usdPaymentMethod: true,
      businessType: true,
    },
  });

  const allocations: CaptureOrderAllocation[] = [];
  let allocatedUsd = 0;
  let creditUsd = 0;
  for (const payment of rows) {
    const amountUsd = round2(num(payment.amountUsd));
    if (amountUsd <= EPS) continue;
    if (payment.businessType === "CUSTOMER_CREDIT") {
      creditUsd = round2(creditUsd + amountUsd);
      continue;
    }
    if (!payment.orderId) continue;
    allocatedUsd = round2(allocatedUsd + amountUsd);
    allocations.push({
      orderId: payment.orderId,
      amountUsd,
      method: payment.usdPaymentMethod ?? payment.paymentMethod,
    });
  }

  return {
    paymentId: row.id,
    customerId: cid,
    paymentCode: row.paymentCode.trim(),
    paymentNumber: row.paymentNumber,
    allocatedUsd,
    creditUsd,
    allocations,
  };
}

type BreakdownTx = {
  orderPaymentBreakdown: Prisma.TransactionClient["orderPaymentBreakdown"];
  payment: Prisma.TransactionClient["payment"];
};

export async function recomputeOrderBreakdownFromActivePayments(
  tx: BreakdownTx,
  orderIds: string[],
): Promise<void> {
  const ids = [...new Set(orderIds.filter(Boolean))];
  if (ids.length === 0) return;
  const [lines, payments] = await Promise.all([
    tx.orderPaymentBreakdown.findMany({
      where: { orderId: { in: ids } },
      orderBy: [{ orderId: "asc" }, { createdAt: "asc" }],
      select: {
        id: true,
        orderId: true,
        paymentMethod: true,
        amount: true,
        paidAmount: true,
        remainingAmount: true,
      },
    }),
    tx.payment.findMany({
      where: {
        orderId: { in: ids },
        status: "ACTIVE",
        amountUsd: { not: null },
        businessType: { not: "CUSTOMER_CREDIT" },
      },
      select: {
        orderId: true,
        amountUsd: true,
        paymentMethod: true,
        usdPaymentMethod: true,
      },
    }),
  ]);

  const paidByLine = new Map(lines.map((line) => [line.id, 0]));
  for (const payment of payments) {
    if (!payment.orderId) continue;
    let left = round2(num(payment.amountUsd));
    const bucket = (payment.usdPaymentMethod ?? payment.paymentMethod ?? "").trim();
    const orderLines = lines.filter((line) => line.orderId === payment.orderId);
    for (const line of orderLines) {
      if (left <= EPS) break;
      if (bucket && line.paymentMethod !== bucket && line.paymentMethod !== "CASH") {
        continue;
      }
      const amount = num(line.amount);
      const already = paidByLine.get(line.id) ?? 0;
      const take = Math.min(left, Math.max(0, amount - already));
      paidByLine.set(line.id, round2(already + take));
      left = round2(left - take);
    }
    for (const line of orderLines) {
      if (left <= EPS) break;
      const amount = num(line.amount);
      const already = paidByLine.get(line.id) ?? 0;
      const take = Math.min(left, Math.max(0, amount - already));
      paidByLine.set(line.id, round2(already + take));
      left = round2(left - take);
    }
  }

  for (const line of lines) {
    const amount = num(line.amount);
    const paid = Math.min(amount, paidByLine.get(line.id) ?? 0);
    const remaining = Math.max(0, round2(amount - paid));
    if (
      Math.abs(num(line.paidAmount) - paid) <= 0.0001 &&
      Math.abs(num(line.remainingAmount) - remaining) <= 0.0001
    ) {
      continue;
    }
    await tx.orderPaymentBreakdown.update({
      where: { id: line.id },
      data: {
        paidAmount: new Prisma.Decimal(paid.toFixed(4)),
        remainingAmount: new Prisma.Decimal(remaining.toFixed(4)),
      },
    });
  }
}

export async function reverseCaptureBreakdownPaid(
  tx: BreakdownTx,
  allocations: CaptureOrderAllocation[],
): Promise<void> {
  await recomputeOrderBreakdownFromActivePayments(
    tx,
    allocations.map((row) => row.orderId),
  );
}

type ReplaceTx = BreakdownTx & {
  paymentAdjustmentFee: Prisma.TransactionClient["paymentAdjustmentFee"];
};

export async function removeCaptureForReplacement(
  tx: ReplaceTx,
  capture: ExistingCaptureForEdit,
): Promise<void> {
  const captureWhere = linkedCapturePaymentWhere({
    customerId: capture.customerId,
    paymentIds: [capture.paymentId],
    paymentNumber: capture.paymentNumber,
    paymentCaptureCode: capture.paymentCode,
  });
  const rows = await tx.payment.findMany({
    where: captureWhere,
    select: { id: true },
  });
  const creditRows = await tx.payment.findMany({
    where: linkedCreditPaymentWhere({
      customerId: capture.customerId,
      paymentIds: [capture.paymentId],
      paymentNumber: capture.paymentNumber,
      paymentCaptureCode: capture.paymentCode,
    }),
    select: { id: true },
  });
  const ids = [...new Set([...rows, ...creditRows].map((row) => row.id))];
  if (ids.length === 0) return;
  await tx.paymentAdjustmentFee.deleteMany({
    where: linkedCommissionFeeWhere({
      customerId: capture.customerId,
      paymentIds: ids,
      paymentCaptureCode: capture.paymentCode,
    }),
  });
  await tx.payment.deleteMany({ where: { id: { in: ids } } });
  await recomputeOrderBreakdownFromActivePayments(
    tx,
    capture.allocations.map((row) => row.orderId),
  );
}
