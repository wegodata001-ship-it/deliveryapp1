import { prisma } from "@/lib/prisma";
import { primaryCustomerDisplayName } from "@/lib/customer-names";
import { mergePaymentWhere, type CountryScope } from "@/lib/country-data-scope";
import { cashControlExcludeInternalPaymentsWhere } from "@/lib/cash-control-internal-payments";
import { activePaidPaymentWhere } from "@/lib/payment-record-status-shared";
import { parseFxPurchasesJson } from "@/lib/flow-control/flow-calculation-service";
import {
  projectRealizedFxDifferences,
  purchaseRecordToRealized,
  type RealizedFxDifferenceRow,
  type RealizedFxMissing,
  type RealizedFxPayment,
} from "@/lib/realized-fx-difference";

function num(value: { toString(): string } | number | null | undefined): number | null {
  if (value == null) return null;
  const n = Number(typeof value === "number" ? value : value.toString());
  return Number.isFinite(n) ? n : null;
}

function orderRateOf(order: {
  usdRateUsed: { toString(): string } | number | null;
  snapshotFinalDollarRate: { toString(): string } | number | null;
  exchangeRate: { toString(): string } | number | null;
} | null): number | null {
  if (!order) return null;
  for (const value of [order.usdRateUsed, order.snapshotFinalDollarRate, order.exchangeRate]) {
    const n = num(value);
    if (n != null && n > 0) return n;
  }
  return null;
}

export async function loadRealizedFxDifferenceReport(scope: CountryScope): Promise<{
  rows: RealizedFxDifferenceRow[];
  missing: RealizedFxMissing[];
}> {
  const [payments, flows] = await Promise.all([
    prisma.payment.findMany({
      where: mergePaymentWhere(
        {
          AND: [activePaidPaymentWhere, cashControlExcludeInternalPaymentsWhere],
        },
        scope,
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
        amountIls: true,
        amountUsd: true,
        exchangeRate: true,
        snapshotFinalDollarRate: true,
        paymentMethod: true,
        usdPaymentMethod: true,
        ilsPaymentMethod: true,
        status: true,
        businessType: true,
        countryCode: true,
        methodAllocations: { select: { method: true, currency: true, sourceAmount: true, amountUsd: true } },
        customer: {
          select: {
            customerCode: true,
            displayName: true,
            nameAr: true,
            nameEn: true,
            nameHe: true,
          },
        },
        order: {
          select: {
            orderNumber: true,
            customerCodeSnapshot: true,
            usdRateUsed: true,
            snapshotFinalDollarRate: true,
            exchangeRate: true,
          },
        },
      },
    }),
    prisma.cashWeekFlow.findMany({
      where: { countryCode: scope.workCountry },
      select: { weekCode: true, countryCode: true, fxPurchases: true },
    }),
  ]);

  const mapped: RealizedFxPayment[] = payments.map((row) => ({
    id: row.id,
    paymentCode: row.paymentCode,
    paymentNumber: row.paymentNumber,
    customerId: row.customerId,
    customerCode: row.customer?.customerCode ?? row.order?.customerCodeSnapshot ?? null,
    customerName: row.customer
      ? primaryCustomerDisplayName({
          nameAr: row.customer.nameAr,
          nameEn: row.customer.nameEn,
          nameHe: row.customer.nameHe,
          displayName: row.customer.displayName ?? "",
        })
      : null,
    orderId: row.orderId,
    orderNumber: row.order?.orderNumber ?? null,
    weekCode: row.weekCode,
    paymentDate: row.paymentDate,
    intakeDate: row.intakeDate,
    createdAt: row.createdAt,
    amountIls: num(row.amountIls),
    amountUsd: num(row.amountUsd),
    exchangeRate: num(row.exchangeRate),
    snapshotFinalDollarRate: num(row.snapshotFinalDollarRate),
    paymentMethod: row.paymentMethod,
    usdPaymentMethod: row.usdPaymentMethod,
    ilsPaymentMethod: row.ilsPaymentMethod,
    status: row.status,
    businessType: row.businessType,
    countryCode: row.countryCode,
    methodAllocations: row.methodAllocations.map((alloc) => ({
      method: alloc.method,
      currency: alloc.currency,
      sourceAmount: num(alloc.sourceAmount) ?? 0,
      amountUsd: num(alloc.amountUsd) ?? 0,
    })),
    orderRate: orderRateOf(row.order),
  }));

  const purchases = flows.flatMap((flow) =>
    parseFxPurchasesJson(flow.fxPurchases).map((purchase) =>
      purchaseRecordToRealized(purchase, flow.weekCode, flow.countryCode),
    ),
  );

  return projectRealizedFxDifferences({
    countryCode: scope.workCountry,
    payments: mapped,
    purchases,
  });
}
