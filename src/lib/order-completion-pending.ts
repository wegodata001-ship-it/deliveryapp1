export const ORDER_COMPLETION_PENDING_TTL_MS = 15_000;

export type PendingOrderCompletion = {
  isCompleted: boolean;
  at: number;
};

/** מחזיק את סימון ההשלמה האחרון עד שהשרת מאשר אותו, כדי שרענון ישן לא יחזיר נעילה קודמת. */
export function applyPendingOrderCompletion<T extends { id: string; isCompleted: boolean }>(
  rows: T[],
  pending: Map<string, PendingOrderCompletion>,
  now = Date.now(),
  ttlMs = ORDER_COMPLETION_PENDING_TTL_MS,
): T[] {
  return rows.map((row) => {
    const local = pending.get(row.id);
    if (!local) return row;
    if (now - local.at >= ttlMs) {
      pending.delete(row.id);
      return row;
    }
    if (row.isCompleted === local.isCompleted) return row;
    return { ...row, isCompleted: local.isCompleted };
  });
}
