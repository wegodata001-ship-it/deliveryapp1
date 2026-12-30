import { Suspense } from "react";
import { AdminSidebar } from "@/components/admin/AdminSidebar";
import { AdminSidebarWithBadges } from "@/components/admin/AdminSidebarWithBadges";
import { AdminChrome } from "@/components/admin/AdminChrome";
import { AdminWindowProvider } from "@/components/admin/AdminWindowProvider";
import { AdminNavShell } from "@/components/admin/AdminNavShell";
import { filterSidebarGroups, filterSidebarHome } from "@/lib/sidebar-nav";
import { isAdminUser, requireAuth, userHasAnyPermission } from "@/lib/admin-auth";
import { INVOICE_CANCEL_APPROVE_PERMISSION } from "@/lib/invoice-cancel-approve";
import {
  canCreateCashExpense as userCanCreateCashExpense,
  canManageAllCashExpenses as userCanManageAllCashExpenses,
} from "@/app/admin/cash-expenses/rbac";
import { getLayoutFinancialSettings } from "@/lib/admin-layout-cache";
import type { AdminRouteMode } from "@/lib/admin-route-mode";
import { getLoginTraceFromCookies } from "@/lib/login-trace-server";
import { loginTraceMark, loginTraceTimed } from "@/lib/login-trace";
import { logAdminLoadDiagnostics, runAdminLoadSafe } from "@/lib/admin-load-safe";
import {
  adminLayoutPerfEnd,
  adminLayoutPerfLog,
  adminLayoutPerfRun,
  adminLayoutPerfStart,
} from "@/lib/admin-layout-perf";
import { withPerfTimer } from "@/lib/perf-log";

type Props = {
  mode: AdminRouteMode;
  children: React.ReactNode;
};

/** Shared admin shell — light mode skips sidebar badge queries. Financial settings stay loaded for the rate display. */
export async function AdminShellLayout({ mode, children }: Props) {
  const trace = await getLoginTraceFromCookies();

  const render = async () => {
    adminLayoutPerfStart("layout.total");
    try {
      await logAdminLoadDiagnostics("AdminShellLayout.start");

      void import("@/lib/week-open-order-auto-cancel")
        .then(({ ensureWeekOpenOrderAutoCancel }) => ensureWeekOpenOrderAutoCancel())
        .catch((err) => {
          console.error("[week-open-order-auto-cancel] admin layout failed", err);
        });

      await adminLayoutPerfRun("layout.counts", async () => {
        adminLayoutPerfLog("layout.counts skipped — no global table counts on shell");
      });

      const user = await adminLayoutPerfRun("layout.auth", () => requireAuth());
      const isAdmin = isAdminUser(user);
      const showApprovalBadges =
        isAdmin || userHasAnyPermission(user, [INVOICE_CANCEL_APPROVE_PERMISSION]);
      const groups = filterSidebarGroups(isAdmin, user.permissionKeys);
      const homeItem = filterSidebarHome(isAdmin, user.permissionKeys);
      const isLight = mode === "light";

      if (trace) {
        loginTraceMark(trace, "7.adminLayout", { mode, isLight });
      }

      adminLayoutPerfLog("shell", { mode, isLight, isAdmin });

      const financial = await adminLayoutPerfRun("layout.financial", () => getLayoutFinancialSettings());

      adminLayoutPerfStart("layout.render");
      const sidebar = isLight ? (
        <AdminSidebar groups={groups} homeItem={homeItem} />
      ) : (
        <Suspense fallback={<AdminSidebar groups={groups} homeItem={homeItem} />}>
          <AdminSidebarWithBadges groups={groups} homeItem={homeItem} showPendingBadge={showApprovalBadges} />
        </Suspense>
      );

      const canManageFinancial = userHasAnyPermission(user, ["manage_settings"]);
      const canCreateCashExpense = userCanCreateCashExpense(user);
      const canManageAllCashExpenses = userCanManageAllCashExpenses(user);

      const tree = (
        <AdminWindowProvider>
          <AdminNavShell
            financial={financial}
            canManageFinancial={canManageFinancial}
            canCreateCashExpense={canCreateCashExpense}
            sidebar={sidebar}
            main={
              <AdminChrome
                displayName={user.fullName}
                roleLabel={isAdmin ? "מנהל מערכת" : "עובד"}
                financial={financial}
                canManageFinancial={canManageFinancial}
                canReceivePayments={userHasAnyPermission(user, ["receive_payments"])}
                canCreateOrders={userHasAnyPermission(user, ["create_orders"])}
                canEditOrders={userHasAnyPermission(user, ["edit_orders"])}
                canViewCustomerCard={userHasAnyPermission(user, ["view_customer_card"])}
                canCreateCustomer={userHasAnyPermission(user, ["create_orders"])}
                canCreateCashExpense={canCreateCashExpense}
                canManageAllCashExpenses={canManageAllCashExpenses}
                currentUserId={user.id}
                viewerIsAdmin={isAdmin}
              >
                {children}
              </AdminChrome>
            }
          />
        </AdminWindowProvider>
      );
      adminLayoutPerfEnd("layout.render");

      return tree;
    } finally {
      adminLayoutPerfEnd("layout.total");
    }
  };

  const run = () => runAdminLoadSafe(`AdminShellLayout.${mode}`, render);

  if (trace) {
    return loginTraceTimed(trace.traceId, "adminLayout", () =>
      withPerfTimer(`adminDomain.layout.${mode}`, run),
    );
  }
  return withPerfTimer(`adminDomain.layout.${mode}`, run);
}
