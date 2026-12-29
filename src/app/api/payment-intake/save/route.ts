import { NextResponse } from "next/server";
import { getSessionPayload } from "@/lib/admin-auth";
import {
  savePaymentUpdatedAction,
  type PaymentUpdatedSaveInput,
} from "@/app/admin/payments-updated/actions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const session = await getSessionPayload();
  if (!session || (session.role !== "ADMIN" && session.role !== "EMPLOYEE")) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  let form: PaymentUpdatedSaveInput;
  try {
    form = (await req.json()) as PaymentUpdatedSaveInput;
  } catch {
    return NextResponse.json({ ok: false, error: "בקשת שמירה לא תקינה" }, { status: 400 });
  }

  const result = await savePaymentUpdatedAction(form);
  return NextResponse.json(result, {
    status: 200,
    headers: { "Cache-Control": "no-store" },
  });
}
