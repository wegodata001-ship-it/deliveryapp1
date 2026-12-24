import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/admin-auth";
import { loadSimpleCashFlowRangeAction } from "@/app/admin/cash-flow/simple-cash-flow-action";
import { simpleCashFlowPdfHtml, simpleCashFlowSheet } from "@/lib/flow-control/simple-cash-flow-report";
import { renderHtmlToPdf } from "@/lib/pdf/browser";

export const runtime = "nodejs";

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export async function POST(req: Request): Promise<Response> {
  try {
    await requireAuth();
    const body = await req.json().catch(() => null);
    if (!isRecord(body) || typeof body.from !== "string" || typeof body.to !== "string") {
      return NextResponse.json({ ok: false, error: "טווח לא תקין" }, { status: 400 });
    }
    const kind = body.kind === "pdf" ? "pdf" : "excel";
    const loaded = await loadSimpleCashFlowRangeAction(
      body.from,
      body.to,
      typeof body.workCountry === "string" ? body.workCountry : null,
    );
    if (!loaded.ok) return NextResponse.json({ ok: false, error: loaded.error }, { status: 400 });

    const { workEnvironmentLabelHe } = await import("@/lib/work-country");
    const countryLabel = workEnvironmentLabelHe(typeof body.workCountry === "string" ? body.workCountry : null);
    const filename = `cash-flow-${loaded.data.from}-${loaded.data.to}`;
    if (kind === "excel") {
      const XLSX = await import("xlsx");
      const sheet = XLSX.utils.aoa_to_sheet(simpleCashFlowSheet(loaded.data, countryLabel));
      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book, sheet, "תזרים");
      const bytes = XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer;
      return new Response(new Blob([new Uint8Array(bytes)]), {
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${filename}.xlsx"`,
          "Cache-Control": "no-store",
        },
      });
    }

    const pdf = await renderHtmlToPdf(simpleCashFlowPdfHtml(loaded.data, countryLabel));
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
    console.error("[simple-cash-flow-export]", error);
    return NextResponse.json({ ok: false, error: "הייצוא נכשל" }, { status: 500 });
  }
}
