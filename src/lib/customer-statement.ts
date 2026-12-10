import { Prisma } from "@prisma/client";
import { isDebtWithdrawalOrderStatus, orderCustomerChargeUsd } from "@/lib/debt-withdrawal-order";
import { paymentBatchGroupKey } from "@/lib/ledger-payment-detail";
import { shouldSkipLedgerPaymentBatchRow } from "@/lib/ledger-balance-reset";
import { OS } from "@/lib/order-status-slugs";
import { paymentRecordUsdEquivalent } from "@/lib/payment-usd-equivalent";
import { PAYMENT_RECORD_STATUS_CANCELLED } from "@/lib/payment-record-status-shared";
import { formatLocalYmd } from "@/lib/work-week";

/** סכום רשמי להצגה ללקוח — הסכום השמור אחרי עדכון, לא הסכום המקורי ולא שורת השינוי. */
export type CustomerStatementOrderInput = {
  id: string;
  customerId: string;
  orderNumber?: string | null;
  orderDate?: Date | null;
  status: string;
  totalUsd?: number | string | null;
  amountUsd?: number | string | null;
  commissionUsd?: number | string | null;
  debtWithdrawalUsd?: number | string | null;
  deletedAt?: Date | null;
};

export type CustomerStatementPaymentInput = {
  id: string;
  customerId: string;
  paymentCode?: string | null;
  paymentNumber?: number | null;
  paymentDate?: Date | null;
  createdAt?: Date | null;
  amountUsd?: number | string | null;
  amountIls?: number | string | null;
  exchangeRate?: number | string | null;
  status?: string | null;
  businessType?: string | null;
  isPaid?: boolean | null;
};

export type CustomerStatementLine = {
  dateYmd: string;
  number: string;
  amountUsd: number;
};

export type CustomerStatement = {
  orders: CustomerStatementLine[];
  payments: CustomerStatementLine[];
  totalOrdersUsd: number;
  totalPaymentsUsd: number;
};

const INTERNAL_PAYMENT_TYPES = new Set(["ADJUSTMENT_FEE", "BALANCE_RESET", "CREDIT_APPLICATION"]);

function roundMoney2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

function asDecimal(value: number | string | null | undefined): Prisma.Decimal | null {
  if (value == null || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return null;
  return new Prisma.Decimal(n);
}

function inRange(date: Date | null | undefined, from: Date | null, to: Date | null): date is Date {
  if (!date || Number.isNaN(date.getTime())) return false;
  if (from && date < from) return false;
  if (to && date > to) return false;
  return true;
}

function paymentAmountUsd(row: CustomerStatementPaymentInput): number {
  return Number(
    paymentRecordUsdEquivalent({
      amountUsd: asDecimal(row.amountUsd),
      amountIls: asDecimal(row.amountIls),
      exchangeRate: asDecimal(row.exchangeRate),
    }),
  );
}

function isCustomerPayment(row: CustomerStatementPaymentInput, customerId: string): boolean {
  if (row.customerId !== customerId) return false;
  if (row.isPaid === false) return false;
  if (row.status === PAYMENT_RECORD_STATUS_CANCELLED) return false;
  if (row.businessType && INTERNAL_PAYMENT_TYPES.has(row.businessType)) return false;
  if (shouldSkipLedgerPaymentBatchRow(row)) return false;
  return true;
}

function paymentLabel(row: CustomerStatementPaymentInput): string {
  const code = row.paymentCode?.trim();
  if (code) return code;
  if (row.paymentNumber != null) return String(row.paymentNumber);
  return "תשלום";
}

function compareLines(a: CustomerStatementLine, b: CustomerStatementLine): number {
  const byDate = a.dateYmd.localeCompare(b.dateYmd);
  if (byDate !== 0) return byDate;
  return a.number.localeCompare(b.number, "en");
}

/**
 * דוח ללקוח: הזמנה אחת עם הסכום הרשמי הנוכחי, ותשלום פעיל אחד לכל אצווה.
 * הקצאות של תשלום מפוצל אינן נספרות שוב מעל סכום השורה.
 */
export function buildCustomerStatement(params: {
  customerId: string;
  from?: Date | null;
  to?: Date | null;
  orders: CustomerStatementOrderInput[];
  payments: CustomerStatementPaymentInput[];
}): CustomerStatement {
  const customerId = params.customerId.trim();
  const from = params.from ?? null;
  const to = params.to ?? null;

  const orders: CustomerStatementLine[] = [];
  for (const order of params.orders) {
    if (order.customerId !== customerId || order.deletedAt) continue;
    if (order.status === OS.CANCELLED || isDebtWithdrawalOrderStatus(order.status)) continue;
    if (!inRange(order.orderDate, from, to)) continue;
    const amountUsd = roundMoney2(orderCustomerChargeUsd(order));
    if (amountUsd <= 0) continue;
    orders.push({
      dateYmd: formatLocalYmd(order.orderDate),
      number: order.orderNumber?.trim() || order.id,
      amountUsd,
    });
  }
  orders.sort(compareLines);

  const batches = new Map<string, CustomerStatementPaymentInput[]>();
  for (const payment of params.payments) {
    if (!isCustomerPayment(payment, customerId)) continue;
    if (!inRange(payment.paymentDate, from, to)) continue;
    const key = paymentBatchGroupKey({
      id: payment.id,
      paymentCode: payment.paymentCode ?? null,
      paymentNumber: payment.paymentNumber ?? null,
      paymentDate: payment.paymentDate ?? null,
      createdAt: payment.createdAt ?? null,
      orderId: null,
      amountUsd: null,
      amountIls: null,
      exchangeRate: null,
      paymentMethod: null,
      usdPaymentMethod: null,
      ilsPaymentMethod: null,
      notes: null,
      status: "ACTIVE",
    });
    const list = batches.get(key) ?? [];
    list.push(payment);
    batches.set(key, list);
  }

  const payments: CustomerStatementLine[] = [];
  for (const rows of batches.values()) {
    const amountUsd = roundMoney2(rows.reduce((sum, row) => sum + paymentAmountUsd(row), 0));
    if (amountUsd <= 0) continue;
    const dated = rows
      .map((row) => row.paymentDate)
      .filter((date): date is Date => !!date)
      .sort((a, b) => a.getTime() - b.getTime());
    const primary = rows.find((row) => row.paymentCode?.trim()) ?? rows[0]!;
    payments.push({
      dateYmd: formatLocalYmd(dated[0] ?? primary.paymentDate!),
      number: paymentLabel(primary),
      amountUsd,
    });
  }
  payments.sort(compareLines);

  return {
    orders,
    payments,
    totalOrdersUsd: roundMoney2(orders.reduce((sum, row) => sum + row.amountUsd, 0)),
    totalPaymentsUsd: roundMoney2(payments.reduce((sum, row) => sum + row.amountUsd, 0)),
  };
}
