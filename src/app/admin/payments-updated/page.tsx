import { requireRoutePermission } from "@/lib/route-access";
import { isAdminUser } from "@/lib/admin-auth";
import { ensureDefaultFinancialSettings, serializeFinancialSettings } from "@/lib/financial-settings";
import { PaymentsUpdatedClient } from "@/app/admin/payments-updated/PaymentsUpdatedClient";

export default async function PaymentsUpdatedPage() {
  const [me, finRow] = await Promise.all([
    requireRoutePermission(["receive_payments"]),
    ensureDefaultFinancialSettings(),
  ]);
  const financial = serializeFinancialSettings(finRow);
  return <PaymentsUpdatedClient financial={financial} viewerIsAdmin={isAdminUser(me)} />;
}

