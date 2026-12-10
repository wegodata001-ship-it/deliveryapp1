import "server-only";

import { prisma } from "@/lib/prisma";
import { primaryCustomerDisplayName } from "@/lib/customer-names";
import { normalizeOrderSourceCountry } from "@/lib/order-countries";
import { workCountryFromOrderSourceCountry } from "@/lib/work-country";
import { endOfLocalDay, parseLocalDate } from "@/lib/work-week";
import { buildCustomerStatement, type CustomerStatement } from "@/lib/customer-statement";
import type { CustomerStatementPdfMeta } from "@/lib/customer-statement-pdf-html";

export type LoadedCustomerStatement = {
  meta: CustomerStatementPdfMeta;
  statement: CustomerStatement;
};

function ymdOrNull(value: string | null | undefined): string | null {
  const text = value?.trim() ?? "";
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

export async function loadCustomerStatement(params: {
  customerId: string;
  fromYmd?: string | null;
  toYmd?: string | null;
  sourceCountry?: string | null;
}): Promise<LoadedCustomerStatement | null> {
  const customerId = params.customerId.trim();
  if (!customerId) return null;

  const fromYmd = ymdOrNull(params.fromYmd);
  const toYmd = ymdOrNull(params.toYmd);
  const from = fromYmd ? parseLocalDate(fromYmd) : null;
  const to = toYmd ? endOfLocalDay(toYmd) : null;
  const sourceCountry = normalizeOrderSourceCountry(params.sourceCountry);
  const workCountry = sourceCountry ? workCountryFromOrderSourceCountry(sourceCountry) : null;

  const customer = await prisma.customer.findFirst({
    where: { id: customerId, deletedAt: null },
    select: {
      id: true,
      customerCode: true,
      displayName: true,
      nameAr: true,
      nameEn: true,
      nameHe: true,
    },
  });
  if (!customer) return null;

  const [orders, payments] = await Promise.all([
    prisma.order.findMany({
      where: {
        customerId,
        deletedAt: null,
        ...(from || to
          ? { orderDate: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
          : {}),
        ...(sourceCountry && workCountry ? { sourceCountry, countryCode: workCountry } : {}),
      },
      select: {
        id: true,
        customerId: true,
        orderNumber: true,
        orderDate: true,
        status: true,
        totalUsd: true,
        amountUsd: true,
        commissionUsd: true,
        debtWithdrawalUsd: true,
        deletedAt: true,
      },
    }),
    prisma.payment.findMany({
      where: {
        customerId,
        isPaid: true,
        ...(from || to
          ? { paymentDate: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
          : {}),
        ...(workCountry ? { countryCode: workCountry } : {}),
      },
      select: {
        id: true,
        customerId: true,
        paymentCode: true,
        paymentNumber: true,
        paymentDate: true,
        createdAt: true,
        amountUsd: true,
        amountIls: true,
        exchangeRate: true,
        status: true,
        businessType: true,
        isPaid: true,
      },
    }),
  ]);

  const statement = buildCustomerStatement({
    customerId,
    from,
    to,
    orders: orders.map((order) => ({
      ...order,
      customerId: order.customerId ?? "",
      totalUsd: order.totalUsd?.toString() ?? null,
      amountUsd: order.amountUsd?.toString() ?? null,
      commissionUsd: order.commissionUsd?.toString() ?? null,
      debtWithdrawalUsd: order.debtWithdrawalUsd?.toString() ?? null,
    })),
    payments: payments.map((payment) => ({
      ...payment,
      customerId: payment.customerId ?? "",
      amountUsd: payment.amountUsd?.toString() ?? null,
      amountIls: payment.amountIls?.toString() ?? null,
      exchangeRate: payment.exchangeRate?.toString() ?? null,
    })),
  });

  return {
    meta: {
      displayName: primaryCustomerDisplayName(customer),
      customerCode: customer.customerCode?.trim() || "—",
      fromYmd,
      toYmd,
    },
    statement,
  };
}
