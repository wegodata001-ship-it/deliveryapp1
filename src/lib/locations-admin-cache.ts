const LOCATIONS_ADMIN_TTL_MS = 45_000;
const locationsAdminCache = new Map<string, { expiresAt: number; payload: unknown }>();

export function readLocationsAdminCache<T>(cacheKey: string): T | null {
  const cached = locationsAdminCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.payload as T;
  return null;
}

export function writeLocationsAdminCache(cacheKey: string, payload: unknown): void {
  locationsAdminCache.set(cacheKey, { expiresAt: Date.now() + LOCATIONS_ADMIN_TTL_MS, payload });
  if (locationsAdminCache.size > 20) {
    const first = locationsAdminCache.keys().next().value;
    if (first) locationsAdminCache.delete(first);
  }
}

export function invalidateLocationsAdminCache(workCountry?: string): void {
  if (!workCountry) {
    locationsAdminCache.clear();
    return;
  }
  const prefix = `${workCountry}|`;
  for (const key of [...locationsAdminCache.keys()]) {
    if (key.startsWith(prefix)) locationsAdminCache.delete(key);
  }
}
