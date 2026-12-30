import { notFound } from "next/navigation";
import { getOrderEditEntryHintAction, type OrderEditEntryHint } from "@/app/admin/order-edit-requests/actions";
import { requireRoutePermission } from "@/lib/route-access";
import { prisma } from "@/lib/prisma";
import { userHasAnyPermission } from "@/lib/admin-auth";
import { canUserEditOrder } from "@/lib/order-edit-lock";
import { formatLocalYmd } from "@/lib/work-week";
import { orderBusinessStatusDisplay } from "@/lib/order-business-status";
import { orderCountryBadgeClass, orderCountryLabel } from "@/lib/order-countries";
import { OrderDetailActions } from "@/components/admin/OrderDetailActions";
import { OrderCompletionLiveRefresh } from "@/components/admin/OrderCompletionLiveRefresh";
import { activityActionLabelHe } from "@/lib/activity-audit";
import { DocumentsPanel } from "@/components/admin/DocumentsPanel";
import { resolveOrderPaymentFormDisplay } from "@/lib/order-payment-form-display";
import { isCompositePaymentMethod } from "@/lib/payment-breakdown-shared";
import { ORDER_PAYMENT_METHOD_ADJUSTED_ACTION, parseOrderPaymentMethodAdjustedAuditMetadata } from "@/lib/payment-method-adjustment-audit";
import { PAYMENT_METHOD_LABELS } from "@/lib/payments-source-shared";
import { computeOrderLedgerView } from "@/lib/order-remaining-debt";
import { activePaidPaymentWhere } from "@/lib/payment-record-status-shared";

const PAYMENT_STATUS_HE = {
  unpaid: "לא שולם",
  partial: "שולם חלקי",
  paid: "שולם",
} as const;

function fmtUsd2(n: unknown): string {
  if (n == null) return "—";
  const v = typeof n === "number" ? n : Number(n);
  if (!Number.isFinite(v)) return "—";
  return v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export default async function AdminOrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const [me, { id }] = await Promise.all([
    requireRoutePermission(["view_orders"]),
    params,
  ]);
  const canEditPermission = userHasAnyPermission(me, ["edit_orders"]);
  const docCanView = userHasAnyPermission(me, ["documents.view"]);
  const docCanUpload = userHasAnyPermission(me, ["documents.upload"]);
  const docCanDelete = userHasAnyPermission(me, ["documents.delete"]);
  const docCanDownload = userHasAnyPermission(me, ["documents.download", "documents.view"]);

  const orderId = id.trim();
  const [order, editEntryHint, paidAgg, adjustmentAudits, methodPayments, completionAudits] = await Promise.all([
    prisma.order.findFirst({
      where: { id: orderId, deletedAt: null },
      select: {
        id: true,
        orderNumber: true,
        customerNameSnapshot: true,
        orderDate: true,
        status: true,
        sourceCountry: true,
        amountUsd: true,
        commissionUsd: true,
        totalUsd: true,
        notes: true,
        paymentMethod: true,
        paymentBreakdown: {
          select: { paymentMethod: true, amount: true, currency: true },
          orderBy: { createdAt: "asc" },
        },
        editUnlockedForUserId: true,
        editUnlockedUntil: true,
        isCompleted: true,
      },
    }),
    canEditPermission ? getOrderEditEntryHintAction(orderId) : Promise.resolve({ kind: "direct" } as OrderEditEntryHint),
    prisma.payment.aggregate({
      where: { orderId, amountUsd: { not: null }, ...activePaidPaymentWhere },
      _sum: { amountUsd: true },
    }),
    prisma.auditLog.findMany({
      where: {
        entityType: "Order",
        entityId: orderId,
        actionType: ORDER_PAYMENT_METHOD_ADJUSTED_ACTION,
      },
      orderBy: { createdAt: "desc" },
      select: { id: true, createdAt: true, metadata: true },
    }),
    prisma.payment.findMany({
      where: { orderId, status: "ACTIVE", amountUsd: { not: null } },
      select: { amountUsd: true, paymentMethod: true, usdPaymentMethod: true, ilsPaymentMethod: true },
    }),
    prisma.auditLog.findMany({
      where: {
        entityType: "Order",
        entityId: orderId,
        actionType: { in: ["ORDER_OPERATION_COMPLETED", "ORDER_OPERATION_REOPENED"] },
      },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        createdAt: true,
        actionType: true,
        user: { select: { fullName: true } },
      },
    }),
  ]);
  if (!order) notFound();
  const canEdit =
    canEditPermission &&
    canUserEditOrder(
      { id: me.id, role: me.role },
      {
        status: order.status,
        isCompleted: order.isCompleted,
        editUnlockedForUserId: order.editUnlockedForUserId,
        editUnlockedUntil: order.editUnlockedUntil,
      },
    );
  const paidUsd = Number(paidAgg._sum.amountUsd ?? 0);

  const paymentFormDisplay = resolveOrderPaymentFormDisplay({
    orderPaymentMethod: order.paymentMethod,
    breakdownLines: order.paymentBreakdown.map((b) => ({
      paymentMethod: b.paymentMethod,
      amount: b.amount,
      currency: b.currency,
    })),
    paidUsd,
    hasPaymentActivity: paidUsd > 0.01,
  });

  // בוצע בפועל לכל אמצעי (USD) — לצורך הצגת מתוכנן מול בפועל בהזמנה מורכבת
  const actualByMethod = new Map<string, number>();
  if (paymentFormDisplay.kind === "composite") {
    for (const p of methodPayments) {
      const m = (p.paymentMethod || p.usdPaymentMethod || p.ilsPaymentMethod || "").trim();
      if (!m || isCompositePaymentMethod(m)) continue;
      actualByMethod.set(m, (actualByMethod.get(m) ?? 0) + Number(p.amountUsd ?? 0));
    }
  }
  const plannedMethods = new Set(order.paymentBreakdown.map((b) => b.paymentMethod));
  const extraActualMethods = [...actualByMethod.keys()].filter((m) => !plannedMethods.has(m));
  const hasMethodDeviation = extraActualMethods.length > 0;
  const ledger = computeOrderLedgerView({
    orderId: order.id,
    totalUsd: order.totalUsd,
    amountUsd: order.amountUsd,
    commissionUsd: order.commissionUsd,
    paidUsd,
  });
  const payKey = ledger.paymentStatus;
  const st = orderBusinessStatusDisplay(order.status);

  const orderDateYmd = order.orderDate ? formatLocalYmd(new Date(order.orderDate)) : "—";
  const methodLabel = (m: string) => PAYMENT_METHOD_LABELS[m] ?? m;
  const showBreakdownTable =
    paymentFormDisplay.kind === "composite" && order.paymentBreakdown.length > 0;

  return (
    <div className="adm-order-detail-page">
      <OrderCompletionLiveRefresh orderId={order.id} />
      <div className="adm-order-detail-head">
        <div>
          <h1 className="adm-page-title adm-page-title--sm">הזמנה {order.orderNumber ?? "—"}</h1>
          <p className="adm-order-detail-sub">
            {order.isCompleted
              ? "דף הזמנה · ההזמנה הושלמה ונעולה לעריכה"
              : "דף הזמנה · תצוגה בלבד"}
          </p>
        </div>
        <OrderDetailActions
          orderId={order.id}
          canEdit={canEdit}
          editEntryHint={editEntryHint}
        />
      </div>

      <div className="adm-order-detail-grid">
        <section className="adm-order-detail-card">
          <h2 className="adm-order-detail-h">פרטים</h2>
          <dl className="adm-order-detail-dl">
            <div>
              <dt>לקוח</dt>
              <dd>
                <strong>{order.customerNameSnapshot ?? "—"}</strong>
              </dd>
            </div>
            <div>
              <dt>תאריך</dt>
              <dd dir="ltr">{orderDateYmd}</dd>
            </div>
            <div>
              <dt>מדינה</dt>
              <dd>
                <span className={orderCountryBadgeClass(order.sourceCountry)}>{orderCountryLabel(order.sourceCountry)}</span>
              </dd>
            </div>
            <div>
              <dt>סטטוס</dt>
              <dd>
                <span className={st.className}>{st.label}</span>
              </dd>
            </div>
            <div>
              <dt>מצב תשלום</dt>
              <dd>
                <span className={`adm-pay-st adm-pay-st--${payKey}`}>{PAYMENT_STATUS_HE[payKey]}</span>
              </dd>
            </div>
            <div>
              <dt>אמצעי תשלום</dt>
              <dd title={paymentFormDisplay.tooltipLines.join("\n") || undefined}>
                {paymentFormDisplay.displayLabel}
              </dd>
            </div>
          </dl>
        </section>

        <section className="adm-order-detail-card">
          <h2 className="adm-order-detail-h">סכומים (USD)</h2>
          <dl className="adm-order-detail-dl">
            <div>
              <dt>סכום עסקה</dt>
              <dd dir="ltr" className="adm-order-detail-money">
                {fmtUsd2(order.amountUsd)}
              </dd>
            </div>
            <div>
              <dt>עמלה</dt>
              <dd dir="ltr" className="adm-order-detail-money">
                {fmtUsd2(order.commissionUsd)}
              </dd>
            </div>
            <div>
              <dt>סה״כ</dt>
              <dd dir="ltr" className="adm-order-detail-money adm-order-detail-money--total">
                {fmtUsd2(order.totalUsd)}
              </dd>
            </div>
          </dl>
        </section>
      </div>

      {showBreakdownTable ? (
        <section className="adm-order-detail-card">
          <h2 className="adm-order-detail-h">
            חלוקת תשלום — מתוכנן מול בפועל
            {hasMethodDeviation ? (
              <span className="payment-upd-deviation-badge" style={{ marginInlineStart: 8 }}>
                חריגת אמצעי תשלום
              </span>
            ) : null}
          </h2>
          <table className="adm-order-detail-pbd">
            <thead>
              <tr>
                <th>אמצעי תשלום</th>
                <th>מתוכנן</th>
                <th>בוצע בפועל</th>
              </tr>
            </thead>
            <tbody>
              {order.paymentBreakdown.map((b, i) => {
                const actual = actualByMethod.get(b.paymentMethod);
                return (
                  <tr key={`p-${i}`}>
                    <td>{methodLabel(b.paymentMethod)}</td>
                    <td dir="ltr" className="adm-order-detail-money">
                      {b.currency === "ILS" ? "₪" : "$"}
                      {fmtUsd2(b.amount)}
                    </td>
                    <td dir="ltr" className="adm-order-detail-money">
                      {actual != null ? `$${actual.toFixed(2)}` : "—"}
                    </td>
                  </tr>
                );
              })}
              {extraActualMethods.map((m) => (
                <tr key={`a-${m}`} className="adm-order-detail-pbd-dev">
                  <td>
                    {methodLabel(m)} <span className="adm-order-detail-pbd-tag">לא תוכנן</span>
                  </td>
                  <td dir="ltr" className="adm-order-detail-money">—</td>
                  <td dir="ltr" className="adm-order-detail-money">${(actualByMethod.get(m) ?? 0).toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}

      {order.notes?.trim() ? (
        <section className="adm-order-detail-notes">
          <h2 className="adm-order-detail-h">הערות</h2>
          <p className="adm-order-detail-notes-body">{order.notes.trim()}</p>
        </section>
      ) : null}

      {docCanView ? (
        <section className="adm-order-detail-docs">
          <DocumentsPanel
            entityType="ORDER"
            entityId={order.id}
            canView={docCanView}
            canUpload={docCanUpload}
            canDelete={docCanDelete}
            canDownload={docCanDownload}
          />
        </section>
      ) : null}

      {adjustmentAudits.length > 0 ? (
        <section className="adm-order-detail-card">
          <h2 className="adm-order-detail-h">התאמות אמצעי תשלום</h2>
          <table className="adm-table">
            <thead>
              <tr>
                <th>תאריך</th>
                <th>שינוי</th>
                <th>סכום</th>
                <th>סיבה</th>
                <th>בוצע על ידי</th>
              </tr>
            </thead>
            <tbody>
              {adjustmentAudits.map((audit) => {
                const meta = parseOrderPaymentMethodAdjustedAuditMetadata(audit.metadata);
                if (!meta) return null;
                return (
                  <tr key={audit.id}>
                    <td dir="ltr">{formatLocalYmd(audit.createdAt)}</td>
                    <td>{PAYMENT_METHOD_LABELS[meta.fromPaymentMethod] ?? meta.fromPaymentMethod} → {PAYMENT_METHOD_LABELS[meta.toPaymentMethod] ?? meta.toPaymentMethod}</td>
                    <td dir="ltr">${meta.movedUsd}</td>
                    <td>{meta.reasonText}</td>
                    <td>{meta.employeeName}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      ) : null}

      {completionAudits.length > 0 ? (
        <section className="adm-order-detail-card">
          <h2 className="adm-order-detail-h">היסטוריית סימון הושלם</h2>
          <table className="adm-table">
            <thead>
              <tr>
                <th>תאריך</th>
                <th>פעולה</th>
                <th>בוצע על ידי</th>
              </tr>
            </thead>
            <tbody>
              {completionAudits.map((audit) => (
                <tr key={audit.id}>
                  <td dir="ltr">{formatLocalYmd(audit.createdAt)}</td>
                  <td>{activityActionLabelHe(audit.actionType)}</td>
                  <td>{audit.user?.fullName ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}
    </div>
  );
}
