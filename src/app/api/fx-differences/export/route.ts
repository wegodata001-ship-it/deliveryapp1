import { NextResponse } from "next/server";
import { loadFxDifferenceReportAction } from "@/app/admin/fx-differences/actions";
import { fxDifferenceReportPdfHtml, fxDifferenceReportSheet, type FxDifferenceReportFilters } from "@/lib/fx-difference-report";
import { renderHtmlToPdf } from "@/lib/pdf/browser";

export const runtime = "nodejs";

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export async function POST(req: Request): Promise<Response> {
  try {
    const body = await req.json().catch(() => null);
    if (!isRecord(body)) return NextResponse.json({ ok: false, error: "בקשה לא תקינה" }, { status: 400 });
    const filters: FxDifferenceReportFilters = {
      weekFrom: text(body.weekFrom),
      weekTo: text(body.weekTo),
      dateFrom: text(body.dateFrom),
      dateTo: text(body.dateTo),
      customerId: text(body.customerId),
      paymentQuery: text(body.paymentQuery),
      orderQuery: text(body.orderQuery),
      purchaseQuery: text(body.purchaseQuery),
      workCountry: text(body.workCountry),
    };
    const loaded = await loadFxDifferenceReportAction(filters);
    if (!loaded.ok) return NextResponse.json({ ok: false, error: loaded.error }, { status: 400 });
    if (!loaded.data.canExport) return NextResponse.json({ ok: false, error: "אין הרשאת ייצוא" }, { status: 403 });

    const kind = body.kind === "pdf" ? "pdf" : "excel";
    const stamp = [filters.weekFrom, filters.weekTo, filters.dateFrom, filters.dateTo].filter(Boolean).join("-") || "all";
    const filename = `fx-differences-${stamp}`;
    if (kind === "excel") {
      const XLSX = await import("xlsx");
      const sheet = XLSX.utils.aoa_to_sheet(
        fxDifferenceReportSheet(loaded.data.rows, loaded.data.summary, filters, loaded.data.missing),
      );
      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book, sheet, "הפרשי שער");
      const bytes = XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer;
      return new Response(new Blob([new Uint8Array(bytes)]), {
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${filename}.xlsx"`,
          "Cache-Control": "no-store",
        },
      });
    }

    const pdf = await renderHtmlToPdf(
      fxDifferenceReportPdfHtml(loaded.data.rows, loaded.data.summary, filters, loaded.data.missing),
    );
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
    console.error("[fx-differences-export]", error);
    return NextResponse.json({ ok: false, error: "הייצוא נכשל" }, { status: 500 });
  }
}
