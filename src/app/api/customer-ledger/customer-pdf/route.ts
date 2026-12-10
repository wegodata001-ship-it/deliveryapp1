import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/admin-auth";
import { buildCustomerStatementPdfHtml } from "@/lib/customer-statement-pdf-html";
import { loadCustomerStatement } from "@/lib/customer-statement-load";
import {
  LEDGER_PDF_FAILED_MESSAGE,
  buildCustomerStatementPdfFilename,
  ledgerPdfContentDisposition,
} from "@/lib/customer-ledger-export";
import { formatLocalYmd } from "@/lib/work-week";
import { renderHtmlToPdf } from "@/lib/pdf/browser";

export const runtime = "nodejs";

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

async function loadHebrewFont(): Promise<string> {
  const fontPath = path.join(process.cwd(), "public", "fonts", "NotoSansHebrew-Regular.ttf");
  const bytes = await readFile(fontPath);
  return bytes.toString("base64");
}

export async function POST(req: Request): Promise<Response> {
  try {
    await requireAuth();
    const body = await req.json().catch(() => null);
    if (!isRecord(body) || typeof body.customerId !== "string") {
      return NextResponse.json({ ok: false, error: "Invalid customer statement payload" }, { status: 400 });
    }

    const loaded = await loadCustomerStatement({
      customerId: body.customerId,
      fromYmd: typeof body.fromYmd === "string" ? body.fromYmd : null,
      toYmd: typeof body.toYmd === "string" ? body.toYmd : null,
      sourceCountry: typeof body.sourceCountry === "string" ? body.sourceCountry : null,
    });
    if (!loaded) {
      return NextResponse.json({ ok: false, error: "הלקוח לא נמצא" }, { status: 404 });
    }

    const fontBase64 = await loadHebrewFont();
    const html = buildCustomerStatementPdfHtml({
      meta: { ...loaded.meta, generatedYmd: formatLocalYmd(new Date()) },
      statement: loaded.statement,
      font: { family: "Noto Sans Hebrew", mimeType: "font/ttf", base64: fontBase64 },
    });
    const pdfBytes = await renderHtmlToPdf(html);
    if (!pdfBytes) {
      return NextResponse.json({ ok: false, error: LEDGER_PDF_FAILED_MESSAGE }, { status: 500 });
    }

    const filename = buildCustomerStatementPdfFilename(loaded.meta.customerCode);
    return new Response(Buffer.from(pdfBytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": ledgerPdfContentDisposition(filename),
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("[customer-statement-pdf] failed", error);
    return NextResponse.json({ ok: false, error: LEDGER_PDF_FAILED_MESSAGE }, { status: 500 });
  }
}
