import { prisma } from "@/lib/prisma";
import { ensureOnce } from "@/lib/ensure-tables-once";

/** טבלת ריצות מחיקת הזמנות פתוחות בסיום שבוע — מונעת הפעלה כפולה לכל שבוע ומדינה */
export async function ensureWeekOpenOrderAutoCancelTablesOnce(): Promise<void> {
  await ensureOnce("week-open-order-auto-cancel-tables", async () => {
    await prisma.$executeRaw`
      CREATE TABLE IF NOT EXISTS "WeekOpenOrderLifecycleRun" (
        "closedWeekCode" TEXT NOT NULL,
        "countryCode" TEXT NOT NULL,
        "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "completedAt" TIMESTAMP(3),
        "cancelledCount" INTEGER NOT NULL DEFAULT 0,
        "deletedCount" INTEGER NOT NULL DEFAULT 0,
        "reviewCount" INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY ("closedWeekCode", "countryCode")
      )
    `;
    await prisma.$executeRaw`
      ALTER TABLE "WeekOpenOrderLifecycleRun"
      ADD COLUMN IF NOT EXISTS "deletedCount" INTEGER NOT NULL DEFAULT 0
    `;
  });
}
