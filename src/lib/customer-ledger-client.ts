import type { CustomerLedgerPayload } from "@/lib/customer-account-ledger";
import type { CustomerLedgerDateSort, CustomerLedgerQuickFilter } from "@/lib/customer-ledger-display";

export async function fetchCustomerLedgerClient(
  params: {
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
  },
  signal?: AbortSignal,
): Promise<CustomerLedgerPayload | null> {
  const search = new URLSearchParams();
  search.set("customerId", params.customerId.trim());
  if (params.fromYmd?.trim()) search.set("fromYmd", params.fromYmd.trim());
  if (params.toYmd?.trim()) search.set("toYmd", params.toYmd.trim());
  if (params.sourceCountry?.trim()) search.set("sourceCountry", params.sourceCountry.trim());
  if (params.quickFilter) search.set("quickFilter", params.quickFilter);
  if (params.dateSort) search.set("dateSort", params.dateSort);
  if (params.offset != null) search.set("offset", String(params.offset));
  if (params.limit != null) search.set("limit", String(params.limit));
  if (params.allRows) search.set("allRows", "1");
  if (params.rebuild === false) search.set("rebuild", "0");
  const res = await fetch(`/api/customers/ledger?${search.toString()}`, {
    credentials: "include",
    signal,
  });
  if (res.status === 401) throw new Error("Unauthorized");
  if (!res.ok) throw new Error("טעינת כרטסת נכשלה");
  return (await res.json()) as CustomerLedgerPayload | null;
}
