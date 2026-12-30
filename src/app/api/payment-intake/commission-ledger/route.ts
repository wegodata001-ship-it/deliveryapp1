import { NextResponse } from "next/server";
import { getSessionPayload } from "@/lib/admin-auth";
import { buildCustomerCommissionLedger } from "@/lib/customer-commission-ledger";
import { historicalCustomerFinancialScope, toCustomerBalanceCalcScope } from "@/lib/customer-financial-scope";
import { requireExplicitCountryScope } from "@/lib/country-data-scope";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const session = await getSessionPayload();
  if (!session || (session.role !== "ADMIN" && session.role !== "EMPLOYEE")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const customerId = (searchParams.get("customerId") ?? "").trim();
  if (!customerId) return NextResponse.json({ error: "Missing customerId" }, { status: 400 });
  const toYmd = (searchParams.get("toYmd") ?? "").trim();
  const countryParam = (searchParams.get("country") ?? searchParams.get("sourceCountry") ?? "").trim();
  const customer = await prisma.customer.findFirst({
    where: { id: customerId, deletedAt: null },
    select: { countryCode: true },
  });
  try {
    const country = requireExplicitCountryScope(countryParam || customer?.countryCode);
    const scope = {
      ...(toYmd
        ? toCustomerBalanceCalcScope(
            historicalCustomerFinancialScope({ cutoffYmd: toYmd, sourceCountry: country.sourceCountry }),
          )
        : {}),
      sourceCountry: country.sourceCountry,
    };

    const ledger = await buildCustomerCommissionLedger(customerId, scope);
    return NextResponse.json(ledger);
  } catch (err) {
    const message = err instanceof Error ? err.message : "טעינת כרטסת עמלה נכשלה";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
