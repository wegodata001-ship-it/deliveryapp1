import { requireRoutePermission } from "@/lib/route-access";
import { ACTIVE_WORK_WEEK_CODE } from "@/lib/active-work-week";
import { fxDifferenceDefaultDateRange } from "@/lib/fx-difference-report";
import {
  listFxDifferenceCustomersAction,
  loadFxDifferenceReportAction,
} from "@/app/admin/fx-differences/actions";
import { FxDifferencesClient } from "@/components/admin/fx-differences/FxDifferencesClient";

export const dynamic = "force-dynamic";

export default async function FxDifferencesPage({
  searchParams,
}: {
  searchParams: Promise<{ country?: string }>;
}) {
  const [, sp] = await Promise.all([
    requireRoutePermission(["cashflow.view", "view_payment_control"]),
    searchParams,
  ]);
  const week = ACTIVE_WORK_WEEK_CODE;
  const range = fxDifferenceDefaultDateRange(week, week);
  const filters = {
    weekFrom: week,
    weekTo: week,
    dateFrom: range.dateFrom,
    dateTo: range.dateTo,
    customerId: "",
    paymentQuery: "",
    orderQuery: "",
    purchaseQuery: "",
    workCountry: sp.country ?? "",
  };
  const [loaded, customers] = await Promise.all([
    loadFxDifferenceReportAction(filters),
    listFxDifferenceCustomersAction(sp.country),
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
