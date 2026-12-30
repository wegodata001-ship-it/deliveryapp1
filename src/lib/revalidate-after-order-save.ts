import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { invalidateOrdersListDataCache } from "@/lib/orders-list-data";
import {
  openDebtScopeForWorkCountry,
  refreshCustomerBalanceSnapshotFromSsot,
} from "@/lib/customer-open-debt";
import { requireExplicitCountryScope } from "@/lib/country-data-scope";

/**
 * Next.js מסיים את תשובת Route Handler רק אחרי revalidatePath.
 * לכן רענון המסכים ורענון snapshot רצים אחרי שליחת התשובה ללקוח.
 */
export function scheduleAfterOrderCaptureSave(opts: {
  customerId: string;
  sourceCountry: string;
}): void {
  invalidateOrdersListDataCache();
  const customerId = opts.customerId.trim();
  const scope = requireExplicitCountryScope(opts.sourceCountry);

  const run = () => {
    revalidatePath("/admin/orders");
    revalidatePath("/admin/balances");
    if (!customerId) return;
    void refreshCustomerBalanceSnapshotFromSsot(
      customerId,
      openDebtScopeForWorkCountry(scope.workCountry),
    ).catch(() => {
      /* snapshot best-effort */
    });
  };

  try {
    after(run);
  } catch {
    setTimeout(run, 0);
  }
}
