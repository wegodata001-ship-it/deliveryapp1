import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { revalidateAllKpiCaches } from "@/lib/kpi-cache-revalidate";
import { invalidateFlowWeekLoadCache } from "@/lib/flow-control/flow-week-load-cache";
import { invalidateOrdersListDataCache } from "@/lib/orders-list-data";
import { invalidateCollectibleRemainingCache } from "@/lib/orders-list-collectible-remaining";

/** לא חוסם תשובת שמירת תשלום — רץ אחרי שליחת התגובה ללקוח */
export function scheduleRevalidateAfterPaymentSave(): void {
  invalidateCollectibleRemainingCache();
  const run = () => {
    revalidateAllKpiCaches();
    invalidateFlowWeekLoadCache();
    invalidateOrdersListDataCache();
    revalidatePath("/admin/orders");
    revalidatePath("/admin/balances");
    revalidatePath("/admin/source-tables/payments");
    revalidatePath("/admin/cash-control");
    revalidatePath("/admin/cash-flow");
  };
  try {
    after(run);
  } catch {
    run();
  }
}
