const FX_DIFFERENCE_REPORT_TTL_MS = 45_000;
const fxDifferenceReportCache = new Map<string, { expiresAt: number; payload: unknown }>();

export function readFxDifferenceReportCache<T>(cacheKey: string): T | null {
  const cached = fxDifferenceReportCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.payload as T;
  return null;
}

export function writeFxDifferenceReportCache(cacheKey: string, payload: unknown): void {
  fxDifferenceReportCache.set(cacheKey, { expiresAt: Date.now() + FX_DIFFERENCE_REPORT_TTL_MS, payload });
  if (fxDifferenceReportCache.size > 40) {
    const first = fxDifferenceReportCache.keys().next().value;
    if (first) fxDifferenceReportCache.delete(first);
  }
}

export function invalidateFxDifferenceReportCache(): void {
  fxDifferenceReportCache.clear();
}
