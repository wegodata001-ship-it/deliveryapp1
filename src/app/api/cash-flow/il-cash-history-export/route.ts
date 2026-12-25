import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/admin-auth";
import { loadIlCashHistoryAction } from "@/app/admin/cash-flow/il-cash-history-action";
import {
  ilCashHistoryPdfHtml,
  ilCashHistorySheet,
  type IlCashCurrency,
  type IlCashHistoryFilters,
} from "@/lib/flow-control/il-cash-history";
import { renderHtmlToPdf } from "@/lib/pdf/browser";

export const runtime = "nodejs";

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export async function POST(req: Request): Promise<Response> {
  try {
    await requireAuth();
    const body = await req.json().catch(() => null);
    if (!isRecord(body)) return NextResponse.json({ ok: false, error: "בקשה לא תקינה" }, { status: 400 });
    const currency: IlCashCurrency = body.currency === "ILS" ? "ILS" : "USD";
    const filters: IlCashHistoryFilters = {
      year: typeof body.year === "number" ? body.year : null,
      fromWeek: typeof body.fromWeek === "string" ? body.fromWeek : null,
      toWeek: typeof body.toWeek === "string" ? body.toWeek : null,
      fromDate: typeof body.fromDate === "string" ? body.fromDate : null,
      toDate: typeof body.toDate === "string" ? body.toDate : null,
      movementType: typeof body.movementType === "string" ? body.movementType : null,
      reference: typeof body.reference === "string" ? body.reference : null,
    };
    const loaded = await loadIlCashHistoryAction(
      typeof body.workCountry === "string" ? body.workCountry : null,
      currency,
      filters,
    );
    if (!loaded.ok) return NextResponse.json({ ok: false, error: loaded.error }, { status: 400 });
    const filename = `il-cash-${currency}-${loaded.data.countryCode}`;
    if (body.kind !== "pdf") {
      const XLSX = await import("xlsx");
      const sheet = XLSX.utils.aoa_to_sheet(ilCashHistorySheet(loaded.data));
      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book, sheet, "IL");
      const bytes = XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer;
      return new Response(new Blob([new Uint8Array(bytes)]), {
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${filename}.xlsx"`,
          "Cache-Control": "no-store",
        },
      });
    }
    const pdf = await renderHtmlToPdf(ilCashHistoryPdfHtml(loaded.data));
    if (!pdf) return NextResponse.json({ ok: false, error: "יצירת PDF נכשלה" }, { status: 500 });
    const pdfBytes = new Uint8Array(pdf.byteLength);
    pdfBytes.set(pdf);
    return new Response(pdfBytes, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("[il-cash-history-export]", error);
    return NextResponse.json({ ok: false, error: "הייצוא נכשל" }, { status: 500 });
  }
}
