import type { Prisma } from "@prisma/client";
import { OS } from "@/lib/order-status-slugs";
import type { WorkCountryCode } from "@/lib/work-country";

/** סף הקצאה זהה לשמירת קליטת תשלום — הזמנה עם סכום קטן מזה לא נחשבת מוקצית */
export const PAYMENT_ALLOCATION_STATUS_EPS = 0.02;

export function allocatedOrderIdsFromPaymentEntries(
  entries: ReadonlyArray<readonly [string, number]>,
  eps = PAYMENT_ALLOCATION_STATUS_EPS,
): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const [rawId, amount] of entries) {
    const id = rawId.trim();
    if (!id || seen.has(id) || !(Number(amount) > eps)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

/** רק סטטוס תפעולי "פתוחה" עובר ל"בוצע". יתרת חוב וסטטוס תשלום נשארים נפרדים. */
export function shouldCompleteOpenOrderOnPaymentAllocation(status: string | null | undefined): boolean {
  return (status ?? "").trim() === OS.OPEN;
}

export async function completeAllocatedOpenOrdersInTx(
  tx: Prisma.TransactionClient,
  input: {
    orderIds: readonly string[];
    customerId: string;
    workCountry: WorkCountryCode;
  },
): Promise<number> {
  const orderIds = [...new Set(input.orderIds.map((id) => id.trim()).filter(Boolean))];
  if (orderIds.length === 0) return 0;

  const result = await tx.order.updateMany({
    where: {
      id: { in: orderIds },
      customerId: input.customerId,
      countryCode: input.workCountry,
      deletedAt: null,
      status: OS.OPEN,
      isCompleted: false,
    },
    data: { status: OS.COMPLETED },
  });
  return result.count;
}
