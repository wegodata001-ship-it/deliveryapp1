export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { warmPrismaConnection } = await import("@/lib/prisma");
    await warmPrismaConnection();
    try {
      const { ensureWeekOpenOrderAutoCancel, startWeekOpenOrderAutoCancelWatcher } = await import(
        "@/lib/week-open-order-auto-cancel"
      );
      await ensureWeekOpenOrderAutoCancel();
      startWeekOpenOrderAutoCancelWatcher();
    } catch (err) {
      console.error("[week-open-order-auto-cancel] startup failed", err);
    }
  }
}
