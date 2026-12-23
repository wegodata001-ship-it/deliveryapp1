import { prisma } from "@/lib/prisma";
import { mergePaymentWhere, type CountryScope } from "@/lib/country-data-scope";
import { cashControlExcludeInternalPaymentsWhere } from "@/lib/cash-control-internal-payments";
import { activePaidPaymentWhere } from "@/lib/payment-record-status-shared";
import {
  projectFxDifferenceMovements,
  type FxDifferenceMovement,
  type FxDifferencePaymentRow,
} from "@/lib/payment-fx-difference";

function num(value: { toString(): string } | number | null | undefined): number | null {
  if (value == null) return null;
  const n = Number(typeof value === "number" ? value : value.toString());
  return Number.isFinite(n) ? n : null;
}

export async function loadPaymentFxDifferenceMovements(input: {
  scope: CountryScope;
  customerId?: string;
  weekCodes?: string[];
}): Promise<FxDifferenceMovement[]> {
  const weekCodes = [...new Set((input.weekCodes ?? []).map((code) => code.trim()).filter(Boolean))];
  const customerId = input.customerId?.trim() || "";
  const rows = await prisma.payment.findMany({
    where: mergePaymentWhere(
      {
        AND: [
          activePaidPaymentWhere,
          cashControlExcludeInternalPaymentsWhere,
          ...(customerId ? [{ customerId }] : []),
          ...(weekCodes.length > 0 ? [{ weekCode: { in: weekCodes } }] : []),
        ],
      },
      input.scope,
    ),
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      paymentCode: true,
      paymentNumber: true,
      customerId: true,
      orderId: true,
      weekCode: true,
      paymentDate: true,
      intakeDate: true,
      createdAt: true,
      amountUsd: true,
      amountIls: true,
      exchangeRate: true,
      snapshotBaseDollarRate: true,
      snapshotDollarFee: true,
      snapshotFinalDollarRate: true,
      status: true,
      businessType: true,
      methodAllocations: { select: { method: true, currency: true, sourceAmount: true, amountUsd: true } },
      customer: { select: { customerCode: true } },
      order: {
        select: {
          id: true,
          orderNumber: true,
          customerCodeSnapshot: true,
          usdRateUsed: true,
          snapshotFinalDollarRate: true,
          exchangeRate: true,
        },
      },
    },
  });

  const mapped: FxDifferencePaymentRow[] = rows.map((row) => ({
    id: row.id,
    paymentCode: row.paymentCode,
    paymentNumber: row.paymentNumber,
    customerId: row.customerId,
    customerCode: row.customer?.customerCode ?? row.order?.customerCodeSnapshot ?? null,
    orderId: row.orderId,
    weekCode: row.weekCode,
    paymentDate: row.paymentDate,
    intakeDate: row.intakeDate,
    createdAt: row.createdAt,
    amountUsd: num(row.amountUsd) ?? 0,
    amountIls: num(row.amountIls),
    exchangeRate: num(row.exchangeRate),
    snapshotBaseDollarRate: num(row.snapshotBaseDollarRate),
    snapshotDollarFee: num(row.snapshotDollarFee),
    snapshotFinalDollarRate: num(row.snapshotFinalDollarRate),
    status: row.status,
    businessType: row.businessType,
    methodAllocations: row.methodAllocations.map((alloc) => ({
      method: alloc.method,
      currency: alloc.currency,
      sourceAmount: num(alloc.sourceAmount) ?? 0,
      amountUsd: num(alloc.amountUsd) ?? 0,
    })),
    order: row.order
      ? {
          id: row.order.id,
          orderNumber: row.order.orderNumber,
          customerCode: row.order.customerCodeSnapshot,
          usdRateUsed: num(row.order.usdRateUsed),
          snapshotFinalDollarRate: num(row.order.snapshotFinalDollarRate),
          exchangeRate: num(row.order.exchangeRate),
        }
      : null,
  }));

  return projectFxDifferenceMovements(mapped);
}
