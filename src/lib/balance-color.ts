/**
 * צבעי יתרה לתצוגה בלבד.
 * יתרה חתומה מוצגת: חיובי ירוק, שלילי אדום, אפס כחול.
 * תצוגות בלי סימן נשארות לפי משמעות היתרה, בלי היפוך סימן.
 */

export const BALANCE_COLOR_EPS = 0.01;

export const BALANCE_COLORS = {
  debt: "#DC2626",
  credit: "#16A34A",
  balanced: "#2563EB",
} as const;

export type BalanceColorTone = "debt" | "credit" | "balanced";

/** מוסכמת הסימן של היתרה כפי שהיא נשמרת/מוצגת. */
export type BalanceDisplayConvention = "net" | "businessSigned" | "openRemaining";

function finite(amount: number): number {
  return Number.isFinite(amount) ? amount : 0;
}

/** צבע לפי הערך המספרי של היתרה המוצגת: + ירוק, − אדום, 0 כחול. */
export function balanceToneFromDisplayedAmount(amount: number): BalanceColorTone {
  const n = finite(amount);
  if (n > BALANCE_COLOR_EPS) return "credit";
  if (n < -BALANCE_COLOR_EPS) return "debt";
  return "balanced";
}

export function parseDisplayedBalanceAmount(raw: string): number {
  const text = String(raw ?? "").trim();
  if (!text || text === "—") return 0;
  const compact = text.replace(/[$₪,\s]/g, "");
  const parenthesized = /^\(.*\)$/.test(compact);
  const negative = parenthesized || compact.includes("-") || compact.includes("−") || text.includes("-");
  const n = Number(compact.replace(/[^0-9.]/g, ""));
  if (!Number.isFinite(n) || Math.abs(n) <= BALANCE_COLOR_EPS) return 0;
  return negative ? -n : n;
}

export function balanceColorFromDisplayedAmount(amount: number): string {
  return balanceColor(balanceToneFromDisplayedAmount(amount));
}

export function balanceClassFromDisplayedAmount(amount: number, extra?: string): string {
  return balanceAmountClass(balanceToneFromDisplayedAmount(amount), extra);
}

/**
 * צבע לפי הטקסט המוצג.
 * net: הסימן על המסך קובע (+ ירוק, − אדום, 0 כחול).
 * businessSigned / openRemaining: תצוגה בלי סימן נצבעת לפי משמעות היתרה.
 */
export function balanceToneFromDisplayedText(
  raw: string,
  convention: BalanceDisplayConvention = "net",
): BalanceColorTone {
  const parsed = parseDisplayedBalanceAmount(raw);
  if (convention === "businessSigned" || convention === "openRemaining") {
    return balanceToneFromBusinessSigned(parsed);
  }
  return balanceToneFromDisplayedAmount(parsed);
}

export function balanceColorFromDisplayedText(
  raw: string,
  convention: BalanceDisplayConvention = "net",
): string {
  return balanceColor(balanceToneFromDisplayedText(raw, convention));
}

export function balanceClassFromDisplayedText(
  raw: string,
  convention: BalanceDisplayConvention = "net",
  extra?: string,
): string {
  return balanceAmountClass(balanceToneFromDisplayedText(raw, convention), extra);
}

/** חיובי = חוב, שלילי = זכות. זו תצוגת businessSigned / יתרת הזמנה / יתרת כרטסת. */
export function balanceToneFromBusinessSigned(amount: number): BalanceColorTone {
  return balanceToneFromDisplayedAmount(-finite(amount));
}

/** SSOT netBalanceUsd: שלילי = חוב, חיובי = זכות. */
export function balanceToneFromNetBalance(netBalanceUsd: number): BalanceColorTone {
  return balanceToneFromDisplayedAmount(netBalanceUsd);
}

/** יתרה פתוחה להזמנה: סכום חיובי הוא חוב שנותר. */
export function balanceToneFromOpenRemaining(amount: number): BalanceColorTone {
  return balanceToneFromBusinessSigned(amount);
}

/** יתרה לטורקיה: חיובי = נותר להעביר, שלילי = יתרת זכות, אפס = הושלם. */
export function balanceToneFromTurkeyDue(balanceUsd: number): BalanceColorTone {
  return balanceToneFromBusinessSigned(balanceUsd);
}

export function balanceToneFromBooks(openDebtUsd: number, availableCreditUsd: number): BalanceColorTone {
  const debt = Math.max(0, finite(openDebtUsd));
  const credit = Math.max(0, finite(availableCreditUsd));
  if (debt > BALANCE_COLOR_EPS) return "debt";
  if (credit > BALANCE_COLOR_EPS) return "credit";
  return "balanced";
}

export function balanceToneFromStatus(
  tone: "debt" | "credit" | "balanced" | "even" | string | null | undefined,
): BalanceColorTone {
  if (tone === "debt") return "debt";
  if (tone === "credit") return "credit";
  return "balanced";
}

export function balanceColor(tone: BalanceColorTone): string {
  return BALANCE_COLORS[tone];
}

export function balanceAmountClass(tone: BalanceColorTone, extra?: string): string {
  return ["wego-balance", `wego-balance--${tone}`, extra].filter(Boolean).join(" ");
}
