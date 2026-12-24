import { NextResponse } from "next/server";
import { getSessionPayload } from "@/lib/admin-auth";
import { COUNTRY_SCOPE_REQUIRED_ERROR, requireExplicitCountryScope } from "@/lib/country-data-scope";
import { perfError, withPerfTimer } from "@/lib/perf-log";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

export type CustomerBalancePayload = {
  balanceUsdDisplay: string;
  balanceUsdNegative: boolean;
  openDebtUsd: number;
  customerCreditUsd: number;
  feeBalanceUsd: number;
  financialStatus: "DEBT" | "BALANCED" | "CREDIT";
};

export async function GET(req: Request) {
  return withPerfTimer("api.customers.balance.GET", async () => {
    try {
      const session = await getSessionPayload();
      if (!session || (session.role !== "ADMIN" && session.role !== "EMPLOYEE")) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      }

      const { searchParams } = new URL(req.url);
      const id = (searchParams.get("id") ?? "").trim();
      if (!id) return NextResponse.json(null);

      const country = searchParams.get("country");
      let scopedCountry;
      try {
        scopedCountry = requireExplicitCountryScope(country).workCountry;
      } catch {
        return NextResponse.json({ error: COUNTRY_SCOPE_REQUIRED_ERROR }, { status: 400 });
      }
      const customer = await prisma.customer.findFirst({
        where: { id, deletedAt: null, countryCode: scopedCountry },
        select: { id: true },
      });
      if (!customer) return NextResponse.json(null);
      const { getCustomerAccountBalances, financialStateFromAccounts } = await import(
        "@/lib/customer-account-balances"
      );
      const { currentCustomerFinancialScopeForWorkCountry } = await import("@/lib/customer-financial-scope");
      const accounts = await getCustomerAccountBalances(id, currentCustomerFinancialScopeForWorkCountry(scopedCountry));
      const state = financialStateFromAccounts(accounts);

      const payload: CustomerBalancePayload = {
        balanceUsdDisplay: state.displaySignedUsd.toLocaleString("en-US", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        }),
        balanceUsdNegative: state.financialStatus === "CREDIT",
        openDebtUsd: state.openDebtUsd,
        customerCreditUsd: state.customerCreditUsd,
        feeBalanceUsd: state.feeBalanceUsd,
        financialStatus: state.financialStatus,
      };
      return NextResponse.json(payload);
    } catch (error) {
      perfError("api.customers.balance.GET.failed", error);
      return NextResponse.json({ error: "טעינת יתרה נכשלה" }, { status: 500 });
    }
  });
}
