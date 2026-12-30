import type { CustomerLedgerPayload, CustomerLedgerRow } from "@/lib/customer-account-ledger";
import { parseMoneyStringOrZero } from "@/lib/money-format";

export type CustomerLedgerQuickFilter = "all" | "payments" | "orders" | "cancelled";
export type CustomerLedgerDateSort = "new_old" | "old_new";

/** ברירת מחדל בכל פתיחת כרטסת: ישן → חדש */
export const DEFAULT_CUSTOMER_LEDGER_DATE_SORT: CustomerLedgerDateSort = "old_new";

/** תשלום פעיל או מבוטל — בלי ביטול הזמנה, איפוס יתרה וסגירת עמלה */
export function isLedgerDisplayPaymentRow(row: CustomerLedgerRow): boolean {
  if (row.isOrderCancelled || row.isBalanceReset || row.kind === "BALANCE_RESET") return false;
  if (row.isCommissionDebtClosure) return false;
  if (row.isPaymentCancelled) return row.kind === "PAYMENT" && !!row.paymentId;
  return row.kind === "PAYMENT" && row.typeLabel === "תשלום";
}

/** סכום מקורי לתצוגת היסטוריה — תשלום מבוטל לא מוצג כאפס רק בגלל הביטול */
export function ledgerRowOriginalPaymentUsd(row: CustomerLedgerRow): string {
  if (row.isPaymentCancelled) {
    const fromDetail = row.paymentDetail?.totalUsd?.trim() ?? "";
    if (fromDetail && parseMoneyStringOrZero(fromDetail) > 0.005) return fromDetail;
  }
  return row.paymentUsd;
}

/** הזמנה רגילה או עדכון הזמנה — ללא משיכה מחוב, ביטולים ואיפוס */
export function isLedgerDisplayOrderRow(row: CustomerLedgerRow): boolean {
  if (row.isOrderUpdated) return true;
  return row.kind === "ORDER" && row.typeLabel === "הזמנה";
}

/** תשלומים והזמנות שבוטלו — כולל תנועת הביטול בכרטסת */
export function isLedgerDisplayCancelledRow(row: CustomerLedgerRow): boolean {
  return row.isPaymentCancelled === true || row.isOrderCancelled === true;
}

export function filterLedgerRowsForDisplay(
  rows: CustomerLedgerRow[] | null | undefined,
  filter: CustomerLedgerQuickFilter,
): CustomerLedgerRow[] {
  const safe = rows ?? [];
  if (filter === "all") return safe;
  if (filter === "payments") return safe.filter(isLedgerDisplayPaymentRow);
  if (filter === "cancelled") return safe.filter(isLedgerDisplayCancelledRow);
  return safe.filter(isLedgerDisplayOrderRow);
}

function compareLedgerDocumentAsc(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

function compareLedgerDateAsc(a: string, b: string): number {
  if (a === "—" && b === "—") return 0;
  if (a === "—") return 1;
  if (b === "—") return -1;
  return a.localeCompare(b);
}

function ledgerOccurredAtMs(row: CustomerLedgerRow): number | null {
  const raw = row.occurredAtMs;
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  return null;
}

/**
 * מיון תצוגה כרונולוגי לפי תאריך התנועה.
 * באותו יום — createdAt / occurredAtMs, ואז מספר מסמך ו-id ליציבות.
 * ברירת מחדל: ישן → חדש.
 */
export function sortLedgerRowsForDisplay(
  rows: CustomerLedgerRow[] | null | undefined,
  sort: CustomerLedgerDateSort = DEFAULT_CUSTOMER_LEDGER_DATE_SORT,
): CustomerLedgerRow[] {
  const dir = sort === "old_new" ? 1 : -1;
  return [...(rows ?? [])].sort((a, b) => {
    const aOpen = a.kind === "OPENING_BALANCE" ? 1 : 0;
    const bOpen = b.kind === "OPENING_BALANCE" ? 1 : 0;
    if (aOpen !== bOpen) return (bOpen - aOpen) * dir;
    const byDate = compareLedgerDateAsc(a.dateYmd, b.dateYmd);
    if (byDate !== 0) return byDate * dir;
    const aMs = ledgerOccurredAtMs(a);
    const bMs = ledgerOccurredAtMs(b);
    if (aMs != null && bMs != null && aMs !== bMs) return (aMs - bMs) * dir;
    const byDoc = compareLedgerDocumentAsc(a.document, b.document);
    if (byDoc !== 0) return byDoc * dir;
    return a.id.localeCompare(b.id) * dir;
  });
}

export function prepareLedgerRowsForDisplay(
  rows: CustomerLedgerRow[] | null | undefined,
  filter: CustomerLedgerQuickFilter,
  sort: CustomerLedgerDateSort = DEFAULT_CUSTOMER_LEDGER_DATE_SORT,
): CustomerLedgerRow[] {
  return sortLedgerRowsForDisplay(filterLedgerRowsForDisplay(rows ?? [], filter), sort);
}

export const CUSTOMER_LEDGER_PAGE_SIZE = 50;

export function pageCustomerLedgerPayload(
  ledger: CustomerLedgerPayload,
  options?: {
    quickFilter?: CustomerLedgerQuickFilter;
    dateSort?: CustomerLedgerDateSort;
    offset?: number;
    limit?: number | null;
    allRows?: boolean;
  },
): CustomerLedgerPayload {
  const filter = options?.quickFilter ?? "all";
  const sort = options?.dateSort ?? DEFAULT_CUSTOMER_LEDGER_DATE_SORT;
  const prepared = prepareLedgerRowsForDisplay(ledger.rows, filter, sort);
  const allRows = options?.allRows === true || options?.limit == null;
  const offset = Math.max(0, Math.floor(options?.offset ?? 0));
  const limit = allRows ? prepared.length : Math.max(1, Math.floor(options?.limit ?? CUSTOMER_LEDGER_PAGE_SIZE));
  const rows = allRows ? prepared : prepared.slice(offset, offset + limit);
  return {
    ...ledger,
    rows,
    totalRows: prepared.length,
    offset: allRows ? 0 : offset,
    limit: allRows ? null : limit,
    hasMore: allRows ? false : offset + rows.length < prepared.length,
  };
}
