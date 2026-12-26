const REPORTS_DASHBOARD_TTL_MS = 45_000;
const reportsDashboardCache = new Map<string, { expiresAt: number; payload: unknown }>();

export function readReportsDashboardCache<T>(cacheKey: string): T | null {
  const cached = reportsDashboardCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.payload as T;
  return null;
}

export function writeReportsDashboardCache(cacheKey: string, payload: unknown): void {
  reportsDashboardCache.set(cacheKey, { expiresAt: Date.now() + REPORTS_DASHBOARD_TTL_MS, payload });
  if (reportsDashboardCache.size > 40) {
    const first = reportsDashboardCache.keys().next().value;
    if (first) reportsDashboardCache.delete(first);
  }
}

export function invalidateReportsDashboardCache(): void {
  reportsDashboardCache.clear();
}
