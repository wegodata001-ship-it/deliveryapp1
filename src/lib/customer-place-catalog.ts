import "server-only";

import { prisma } from "@/lib/prisma";
import { normalizeCustomerPlaceInput } from "@/lib/customer-place";

const SETTING_KEY = "customer_place_catalog";

function parseCatalog(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of parsed) {
      const norm = normalizeCustomerPlaceInput(typeof item === "string" ? item : "");
      if (!norm) continue;
      const key = norm.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(norm);
    }
    return out.sort((a, b) => a.localeCompare(b, "he"));
  } catch {
    return [];
  }
}

export async function listCustomerPlaceCatalog(): Promise<string[]> {
  const row = await prisma.adminSystemSettings.findUnique({
    where: { settingKey: SETTING_KEY },
    select: { settingValue: true },
  });
  return parseCatalog(row?.settingValue);
}

/** מוסיף מקום שהמשתמש הזין. לא מוסיף את רשימת ברירת המחדל הישנה. */
export async function rememberCustomerPlace(raw: string | null | undefined): Promise<string[]> {
  const norm = normalizeCustomerPlaceInput(raw);
  const current = await listCustomerPlaceCatalog();
  if (!norm) return current;
  if (current.some((place) => place.toLowerCase() === norm.toLowerCase())) return current;
  const next = [...current, norm].sort((a, b) => a.localeCompare(b, "he"));
  await prisma.adminSystemSettings.upsert({
    where: { settingKey: SETTING_KEY },
    create: { settingKey: SETTING_KEY, settingValue: JSON.stringify(next) },
    update: { settingValue: JSON.stringify(next) },
  });
  return next;
}
