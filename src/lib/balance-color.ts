/**
 * צבעי יתרה לתצוגה בלבד.
 * הצבע נקבע לפי משמעות היתרה, לא לפי סימן המספר לבדו.
 * מוסכמות הסימן הקיימות נשארות כפי שהן.
 */

export const BALANCE_COLOR_EPS = 0.01;

export const BALANCE_COLORS = {
  debt: "#DC2626",
  credit: "#16A34A",
  balanced: "#2563EB",
} as const;

export type BalanceColorTone = "debt" | "credit" | "balanced";

function finite(amount: number): number {
  return Number.isFinite(amount) ? amount : 0;
}

/** חיובי = חוב, שלילי = זכות. זו תצוגת businessSigned / יתרת הזמנה / יתרת כרטסת. */
export function balanceToneFromBusinessSigned(amount: number): BalanceColorTone {
  const n = finite(amount);
  if (n > BALANCE_COLOR_EPS) return "debt";
  if (n < -BALANCE_COLOR_EPS) return "credit";
  return "balanced";
}

/** SSOT netBalanceUsd: שלילי = חוב, חיובי = זכות. */
export function balanceToneFromNetBalance(netBalanceUsd: number): BalanceColorTone {
  return balanceToneFromBusinessSigned(-finite(netBalanceUsd));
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
