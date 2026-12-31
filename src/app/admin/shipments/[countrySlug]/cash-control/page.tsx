import { requireRoutePermission } from "@/lib/route-access";
import { isAdminUser } from "@/lib/admin-auth";
import { requireShipmentCountryFromSlug } from "@/lib/shipment-country-scope";
import { CashControlClient } from "@/components/admin/CashControlDailyClient";
import { ACTIVE_WORK_WEEK_CODE } from "@/lib/active-work-week";
import { cashControlWeekFromSearch } from "@/lib/cash-week-nav-options";

export const dynamic = "force-dynamic";

export default async function ShipmentCashControlPage({
  params,
  searchParams,
}: {
  params: Promise<{ countrySlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requireRoutePermission(["manage_shipments", "view_shipments"]);
  const [{ countrySlug }, sp] = await Promise.all([params, searchParams]);
  const { workCountry } = requireShipmentCountryFromSlug(countrySlug);

  return (
    <CashControlClient
      mode="shipping"
      isAdmin={isAdminUser(me)}
      initialWeek={cashControlWeekFromSearch(sp.week, ACTIVE_WORK_WEEK_CODE)}
      currentUserName={me.fullName?.trim() || me.email || ""}
      shipmentWorkCountry={workCountry}
    />
  );
}
