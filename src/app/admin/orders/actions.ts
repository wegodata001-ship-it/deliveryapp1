"use server";

import { unstable_noStore as noStore } from "next/cache";
import { revalidatePath } from "next/cache";
import type { Prisma } from "@prisma/client";
import { fetchOrdersListPageData } from "@/lib/orders-list-data";
import {
  logOrdersListLoadFailure,
  publicOrdersListLoadError,
} from "@/lib/orders-list-load-error";
import { requireRoutePermission } from "@/lib/route-access";
import { isAdminUser } from "@/lib/admin-auth";
import { ensureOrderCompletionColumnOnce } from "@/lib/order-completion";
import {
  ORDER_OPERATION_COMPLETED_STATUS_ERROR,
  canToggleOrderOperationCompleted,
} from "@/lib/order-completion-lock";
import { prisma } from "@/lib/prisma";

/** רענון רשימת הזמנות לפי פרמטרי URL נוכחיים — ללא שינוי פילטרים */
export async function refreshOrdersListAction(
  sp: Record<string, string | string[] | undefined>,
) {
  noStore();
  try {
    const me = await requireRoutePermission(["view_orders"]);
    const data = await fetchOrdersListPageData(sp, me, { bypassCache: true, refreshStats: true });
    return { ok: true as const, data };
  } catch (err) {
    logOrdersListLoadFailure("refreshOrdersListAction failed", err);
    return { ok: false as const, error: publicOrdersListLoadError(err) };
  }
}

export async function updateOrderCompletedFlagAction(
  orderId: string,
  isCompleted: boolean,
): Promise<{ ok: true; isCompleted: boolean } | { ok: false; error: string }> {
  noStore();
  const me = await requireRoutePermission(["edit_orders"]);
  if (!isAdminUser(me)) {
    return { ok: false, error: "אין הרשאה לשינוי שדה הושלם" };
  }

  await ensureOrderCompletionColumnOnce();
  const id = orderId.trim();
  if (!id) return { ok: false, error: "חסר מזהה הזמנה" };

  const row = await prisma.order.findFirst({
    where: { id, deletedAt: null },
    select: { id: true, orderNumber: true, status: true, isCompleted: true },
  });
  if (!row) return { ok: false, error: "הזמנה לא נמצאה" };
  if (!canToggleOrderOperationCompleted(row.status)) {
    return { ok: false, error: ORDER_OPERATION_COMPLETED_STATUS_ERROR };
  }
  if (row.isCompleted === isCompleted) return { ok: true, isCompleted: row.isCompleted };

  await prisma.$transaction(async (tx) => {
    await tx.order.update({
      where: { id },
      data: { isCompleted },
    });
    await tx.auditLog.create({
      data: {
        userId: me.id,
        actionType: isCompleted ? "ORDER_OPERATION_COMPLETED" : "ORDER_OPERATION_REOPENED",
        entityType: "Order",
        entityId: id,
        oldValue: { isCompleted: row.isCompleted } as Prisma.InputJsonValue,
        newValue: { isCompleted } as Prisma.InputJsonValue,
        metadata: {
          orderId: id,
          orderNumber: row.orderNumber,
          status: row.status,
          updatedBy: me.fullName,
        } as Prisma.InputJsonValue,
      },
    });
  });

  const { invalidateOrdersListDataCache } = await import("@/lib/orders-list-data");
  invalidateOrdersListDataCache();
  revalidatePath("/admin/orders");
  revalidatePath(`/admin/orders/${id}`);
  return { ok: true, isCompleted };
}
