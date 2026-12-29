/** מונע מתגובת שרת ישנה לדרוס לקוח / שבוע / מדינה / תשלום פעיל */

export type PaymentIntakeRequestTicket = {
  gen: number;
  signal: AbortSignal;
  isCurrent: () => boolean;
};

export function createPaymentIntakeRequestGuard() {
  let gen = 0;
  let abort: AbortController | null = null;

  return {
    next(): PaymentIntakeRequestTicket {
      abort?.abort();
      abort = new AbortController();
      const current = ++gen;
      return {
        gen: current,
        signal: abort.signal,
        isCurrent: () => current === gen,
      };
    },
    abort() {
      abort?.abort();
      abort = null;
      gen += 1;
    },
    current(): number {
      return gen;
    },
  };
}

export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}
