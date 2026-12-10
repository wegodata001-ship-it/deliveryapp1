/** הצעות למקום לקוח — נשמר ב-DB בשדה country (טקסט חופשי מותר) */
export const CUSTOMER_PLACE_PLACEHOLDER = "בחר או רשום מקום...";

/**
 * אין רשימת ברירת מחדל. מקומות חדשים נשמרים בקטלוג ונקראים משם.
 * הרשימה הזו נשארת ריקה כדי שרענון לא יחזיר ערכים ישנים.
 */
export const CUSTOMER_PLACE_SUGGESTIONS: readonly string[] = [];

export function normalizeCustomerPlaceInput(raw: string | null | undefined): string | null {
  const t = (raw ?? "").trim();
  return t || null;
}

export function filterCustomerPlaceSuggestions(
  query: string,
  source: readonly string[] = CUSTOMER_PLACE_SUGGESTIONS,
  limit = 100,
): string[] {
  const q = query.trim().toLowerCase();
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of source) {
    if (q && !p.toLowerCase().includes(q)) continue;
    const key = p.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(p);
    if (out.length >= limit) break;
  }
  return out;
}

/** אין מדינת ברירת מחדל — השדה נפתח ריק */
export const DEFAULT_CUSTOMER_COUNTRY = "";

export function normalizeCustomerCountryInput(raw: string | null | undefined): string | null {
  return normalizeCustomerPlaceInput(raw);
}
