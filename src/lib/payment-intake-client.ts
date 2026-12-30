import type { PaymentIntakeOrderRow } from "@/lib/payment-intake";
import type { PaymentIntakeCustomerPaymentRow } from "@/lib/payment-intake-customer-kpi";
import { isAbortError } from "@/lib/payment-intake-request-guard";
import { restorePaymentIntakeOrders } from "@/lib/payment-intake-snapshot-compact";

type PaymentIntakeCustomerPayload = {
  id: string;
  displayName: string;
  nameEn: string | null;
  nameHe: string | null;
  nameAr: string | null;
  phone: string | null;
  customerCode: string | null;
  customerIndex: string | null;
  customerBalanceUsd: string;
};

const NO_STORE = { cache: "no-store" as const, credentials: "include" as const };

export type PaymentIntakeClientSnapshot = {
  ok: true;
  customer: PaymentIntakeCustomerPayload;
  orders: PaymentIntakeOrderRow[];
  customerPayments: PaymentIntakeCustomerPaymentRow[];
  customerBalanceUsd: string;
  openDebtSignedUsd: number;
  internalSignedUsd: string;
  commissionBalanceUsd: number;
  creditBalanceUsd: number;
  totalOrdersBeforeCommissionUsd: number;
  totalOrdersUsd: number;
  totalPaymentsUsd: number;
  totalWithdrawalsUsd: number;
  weekCode?: string | null;
};

type SnapshotResult = PaymentIntakeClientSnapshot | { ok: false; error: string };

const snapshotInflight = new Map<string, Promise<SnapshotResult>>();
const snapshotCache = new Map<string, { at: number; value: PaymentIntakeClientSnapshot }>();
const SNAPSHOT_CACHE_MS = 8_000;

function intakeQuery(customerId: string, country: string, week?: string | null): string {
  const params = new URLSearchParams({ customerId, country });
  if (week?.trim()) params.set("week", week.trim());
  return params.toString();
}

function snapshotKey(customerId: string, country: string, week?: string | null): string {
  return `${customerId.trim()}|${country.trim()}|${week?.trim() || ""}`;
}

export function invalidatePaymentIntakeSnapshotCache(customerId?: string): void {
  if (!customerId?.trim()) {
    snapshotCache.clear();
    snapshotInflight.clear();
    return;
  }
  const prefix = `${customerId.trim()}|`;
  for (const key of [...snapshotCache.keys()]) {
    if (key.startsWith(prefix)) snapshotCache.delete(key);
  }
  for (const key of [...snapshotInflight.keys()]) {
    if (key.startsWith(prefix)) snapshotInflight.delete(key);
  }
}

async function readJson<T>(res: Response, fallback: string): Promise<T | { ok: false; error: string }> {
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    return { ok: false, error: body?.error ?? fallback };
  }
  return (await res.json()) as T;
}

export async function fetchPaymentIntakeSnapshotClient(
  customerId: string,
  weekCode: string | null,
  workCountry: string,
  opts?: { signal?: AbortSignal; forceNetwork?: boolean },
): Promise<SnapshotResult> {
  const key = snapshotKey(customerId, workCountry, weekCode);
  if (!opts?.forceNetwork) {
    const cached = snapshotCache.get(key);
    if (cached && Date.now() - cached.at < SNAPSHOT_CACHE_MS) return cached.value;
    const pending = snapshotInflight.get(key);
    if (pending) return pending;
  }

  const request = (async (): Promise<SnapshotResult> => {
    try {
      const res = await fetch(`/api/payment-intake/snapshot?${intakeQuery(customerId, workCountry, weekCode)}`, {
        ...NO_STORE,
        signal: opts?.signal,
      });
      const body = await readJson<PaymentIntakeClientSnapshot>(res, "טעינת נתוני לקוח נכשלה");
      if ("ok" in body && body.ok === false) return body;
      const snap = body as PaymentIntakeClientSnapshot;
      const requestedWeek = weekCode?.trim() || "";
      const responseWeek = snap.weekCode?.trim() || "";
      if (requestedWeek && responseWeek && requestedWeek !== responseWeek) {
        return { ok: false, error: "תשובת יתרות אינה שייכת לשבוע שנבחר" };
      }
      const restored = { ...snap, orders: restorePaymentIntakeOrders(snap.orders) };
      snapshotCache.set(key, { at: Date.now(), value: restored });
      return restored;
    } catch (error) {
      if (isAbortError(error)) return { ok: false, error: "aborted" };
      return { ok: false, error: "טעינת נתוני לקוח נכשלה" };
    } finally {
      snapshotInflight.delete(key);
    }
  })();

  snapshotInflight.set(key, request);
  return request;
}

export async function fetchPaymentIntakeOrdersClient(
  customerId: string,
  weekCode: string | null,
  workCountry: string,
  opts?: { signal?: AbortSignal },
): Promise<{ ok: true; orders: PaymentIntakeOrderRow[] } | { ok: false; error: string }> {
  try {
    const res = await fetch(`/api/payment-intake/orders?${intakeQuery(customerId, workCountry, weekCode)}`, {
      ...NO_STORE,
      signal: opts?.signal,
    });
    return (await readJson<{ ok: true; orders: PaymentIntakeOrderRow[] }>(res, "טעינת הזמנות נכשלה")) as
      | { ok: true; orders: PaymentIntakeOrderRow[] }
      | { ok: false; error: string };
  } catch (error) {
    if (isAbortError(error)) return { ok: false, error: "aborted" };
    return { ok: false, error: "טעינת הזמנות נכשלה" };
  }
}

export async function fetchPaymentIntakeCustomerPaymentsClient(
  customerId: string,
  workCountry: string,
  opts?: { signal?: AbortSignal },
): Promise<
  { ok: true; customerPayments: PaymentIntakeCustomerPaymentRow[] } | { ok: false; error: string }
> {
  try {
    const res = await fetch(`/api/payment-intake/customer-payments?${intakeQuery(customerId, workCountry)}`, {
      ...NO_STORE,
      signal: opts?.signal,
    });
    return (await readJson<{ ok: true; customerPayments: PaymentIntakeCustomerPaymentRow[] }>(
      res,
      "טעינת תשלומים נכשלה",
    )) as { ok: true; customerPayments: PaymentIntakeCustomerPaymentRow[] } | { ok: false; error: string };
  } catch (error) {
    if (isAbortError(error)) return { ok: false, error: "aborted" };
    return { ok: false, error: "טעינת תשלומים נכשלה" };
  }
}

export async function fetchPaymentIntakeBalancesClient(
  customerId: string,
  workCountry: string,
  opts?: { signal?: AbortSignal },
): Promise<
  | {
      ok: true;
      customerBalanceUsd: string;
      openDebtSignedUsd: number;
      internalSignedUsd: string;
      commissionBalanceUsd: number;
      creditBalanceUsd: number;
      totalOrdersBeforeCommissionUsd: number;
      totalOrdersUsd: number;
      totalPaymentsUsd: number;
      totalWithdrawalsUsd: number;
    }
  | { ok: false; error: string }
> {
  try {
    const res = await fetch(`/api/payment-intake/balances?${intakeQuery(customerId, workCountry)}`, {
      ...NO_STORE,
      signal: opts?.signal,
    });
    return (await readJson(res, "טעינת יתרות נכשלה")) as
      | {
          ok: true;
          customerBalanceUsd: string;
          openDebtSignedUsd: number;
          internalSignedUsd: string;
          commissionBalanceUsd: number;
          creditBalanceUsd: number;
          totalOrdersBeforeCommissionUsd: number;
          totalOrdersUsd: number;
          totalPaymentsUsd: number;
          totalWithdrawalsUsd: number;
        }
      | { ok: false; error: string };
  } catch (error) {
    if (isAbortError(error)) return { ok: false, error: "aborted" };
    return { ok: false, error: "טעינת יתרות נכשלה" };
  }
}

export async function fetchCustomerCreditLedgerClient(
  customerId: string,
  workCountry?: string | null,
): Promise<
  | { ok: true; currentBalanceUsd: number; movements: import("@/lib/customer-credit-balance").CustomerCreditMovementRow[] }
  | { ok: false; error: string }
> {
  const params = new URLSearchParams({ customerId: customerId.trim() });
  if (workCountry?.trim()) params.set("country", workCountry.trim());
  const res = await fetch(`/api/payment-intake/credit-ledger?${params}`, NO_STORE);
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    return { ok: false, error: body?.error ?? "טעינת כרטסת יתרת זכות נכשלה" };
  }
  const body = (await res.json()) as {
    currentBalanceUsd: number;
    movements: import("@/lib/customer-credit-balance").CustomerCreditMovementRow[];
  };
  return { ok: true, currentBalanceUsd: body.currentBalanceUsd, movements: body.movements };
}

export type PaymentIntakeSaveClientResult =
  | {
      ok: true;
      saved: {
        primaryPaymentCode: string | null;
        primaryPaymentId: string | null;
        count: number;
        customerBalanceUsd: string;
        paymentNumber: number | null;
        postSave: {
          remainingDebtUsd: number;
          surplusUsd: number;
          needsSurplusDisposition: boolean;
          needsShortfallResolution: boolean;
          targetOrderIds: string[];
          deferredSurplusUsd: number;
          paymentTotalUsd: number;
        };
      };
    }
  | { ok: false; error: string };

export async function savePaymentIntakeClient(form: unknown): Promise<PaymentIntakeSaveClientResult> {
  const res = await fetch("/api/payment-intake/save", {
    method: "POST",
    credentials: "include",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(form),
  });
  const body = (await res.json().catch(() => null)) as PaymentIntakeSaveClientResult | { error?: string } | null;
  if (!body || typeof body !== "object") {
    return { ok: false, error: "שמירת התשלום נכשלה" };
  }
  if ("ok" in body) return body;
  return { ok: false, error: body.error ?? "שמירת התשלום נכשלה" };
}

export async function fetchCustomerCommissionLedgerClient(
  customerId: string,
  toYmd?: string | null,
  country?: string | null,
): Promise<
  | {
      ok: true;
      currentBalanceUsd: number;
      movements: import("@/lib/customer-commission-ledger").CommissionMovementRow[];
      orderRows: Array<
        import("@/lib/order-commission-ssot").OrderCommissionBreakdown & { orderNumber: string }
      >;
      orderSummary: { baseUsd: number; adjustmentsUsd: number; currentUsd: number };
    }
  | { ok: false; error: string }
> {
  const params = new URLSearchParams({ customerId: customerId.trim() });
  if (toYmd?.trim()) params.set("toYmd", toYmd.trim());
  if (country?.trim()) params.set("country", country.trim());
  const res = await fetch(`/api/payment-intake/commission-ledger?${params}`, NO_STORE);
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    return { ok: false, error: body?.error ?? "טעינת כרטסת עמלה נכשלה" };
  }
  const body = (await res.json()) as {
    currentBalanceUsd: number;
    movements: import("@/lib/customer-commission-ledger").CommissionMovementRow[];
    orderRows?: Array<
      import("@/lib/order-commission-ssot").OrderCommissionBreakdown & { orderNumber: string }
    >;
    orderSummary?: { baseUsd: number; adjustmentsUsd: number; currentUsd: number };
  };
  return {
    ok: true,
    currentBalanceUsd: body.currentBalanceUsd,
    movements: body.movements,
    orderRows: body.orderRows ?? [],
    orderSummary: body.orderSummary ?? { baseUsd: 0, adjustmentsUsd: 0, currentUsd: 0 },
  };
}
