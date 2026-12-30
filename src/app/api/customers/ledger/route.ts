import { NextResponse } from "next/server";
import { getSessionPayload } from "@/lib/admin-auth";
import { loadCustomerLedgerPayload } from "@/lib/customer-ledger-load";
import type { CustomerLedgerDateSort, CustomerLedgerQuickFilter } from "@/lib/customer-ledger-display";

export const runtime = "nodejs";

const VIEW_KEYS = ["view_customer_card", "view_customers", "create_orders", "edit_orders"] as const;

function sessionCanViewCustomerCard(session: { role: string; perms?: string[] }): boolean {
  if (session.role === "ADMIN") return true;
  const perms = session.perms ?? [];
  return VIEW_KEYS.some((k) => perms.includes(k));
}

function asFilter(value: string | null): CustomerLedgerQuickFilter {
  return value === "payments" || value === "orders" || value === "cancelled" ? value : "all";
}

function asSort(value: string | null): CustomerLedgerDateSort {
  return value === "new_old" ? "new_old" : "old_new";
}

export async function GET(req: Request) {
  try {
    const session = await getSessionPayload();
    if (!session || (session.role !== "ADMIN" && session.role !== "EMPLOYEE")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!sessionCanViewCustomerCard(session)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const url = new URL(req.url);
    const customerId = url.searchParams.get("customerId")?.trim() ?? "";
    if (!customerId) return NextResponse.json(null);

    const limitRaw = url.searchParams.get("limit");
    const ledger = await loadCustomerLedgerPayload({
      customerId,
      fromYmd: url.searchParams.get("fromYmd"),
      toYmd: url.searchParams.get("toYmd"),
      sourceCountry: url.searchParams.get("sourceCountry"),
      quickFilter: asFilter(url.searchParams.get("quickFilter")),
      dateSort: asSort(url.searchParams.get("dateSort")),
      offset: Number(url.searchParams.get("offset") ?? 0) || 0,
      limit: limitRaw == null || limitRaw === "" ? 50 : Number(limitRaw),
      allRows: url.searchParams.get("allRows") === "1",
      rebuild: url.searchParams.get("rebuild") !== "0",
    });
    return NextResponse.json(ledger);
  } catch (error) {
    const message = error instanceof Error ? error.message : "טעינת כרטסת נכשלה";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
