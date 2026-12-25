import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/admin-auth";
import { loadTurkeyTransferHistoryAction } from "@/app/admin/cash-flow/turkey-transfer-history-action";
import {
  turkeyTransferHistoryPdfHtml,
  turkeyTransferHistorySheet,
  type TurkeyHistoryFilters,
} from "@/lib/flow-control/turkey-transfer-history";
import { renderHtmlToPdf } from "@/lib/pdf/browser";

export const runtime = "nodejs";

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function filtersFromBody(body: Record<string, unknown>): TurkeyHistoryFilters {
  return {
    year: typeof body.year === "number" ? body.year : null,
    fromWeek: typeof body.fromWeek === "string" ? body.fromWeek : null,
    toWeek: typeof body.toWeek === "string" ? body.toWeek : null,
    fromDate: typeof body.fromDate === "string" ? body.fromDate : null,
    toDate: typeof body.toDate === "string" ? body.toDate : null,
    source: body.source === "IL" || body.source === "PS" || body.source === "ALL" ? body.source : "ALL",
  };
}

export async function POST(req: Request): Promise<Response> {
  try {
    await requireAuth();
    const body = await req.json().catch(() => null);
    if (!isRecord(body)) {
      return NextResponse.json({ ok: false, error: "בקשה לא תקינה" }, { status: 400 });
    }
    const kind = body.kind === "pdf" ? "pdf" : "excel";
    const loaded = await loadTurkeyTransferHistoryAction(
      typeof body.workCountry === "string" ? body.workCountry : null,
      filtersFromBody(body),
    );
    if (!loaded.ok) return NextResponse.json({ ok: false, error: loaded.error }, { status: 400 });

    const filename = `turkey-transfers-${loaded.data.countryCode}`;
    if (kind === "excel") {
      const XLSX = await import("xlsx");
      const sheet = XLSX.utils.aoa_to_sheet(turkeyTransferHistorySheet(loaded.data));
      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book, sheet, "העברות");
      const bytes = XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer;
      return new Response(new Blob([new Uint8Array(bytes)]), {
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${filename}.xlsx"`,
          "Cache-Control": "no-store",
        },
      });
    }

    const pdf = await renderHtmlToPdf(turkeyTransferHistoryPdfHtml(loaded.data));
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
    console.error("[turkey-transfer-history-export]", error);
    return NextResponse.json({ ok: false, error: "הייצוא נכשל" }, { status: 500 });
  }
}
