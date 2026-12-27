import type { CustomerLedgerPayload } from "@/lib/customer-account-ledger";

const CACHE_TTL_MS = 15_000;
const cache = new Map<string, { expiresAt: number; ledger: CustomerLedgerPayload }>();

export function customerLedgerCacheKey(params: {
  customerId: string;
  sourceCountry?: string | null;
  fromYmd?: string | null;
  toYmd?: string | null;
}): string {
  return [
    params.customerId.trim(),
    params.sourceCountry?.trim() || "",
    params.fromYmd?.trim() || "",
    params.toYmd?.trim() || "",
  ].join("|");
}

export function readCustomerLedgerCache(key: string): CustomerLedgerPayload | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    cache.delete(key);
    return null;
  }
  return hit.ledger;
}

export function writeCustomerLedgerCache(key: string, ledger: CustomerLedgerPayload): void {
  cache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, ledger });
}

export function invalidateCustomerLedgerCache(customerId?: string): void {
  const id = customerId?.trim();
  if (!id) {
    cache.clear();
    return;
  }
  for (const key of cache.keys()) {
    if (key.startsWith(`${id}|`)) cache.delete(key);
  }
}
