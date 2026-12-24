import type { Prisma } from "@prisma/client";
import {
  DEFAULT_CLIENT_LEDGER_LIST_SORT,
  type ClientLedgerListSort,
} from "@/app/admin/customers/ledger-types";

export const CLIENT_LEDGER_VIEW_PERMISSIONS = [
  "view_customer_card",
  "view_customers",
  "create_orders",
  "edit_orders",
] as const;

export function customerLedgerListWhere(): Prisma.CustomerWhereInput {
  return { deletedAt: null, isActive: true };
}

export function buildClientLedgerListWhere(params: {
  query?: string;
  fromYmd?: string;
  toYmd?: string;
}): Prisma.CustomerWhereInput {
  const q = params.query?.trim() || "";
  const fromYmd = params.fromYmd?.trim() || "";
  const toYmd = params.toYmd?.trim() || "";
  const createdAtFilter =
    fromYmd || toYmd
      ? {
          ...(fromYmd ? { gte: new Date(`${fromYmd}T00:00:00`) } : {}),
          ...(toYmd ? { lte: new Date(`${toYmd}T23:59:59.999`) } : {}),
        }
      : undefined;

  return {
    ...customerLedgerListWhere(),
    ...(createdAtFilter ? { createdAt: createdAtFilter } : {}),
    ...(q
      ? {
          OR: [
            { customerCode: { contains: q, mode: "insensitive" } },
            { displayName: { contains: q, mode: "insensitive" } },
            { nameAr: { contains: q, mode: "insensitive" } },
            { nameEn: { contains: q, mode: "insensitive" } },
            { nameHe: { contains: q, mode: "insensitive" } },
            { phone: { contains: q } },
            { phone2: { contains: q } },
            { country: { contains: q, mode: "insensitive" } },
            { email: { contains: q, mode: "insensitive" } },
          ],
        }
      : {}),
  };
}

export function clientLedgerListOrderBy(
  sort: ClientLedgerListSort = DEFAULT_CLIENT_LEDGER_LIST_SORT,
): Prisma.CustomerOrderByWithRelationInput[] {
  if (sort === "name_az") return [{ displayName: "asc" }];
  if (sort === "old_new") return [{ createdAt: "asc" }];
  return [{ createdAt: "desc" }];
}

export function clientLedgerHasActiveFilters(params: {
  query?: string;
  fromYmd?: string;
  toYmd?: string;
  sort?: ClientLedgerListSort;
}): boolean {
  return Boolean(
    params.query?.trim() ||
      params.fromYmd?.trim() ||
      params.toYmd?.trim() ||
      (params.sort && params.sort !== DEFAULT_CLIENT_LEDGER_LIST_SORT),
  );
}
