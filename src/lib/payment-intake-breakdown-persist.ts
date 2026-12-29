import { Prisma } from "@prisma/client";
import type { MethodBalanceRow } from "@/lib/payment-method-matching-engine";

type BreakdownPersistTx = Pick<Prisma.TransactionClient, "orderPaymentBreakdown" | "$executeRaw">;

const EPS = 0.0001;
const UPDATE_CHUNK = 250;

export type MatchingBreakdownCurrentRow = {
  id: string;
  orderId: string;
  paymentMethod: string;
  currency: string;
  paidAmount: Prisma.Decimal | number | null;
  remainingAmount: Prisma.Decimal | number | null;
};

function money(value: Prisma.Decimal | number | null | undefined): number {
  const n = Number(value?.toString?.() ?? value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function lineKey(orderId: string, method: string, currency: string): string {
  const cur = currency.trim().toUpperCase() === "ILS" ? "ILS" : "USD";
  return `${orderId}::${method}::${cur}`;
}

function nearlyEqual(a: number, b: number): boolean {
  return Math.abs(a - b) <= EPS;
}

export function matchingBalancesNeedingPersist(
  before: Array<{
    orderId: string;
    paymentMethod: string;
    currency: string;
    paidAmount: Prisma.Decimal | number | null;
    remainingAmount: Prisma.Decimal | number | null;
    amount?: Prisma.Decimal | number | null;
  }>,
  after: MethodBalanceRow[],
): MethodBalanceRow[] {
  const previous = new Map(
    before.map((row) => {
      const planned = Math.max(0, money(row.amount));
      const paid = Math.max(0, money(row.paidAmount));
      const remaining =
        row.remainingAmount != null ? Math.max(0, money(row.remainingAmount)) : Math.max(0, planned - paid);
      return [lineKey(row.orderId, row.paymentMethod, row.currency), { paid, remaining }] as const;
    }),
  );
  return after.filter((bal) => {
    const planned = Math.max(0, Number(bal.planned) || 0);
    const paid = Math.min(planned, Math.max(0, Number(bal.paid) || 0));
    const remaining = Math.max(0, planned - paid);
    const prev = previous.get(lineKey(bal.orderId, bal.method, bal.currency));
    if (!prev) return true;
    return !nearlyEqual(prev.paid, paid) || !nearlyEqual(prev.remaining, remaining);
  });
}

/**
 * Persist matching-engine method balances without rewriting unchanged rows.
 * Resolves current breakdown IDs so auto-adjust recreates still match.
 */
export async function persistMatchingBreakdownBalancesInTx(
  tx: BreakdownPersistTx,
  balances: MethodBalanceRow[],
  currentRows?: MatchingBreakdownCurrentRow[],
): Promise<{ updated: number; created: number; skipped: number }> {
  if (balances.length === 0) return { updated: 0, created: 0, skipped: 0 };

  const orderIds = [...new Set(balances.map((row) => row.orderId).filter(Boolean))];
  const current =
    currentRows ??
    (await tx.orderPaymentBreakdown.findMany({
      where: { orderId: { in: orderIds } },
      select: {
        id: true,
        orderId: true,
        paymentMethod: true,
        currency: true,
        paidAmount: true,
        remainingAmount: true,
      },
    }));
  const currentByKey = new Map(current.map((row) => [lineKey(row.orderId, row.paymentMethod, row.currency), row]));

  const updates: Array<{ id: string; paid: number; remaining: number }> = [];
  const creates: Array<{
    orderId: string;
    paymentMethod: string;
    amount: Prisma.Decimal;
    currency: string;
    paidAmount: Prisma.Decimal;
    remainingAmount: Prisma.Decimal;
  }> = [];
  let skipped = 0;

  for (const bal of balances) {
    const planned = Math.max(0, Number(bal.planned) || 0);
    const paid = Math.min(planned, Math.max(0, Number(bal.paid) || 0));
    const remaining = Math.max(0, planned - paid);
    const currency = bal.currency === "ILS" ? "ILS" : "USD";
    const existing = currentByKey.get(lineKey(bal.orderId, bal.method, currency));
    if (!existing) {
      creates.push({
        orderId: bal.orderId,
        paymentMethod: bal.method,
        amount: new Prisma.Decimal(planned.toFixed(4)),
        currency,
        paidAmount: new Prisma.Decimal(paid.toFixed(4)),
        remainingAmount: new Prisma.Decimal(remaining.toFixed(4)),
      });
      continue;
    }
    if (nearlyEqual(money(existing.paidAmount), paid) && nearlyEqual(money(existing.remainingAmount), remaining)) {
      skipped += 1;
      continue;
    }
    updates.push({ id: existing.id, paid, remaining });
  }

  for (let i = 0; i < updates.length; i += UPDATE_CHUNK) {
    const chunk = updates.slice(i, i + UPDATE_CHUNK);
    const values = Prisma.join(
      chunk.map(
        (row) =>
          Prisma.sql`(${row.id}, ${new Prisma.Decimal(row.paid.toFixed(4))}, ${new Prisma.Decimal(row.remaining.toFixed(4))})`,
      ),
    );
    await tx.$executeRaw`
      UPDATE "OrderPaymentBreakdown" AS b
      SET "paidUsd" = v.paid,
          "remainingUsd" = v.remaining,
          "updatedAt" = CURRENT_TIMESTAMP
      FROM (VALUES ${values}) AS v(id, paid, remaining)
      WHERE b.id = v.id
    `;
  }

  if (creates.length > 0) {
    await tx.orderPaymentBreakdown.createMany({ data: creates });
  }

  return { updated: updates.length, created: creates.length, skipped };
}
