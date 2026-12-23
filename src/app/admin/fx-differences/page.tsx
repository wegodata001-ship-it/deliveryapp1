import { requireRoutePermission } from "@/lib/route-access";
import { ACTIVE_WORK_WEEK_CODE } from "@/lib/active-work-week";
import { getAhWeekRange } from "@/lib/weeks/ah-week";
import {
  listFxDifferenceCustomersAction,
  loadFxDifferenceReportAction,
} from "@/app/admin/fx-differences/actions";
import { FxDifferencesClient } from "@/components/admin/fx-differences/FxDifferencesClient";

export const dynamic = "force-dynamic";

export default async function FxDifferencesPage() {
  await requireRoutePermission(["cashflow.view", "view_payment_control"]);
  const week = ACTIVE_WORK_WEEK_CODE;
  const range = getAhWeekRange(week);
  const filters = {
    weekFrom: week,
    weekTo: week,
    dateFrom: range?.from ?? "",
    dateTo: range?.to ?? "",
    customerId: "",
  };
  const [loaded, customers] = await Promise.all([
    loadFxDifferenceReportAction(filters),
    listFxDifferenceCustomersAction(),
  ]);
  return (
    <FxDifferencesClient
      initialWeek={week}
      initialFilters={filters}
      initialReport={loaded.ok ? loaded.data : null}
      initialError={loaded.ok ? "" : loaded.error}
      customers={customers}
    />
  );
}
