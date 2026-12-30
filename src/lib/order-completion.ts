import type { Prisma } from "@prisma/client";
import { ensureOnce } from "@/lib/ensure-tables-once";
import { ORDER_OPERATION_COMPLETED_READONLY_ERROR } from "@/lib/order-completion-lock";
import { prisma } from "@/lib/prisma";

/**
 * עמודה תפעולית בלבד: הזמנה מוכנה שהסתיימה בפועל. לא משפיעה על יתרות/דוחות.
 * בדיקת קיום בלבד — בלי ALTER/INDEX בנתיב בקשה. DDL נועל את "Order" ב-ACCESS EXCLUSIVE
 * ועלול להיחתך ב-statement timeout (PostgreSQL 57014).
 */
export async function ensureOrderCompletionColumnOnce(): Promise<void> {
  await ensureOnce("order-is-completed-column", async () => {
    const rows = await prisma.$queryRaw<Array<{ present: boolean }>>`
      SELECT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = current_schema()
          AND table_name = 'Order'
          AND column_name = 'isCompleted'
      ) AS present
    `;
    if (!rows[0]?.present) {
      console.error("[order-completion] Order.isCompleted column is missing");
      throw new Error("ORDER_COMPLETION_COLUMN_MISSING");
    }
  });
}

/** חוסם עדכון אוטומטי או ידני של הזמנות שכבר סומנו הושלם. */
export async function assertOrdersNotOperationCompleted(
  orderIds: readonly string[],
  db: Pick<Prisma.TransactionClient, "order"> = prisma,
): Promise<void> {
  const ids = [...new Set(orderIds.map((id) => id.trim()).filter(Boolean))];
  if (ids.length === 0) return;
  const locked = await db.order.findFirst({
    where: { id: { in: ids }, deletedAt: null, isCompleted: true },
    select: { orderNumber: true },
  });
  if (locked) {
    throw new Error(
      locked.orderNumber
        ? `${ORDER_OPERATION_COMPLETED_READONLY_ERROR} (${locked.orderNumber})`
        : ORDER_OPERATION_COMPLETED_READONLY_ERROR,
    );
  }
}
