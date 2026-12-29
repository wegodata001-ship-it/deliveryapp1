import { gzipSync } from "node:zlib";
import { NextResponse } from "next/server";
import { getSessionPayload } from "@/lib/admin-auth";
import { loadPaymentIntakeCustomerSnapshot } from "@/lib/payment-intake-load";
import { compactPaymentIntakeOrders } from "@/lib/payment-intake-snapshot-compact";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const session = await getSessionPayload();
  if (!session || (session.role !== "ADMIN" && session.role !== "EMPLOYEE")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const customerId = (searchParams.get("customerId") ?? "").trim();
  const week = searchParams.get("week")?.trim() || null;
  const country = searchParams.get("country")?.trim() || null;
  if (!customerId) return NextResponse.json({ error: "Missing customerId" }, { status: 400 });

  try {
    const res = await loadPaymentIntakeCustomerSnapshot({
      customerId,
      weekCodeForOpenBalances: week,
      paymentWorkCountryRaw: country,
    });
    if (!res.ok) return NextResponse.json({ error: res.error }, { status: 404 });
    const payload = { ...res, orders: compactPaymentIntakeOrders(res.orders) };
    const body = gzipSync(JSON.stringify(payload), { level: 1 });
    return new NextResponse(body, {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Encoding": "gzip",
        "Cache-Control": "no-store",
        Vary: "Accept-Encoding",
      },
    });
  } catch (err) {
    console.error("[payment-intake/snapshot]", err);
    const message = err instanceof Error ? err.message : "טעינת נתוני לקוח נכשלה";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
