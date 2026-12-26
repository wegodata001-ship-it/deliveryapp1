import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { searchCustomersPrisma } from "@/lib/customer-search-prisma";
import { perfError } from "@/lib/perf-log";
import { searchPerfLog, searchPerfTimeEnd, searchPerfTimeStart } from "@/lib/search-fast-perf";
import { adminSessionCookieName, verifySessionToken } from "@/lib/session";
import type { CustomerSearchRow } from "@/app/admin/capture/actions";

const SEARCH_FAST_CACHE_TTL_MS = 15_000;
const searchFastCache = new Map<string, { expires: number; rows: CustomerSearchRow[] }>();

function readSearchFastCache(key: string): CustomerSearchRow[] | null {
  const hit = searchFastCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expires) {
    searchFastCache.delete(key);
    return null;
  }
  return hit.rows;
}

function writeSearchFastCache(key: string, rows: CustomerSearchRow[]): void {
  searchFastCache.set(key, { expires: Date.now() + SEARCH_FAST_CACHE_TTL_MS, rows });
}

/** Node runtime — ללא middleware (/api לא ב-matcher). */
export const runtime = "nodejs";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const q = (url.searchParams.get("q") ?? "").trim();
  const exactOnly = url.searchParams.get("exact") === "1";

  searchPerfTimeStart("searchFast.total");

  try {
    searchPerfTimeStart("searchFast.auth");
    const token = (await cookies()).get(adminSessionCookieName)?.value;
    const session = token ? await verifySessionToken(token) : null;
    searchPerfTimeEnd("searchFast.auth");

    if (!session || (session.role !== "ADMIN" && session.role !== "EMPLOYEE")) {
      searchPerfLog({ q, exactOnly, status: 401, auth: "denied" });
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    searchPerfTimeStart("searchFast.db");
    const country = (url.searchParams.get("country") ?? "").trim() || null;
    const cacheKey = `${country ?? ""}|${exactOnly ? "e" : "s"}|${q.toLowerCase()}`;
    const cached = readSearchFastCache(cacheKey);
    const rows =
      cached ??
      (await searchCustomersPrisma(q, {
        limit: exactOnly ? 1 : 20,
        exactOnly,
        workCountry: country,
        liveBalance: false,
      }));
    if (!cached) writeSearchFastCache(cacheKey, rows);
    searchPerfTimeEnd("searchFast.db");

    searchPerfTimeStart("searchFast.response");
    const body = exactOnly ? rows[0] ?? null : rows;
    const res = NextResponse.json(body);
    searchPerfTimeEnd("searchFast.response");

    searchPerfLog({
      q,
      exactOnly,
      status: 200,
      hitCount: exactOnly ? (rows[0] ? 1 : 0) : rows.length,
      middleware: false,
      hint: "Slow total with fast db → dev compile, cold start, or client queue — check Network waiting (TTFB)",
    });

    return res;
  } catch (error) {
    perfError("api.customers.search-fast.GET.failed", error);
    searchPerfLog({ q, exactOnly, status: 500, error: error instanceof Error ? error.message : String(error) });
    return NextResponse.json({ error: "טעינת לקוחות נכשלה" }, { status: 500 });
  } finally {
    searchPerfTimeEnd("searchFast.total");
  }
}
