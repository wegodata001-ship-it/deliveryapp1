import { requireRoutePermission } from "@/lib/route-access";
import { CashControlClient } from "@/components/admin/CashControlDailyClient";
import { ACTIVE_WORK_WEEK_CODE } from "@/lib/active-work-week";
import { isAdminUser } from "@/lib/admin-auth";
import { cashControlWeekFromSearch } from "@/lib/cash-week-nav-options";

export const dynamic = "force-dynamic";

export default async function CashControlPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [me, sp] = await Promise.all([requireRoutePermission(["view_payment_control"]), searchParams]);
  return (
    <CashControlClient
      isAdmin={isAdminUser(me)}
      initialWeek={cashControlWeekFromSearch(sp.week, ACTIVE_WORK_WEEK_CODE)}
      currentUserId={me.id}
      currentUserName={me.fullName?.trim() || me.email || ""}
    />
  );
}
