import type { PaymentRecordStatus } from "@prisma/client";
import { normalizePaymentMethodId } from "@/lib/payment-method-slugs";
import { parsePaymentLinesFromNotes } from "@/lib/ledger-payment-detail";
import {
  createDefaultPaymentLine,
  type PaymentLine,
  type PaymentLineCheck,
  type PaymentLineMethod,
} from "@/lib/payment-updated";
import { formatLocalHm, formatLocalYmd } from "@/lib/work-week";
import { prisma } from "@/lib/prisma";
import { paymentsPerfTimeEnd, paymentsPerfTimeStart } from "@/lib/payments-perf";

export type PaymentEntryPayload = {
  id: string;
  paymentCode: string | null;
  paymentNumber: number | null;
  /** שבוע קליטה/עבודה (AH-N) — נפרד מתאריך התשלום */
  weekCode: string | null;
  paymentDateYmd: string;
  intakeDateYmd: string | null;
  paymentTimeHm: string;
  dollarRate: string | null;
  defaultDollarRate: string | null;
  commissionPercent: string;
  status: PaymentRecordStatus;
  cancelReason: string | null;
  cancelledAtYmd: string | null;
  customer: {
    id: string;
    displayName: string;
    customerCode: string;
    customerIndex: string;
    nameEn: string;
    nameAr: string;
    phone: string;
  };
  lines: PaymentLine[];
  orderAllocations?: Array<{ orderId: string; amountUsd: number; method: string | null }>;
};

function mapPrismaMethod(m: string | null | undefined): PaymentLineMethod {
  const id = normalizePaymentMethodId(m ?? "");
  if (id === "CREDIT") return "CREDIT";
  if (id === "BANK_TRANSFER" || id === "BANK_TRANSFER_DONE") return "BANK_TRANSFER";
  if (id === "CASH") return "CASH";
  if (id === "CHECK") return "CHECK";
  return id || "OTHER";
}

type SavedPaymentCheck = {
  id: string;
  checkNumber: string;
  dueDate: Date;
  amount: { toString(): string } | number;
};

function toPaymentLineCheck(row: SavedPaymentCheck): PaymentLineCheck {
  const amount = Number(row.amount ?? 0);
  return {
    id: row.id,
    checkNumber: String(row.checkNumber ?? "").trim(),
    dueDateYmd: formatLocalYmd(row.dueDate),
    amount: Number.isFinite(amount) && amount > 0 ? amount : "",
  };
}

function lineCheckAmount(line: PaymentLine): number {
  const ils = typeof line.ilsAmount === "number" ? line.ilsAmount : 0;
  const usd = typeof line.usdAmount === "number" ? line.usdAmount : 0;
  return ils > 0 ? ils : usd;
}

function lineIsCheck(line: PaymentLine): boolean {
  const method = (line.paymentMethod ?? line.ilsPaymentMethod ?? line.usdPaymentMethod ?? "").trim();
  return method === "CHECK";
}

export function attachSavedChecksToPaymentLines(
  lines: PaymentLine[],
  checks: SavedPaymentCheck[],
): PaymentLine[] {
  if (checks.length === 0) return lines;
  const seen = new Set<string>();
  const remaining = checks.map(toPaymentLineCheck).filter((check) => {
    const key = `${check.checkNumber}|${check.dueDateYmd}|${check.amount}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return lines.map((line) => {
    if (!lineIsCheck(line) || remaining.length === 0) return line;
    const target = lineCheckAmount(line);
    const matched: PaymentLineCheck[] = [];
    for (let i = 0; i < remaining.length; ) {
      const check = remaining[i]!;
      const amount = typeof check.amount === "number" ? check.amount : 0;
      if (target > 0 && Math.abs(amount - target) <= 0.02) {
        matched.push(check);
        remaining.splice(i, 1);
        break;
      }
      i += 1;
    }
    if (matched.length === 0 && remaining.length > 0) {
      matched.push(...remaining.splice(0, remaining.length));
    }
    if (matched.length === 0) return line;
    const ilsOnly = typeof line.ilsAmount === "number" && line.ilsAmount > 0;
    return {
      ...line,
      checks: matched,
      ilsChecks: ilsOnly ? matched : line.ilsChecks,
      usdChecks: ilsOnly ? line.usdChecks : matched,
    };
  });
}

function lineFromDbRow(row: {
  amountUsd: { toString(): string } | null;
  amountIls: { toString(): string } | null;
  usdPaymentMethod: string | null;
  ilsPaymentMethod: string | null;
  paymentMethod: string | null;
  usdNote: string | null;
  ilsNote: string | null;
}): PaymentLine {
  const usdN = Number(row.amountUsd ?? 0);
  const ilsN = Number(row.amountIls ?? 0);
  const line = createDefaultPaymentLine("hist_1");
  return {
    ...line,
    usdAmount: Number.isFinite(usdN) && usdN > 0 ? usdN : "",
    ilsAmount: Number.isFinite(ilsN) && ilsN > 0 ? ilsN : "",
    paymentMethod: mapPrismaMethod(row.usdPaymentMethod ?? row.ilsPaymentMethod ?? row.paymentMethod),
    usdPaymentMethod: mapPrismaMethod(row.usdPaymentMethod ?? row.paymentMethod),
    ilsPaymentMethod: mapPrismaMethod(row.ilsPaymentMethod ?? row.paymentMethod),
    usdNote: row.usdNote ?? "",
    ilsNote: row.ilsNote ?? "",
  };
}

function transformPaymentEntryRow(row: {
  id: string;
  paymentCode: string | null;
  paymentNumber: number | null;
  weekCode: string | null;
  paymentDate: Date | null;
  intakeDate: Date | null;
  exchangeRate: { toString(): string } | null;
  snapshotBaseDollarRate: { toString(): string } | null;
  snapshotDollarFee: { toString(): string } | null;
  commissionPercent: { toString(): string } | null;
  amountUsd: { toString(): string } | null;
  amountIls: { toString(): string } | null;
  paymentMethod: string | null;
  usdPaymentMethod: string | null;
  ilsPaymentMethod: string | null;
  usdNote: string | null;
  ilsNote: string | null;
  notes: string | null;
  status: PaymentRecordStatus;
  cancelReason: string | null;
  cancelledAt: Date | null;
  customerId: string | null;
  checks?: SavedPaymentCheck[];
  customer: {
    id: string;
    displayName: string;
    customerCode: string | null;
    oldCustomerCode: string | null;
    nameEn: string | null;
    nameHe: string | null;
    nameAr: string | null;
    phone: string | null;
    deletedAt: Date | null;
  } | null;
}): PaymentEntryPayload | null {
  paymentsPerfTimeStart("payments.entry.transform");
  try {
    if (!row.customerId) return null;
    const cust = row.customer;
    if (!cust || cust.deletedAt != null) return null;

    const parsedLines = parsePaymentLinesFromNotes(row.notes);
    const paymentDate = row.paymentDate ?? new Date();
    const intakeDate = row.intakeDate ?? row.paymentDate;
    const cpNum = Number(row.commissionPercent ?? 0);
    const commissionPercentStr = Number.isFinite(cpNum) && cpNum > 0 ? String(cpNum) : "0";
    const parsedOrDb = parsedLines.length > 0 ? parsedLines : [lineFromDbRow(row)];
    const lines = attachSavedChecksToPaymentLines(parsedOrDb, row.checks ?? []);
    const baseRate = Number(row.snapshotBaseDollarRate ?? 0);
    const feeRate = Number(row.snapshotDollarFee ?? 0);
    const defaultDollarRate =
      Number.isFinite(baseRate) && baseRate > 0
        ? (baseRate + (Number.isFinite(feeRate) ? feeRate : 0)).toFixed(4)
        : null;

    return {
      id: row.id,
      paymentCode: row.paymentCode ?? null,
      paymentNumber: row.paymentNumber ?? null,
      weekCode: row.weekCode?.trim() || null,
      paymentDateYmd: formatLocalYmd(paymentDate),
      intakeDateYmd: intakeDate ? formatLocalYmd(intakeDate) : null,
      paymentTimeHm: formatLocalHm(paymentDate),
      dollarRate: Number(row.exchangeRate ?? 0) > 0 ? Number(row.exchangeRate).toFixed(4) : null,
      defaultDollarRate,
      commissionPercent: commissionPercentStr,
      status: row.status,
      cancelReason: row.cancelReason?.trim() || null,
      cancelledAtYmd: row.cancelledAt ? formatLocalYmd(row.cancelledAt) : null,
      customer: {
        id: row.customerId,
        displayName: cust.displayName ?? "",
        customerCode: cust.customerCode ?? "",
        customerIndex: cust.oldCustomerCode ?? "",
        nameEn: cust.nameEn ?? cust.nameHe ?? "",
        nameAr: cust.nameAr ?? "",
        phone: cust.phone ?? "",
      },
      lines,
    };
  } finally {
    paymentsPerfTimeEnd("payments.entry.transform");
  }
}

const paymentEntrySelect = {
  id: true,
  paymentCode: true,
  paymentNumber: true,
  weekCode: true,
  paymentDate: true,
  intakeDate: true,
  exchangeRate: true,
  snapshotBaseDollarRate: true,
  snapshotDollarFee: true,
  commissionPercent: true,
  amountUsd: true,
  amountIls: true,
  paymentMethod: true,
  usdPaymentMethod: true,
  ilsPaymentMethod: true,
  usdNote: true,
  ilsNote: true,
  notes: true,
  status: true,
  cancelReason: true,
  cancelledAt: true,
  customerId: true,
  customer: {
    select: {
      id: true,
      displayName: true,
      customerCode: true,
      oldCustomerCode: true,
      nameEn: true,
      nameHe: true,
      nameAr: true,
      phone: true,
      deletedAt: true,
    },
  },
  checks: {
    select: {
      id: true,
      checkNumber: true,
      dueDate: true,
      amount: true,
    },
    orderBy: [{ createdAt: "asc" as const }, { id: "asc" as const }],
  },
};

/** טוען קליטת תשלום + לקוח בשאילתה אחת */
export async function loadPaymentEntryPayload(id: string): Promise<PaymentEntryPayload | null> {
  const trimmed = id.trim();
  if (!trimmed) return null;

  paymentsPerfTimeStart("payments.entry.db");
  let row;
  try {
    row = await prisma.payment.findFirst({
      where: { id: trimmed, customerId: { not: null } },
      select: paymentEntrySelect,
    });
    if (row && !row.paymentCode && row.paymentNumber != null) {
      const primary = await prisma.payment.findFirst({
        where: {
          paymentNumber: row.paymentNumber,
          paymentCode: { not: null },
          customerId: { not: null },
        },
        select: paymentEntrySelect,
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      if (primary) row = primary;
    }
  } finally {
    paymentsPerfTimeEnd("payments.entry.db");
  }

  if (!row) return null;
  const payload = transformPaymentEntryRow(row);
  if (!payload || row.paymentNumber == null || !row.customerId) return payload;
  const siblings = await prisma.payment.findMany({
    where: {
      customerId: row.customerId,
      paymentNumber: row.paymentNumber,
      orderId: { not: null },
      status: row.status === "CANCELLED" ? "CANCELLED" : { not: "CANCELLED" },
      businessType: { not: "CUSTOMER_CREDIT" },
    },
    select: {
      orderId: true,
      amountUsd: true,
      paymentMethod: true,
      usdPaymentMethod: true,
    },
  });
  payload.orderAllocations = siblings
    .filter((sibling) => sibling.orderId)
    .map((sibling) => ({
      orderId: sibling.orderId!,
      amountUsd: Number(sibling.amountUsd ?? 0),
      method: sibling.usdPaymentMethod ?? sibling.paymentMethod,
    }));
  return payload;
}
