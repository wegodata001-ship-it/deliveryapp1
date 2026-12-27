import { buildCustomerAccountLedger, type CustomerLedgerPayload } from "@/lib/customer-account-ledger";
import {
  customerLedgerCacheKey,
  readCustomerLedgerCache,
  writeCustomerLedgerCache,
} from "@/lib/customer-ledger-cache";
import {
  pageCustomerLedgerPayload,
  type CustomerLedgerDateSort,
  type CustomerLedgerQuickFilter,
} from "@/lib/customer-ledger-display";

export type CustomerLedgerLoadParams = {
  customerId: string;
  fromYmd?: string | null;
  toYmd?: string | null;
  sourceCountry?: string | null;
  quickFilter?: CustomerLedgerQuickFilter;
  dateSort?: CustomerLedgerDateSort;
  offset?: number;
  limit?: number | null;
  allRows?: boolean;
  rebuild?: boolean;
};

export async function loadCustomerLedgerPayload(
  params: CustomerLedgerLoadParams,
): Promise<CustomerLedgerPayload> {
  const cacheKey = customerLedgerCacheKey(params);
  const cached = params.rebuild === false ? readCustomerLedgerCache(cacheKey) : null;
  const ledger = cached ?? (await buildCustomerAccountLedger(params));
  if (!cached) writeCustomerLedgerCache(cacheKey, ledger);
  return pageCustomerLedgerPayload(ledger, {
    quickFilter: params.quickFilter,
    dateSort: params.dateSort,
    offset: params.offset,
    limit: params.limit,
    allRows: params.allRows ?? params.limit == null,
  });
}
