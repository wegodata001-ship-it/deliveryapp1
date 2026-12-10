"use server";

import { requireAuth, userHasAnyPermission } from "@/lib/admin-auth";
import { listCustomerPlaceCatalog, rememberCustomerPlace } from "@/lib/customer-place-catalog";

const PLACE_PERMISSIONS = ["create_orders", "view_customers", "edit_orders", "view_customer_card"];

async function canManagePlaces() {
  const me = await requireAuth();
  if (!userHasAnyPermission(me, PLACE_PERMISSIONS)) return null;
  return me;
}

export async function listCustomerPlacesAction(): Promise<
  { ok: true; places: string[] } | { ok: false; error: string }
> {
  const me = await canManagePlaces();
  if (!me) return { ok: false, error: "אין הרשאה" };
  return { ok: true, places: await listCustomerPlaceCatalog() };
}

export async function rememberCustomerPlaceAction(
  raw: string,
): Promise<{ ok: true; places: string[] } | { ok: false; error: string }> {
  const me = await canManagePlaces();
  if (!me) return { ok: false, error: "אין הרשאה" };
  return { ok: true, places: await rememberCustomerPlace(raw) };
}
