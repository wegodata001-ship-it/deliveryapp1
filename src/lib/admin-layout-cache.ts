import { unstable_cache } from "next/cache";
import { prisma } from "@/lib/prisma";
import { PAYMENT_METHOD_AUTO_ADJUSTED_ACTION, parsePaymentMethodAutoAdjustedAuditMetadata } from "@/lib/payment-method-adjustment-audit";
import {
  loadFinanceSettingsSerialized,
  type SerializedFinancial,
} from "@/lib/financial-settings";
import { logFinanceLoadedValues, logFinanceSourceTable } from "@/lib/finance-log";
import { OrderEditRequestStatus, ApprovalRequestStatus, ApprovalRequestType } from "@prisma/client";

export const FINANCIAL_LAYOUT_CACHE_TAG = "wego-admin-financial-layout";

/** הגדרות כספים ל-layout — אותו מקור כמו קליטה, cache 5 דקות, ללא ensure/insert ב-hot path */
export const getLayoutFinancialSettings = unstable_cache(
  async (): Promise<SerializedFinancial | null> => {
    logFinanceSourceTable("admin-layout");
    try {
      const out = await loadFinanceSettingsSerialized("admin-layout");
      const finalN = Number(out.finalDollarRate);
      if (!Number.isFinite(finalN) || finalN <= 0) return null;
      logFinanceLoadedValues("admin-layout", {
        id: null,
        baseDollarRate: out.baseDollarRate,
        dollarFee: out.dollarFee,
        finalDollarRate: out.finalDollarRate,
        defaultCommissionPercent: out.defaultCommissionPercent,
      });
      return out;
    } catch {
      return null;
    }
  },
  [FINANCIAL_LAYOUT_CACHE_TAG],
  { revalidate: 300, tags: [FINANCIAL_LAYOUT_CACHE_TAG] },
);

/** ספירת בקשות עריכה ממתינות — cache 45 שניות, ללא DDL bootstrap */
export const getPendingOrderEditRequestCount = unstable_cache(
  async (): Promise<number> => {
    return prisma.orderEditRequest.count({
      where: { status: OrderEditRequestStatus.PENDING },
    });
  },
  ["wego-pending-order-edit-requests"],
  { revalidate: 45 },
);

/** ספירת בקשות ביטול חשבונית ממתינות */
export const getPendingInvoiceCancelRequestCount = unstable_cache(
  async (): Promise<number> => {
    try {
      const { ensureApprovalRequestTablesOnce } = await import("@/lib/approval-request-bootstrap");
      await ensureApprovalRequestTablesOnce();
      return prisma.approvalRequest.count({
        where: {
          type: ApprovalRequestType.INVOICE_CANCEL,
          status: ApprovalRequestStatus.PENDING,
          requestedBy: { role: { not: "ADMIN" } },
        },
      });
    } catch {
      return 0;
    }
  },
  ["wego-pending-invoice-cancel-requests"],
  { revalidate: 45 },
);

export const getPendingPaymentMethodAdjustmentCount = unstable_cache(
  async (): Promise<number> => {
    const logs = await prisma.auditLog.findMany({
      where: { actionType: PAYMENT_METHOD_AUTO_ADJUSTED_ACTION },
      select: { metadata: true },
    });
    return logs.reduce((sum, log) => {
      const details = parsePaymentMethodAutoAdjustedAuditMetadata(log.metadata);
      return sum + (details && !details.reviewedAtIso ? 1 : 0);
    }, 0);
  },
  ["wego-pending-payment-method-adjustments"],
  { revalidate: 45 },
);
