"use server";

import { isAdminUser, requireAuth, userHasAnyPermission } from "@/lib/admin-auth";
import { paymentDayKeyJerusalem } from "@/lib/cash-control-daily";
import { cashControlExcludeInternalPaymentsWhere } from "@/lib/cash-control-internal-payments";
import { getOfficialOrderStatusDisplayLabel } from "@/constants/order-status";
import { cashExpenseWhereForCountryScope, mergeOrderWhere, mergePaymentWhere, requireExplicitCountryScope } from "@/lib/country-data-scope";
import { parseFxPurchasesJson } from "@/lib/flow-control/flow-calculation-service";
import { FLOW_WEEK_PAYMENT_SELECT } from "@/lib/flow-control/flow-week-payments-cache";
import {
  assignPaymentWeek,
  intakeTotalsForFlowPayments,
  loadCumulativeTurkeySettlement,
  rangesFor,
  type FlowDrillPaymentRow,
} from "@/lib/flow-control/simple-cash-flow-load";
import { cashflowWeekPaymentsWhere } from "@/lib/flow-control/simple-cash-flow-week";
import { loadPaymentFxDifferenceMovements } from "@/lib/payment-fx-difference-load";
import { fxDifferenceMovementsForWeeks, sumFxDifferenceIls } from "@/lib/payment-fx-difference";
import {
  buildCashflowDrill,
  formatDrillMoney,
  paymentDrillParts,
  type DrillOrder,
  type DrillPaymentSource,
  type DrillRequest,
  type DrillResult,
  type StampedExpense,
  type StampedFx,
  type StampedTurkey,
} from "@/lib/flow-control/simple-cash-flow-drill";
import { roundMoney, turkeySettlementTone, type WeekFacts } from "@/lib/flow-control/simple-cash-flow";
import { orderActiveNetUsd } from "@/lib/debt-withdrawal-order";
import { OS } from "@/lib/order-status-slugs";
import { activePaidPaymentWhere } from "@/lib/payment-record-status-shared";
import { prisma } from "@/lib/prisma";
import { getAhWeekRange } from "@/lib/weeks/ah-week";
import { parseAhWeekNumber } from "@/lib/weeks/ah-week-nav";
import { loadTurkeyBalanceForWeek } from "@/lib/flow-control/turkey-transfer-balance-service";
import { TURKEY_MOVEMENT_TYPE_LABELS } from "@/lib/flow-control/turkey-transfer-balance-types";

const VIEW_PERMS = ["cashflow.view", "view_payment_control"];
const MAX_WEEKS = 60;
const MAX_ROWS = 2000;

export type DrillActionRequest = (DrillRequest | { kind: "turkeyObligation"; weeks: string[]; expected?: number | null }) & {
  workCountry?: string | null;
};

function hebrewDate(value: Date | null | undefined): string {
  if (!value) return "—";
  return new Intl.DateTimeFormat("he-IL", {
    timeZone: "Asia/Jerusalem",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(value);
}

function sortedWeeks(weeks: string[]): string[] | null {
  const unique = [...new Set(weeks.map((week) => week.trim()).filter(Boolean))];
  if (unique.length === 0 || unique.length > MAX_WEEKS) return null;
  if (unique.some((week) => !getAhWeekRange(week))) return null;
  unique.sort((a, b) => (parseAhWeekNumber(a) ?? 0) - (parseAhWeekNumber(b) ?? 0));
  return unique;
}

function sliceRows(result: DrillResult): DrillResult {
  if (result.rows.length <= MAX_ROWS) return result;
  return {
    ...result,
    rows: result.rows.slice(0, MAX_ROWS),
    summary: [...result.summary, { label: "תצוגה", value: `${MAX_ROWS} רשומות ראשונות` }],
  };
}

export async function loadSimpleCashFlowDrillAction(
  request: DrillActionRequest,
): Promise<{ ok: true; data: DrillResult } | { ok: false; error: string }> {
  const me = await requireAuth();
  if (!isAdminUser(me) && !userHasAnyPermission(me, VIEW_PERMS)) {
    return { ok: false, error: "אין הרשאה" };
  }
  const weeks = sortedWeeks(request.weeks);
  if (!weeks) return { ok: false, error: "טווח השבועות אינו תקין" };
  if (request.kind === "book" && weeks.length !== 1) {
    return { ok: false, error: "פירוט יתרה נפתח לשבוע אחד" };
  }

  try {
    if (request.kind === "fxDifference") {
      const scope = requireExplicitCountryScope(request.workCountry);
      const movements = fxDifferenceMovementsForWeeks(
        await loadPaymentFxDifferenceMovements({ scope, weekCodes: weeks }),
        weeks,
      );
      const total = sumFxDifferenceIls(movements);
      const card = request.expectedIls ?? total;
      const gap = roundMoney(card - total);
      return {
        ok: true,
        data: sliceRows({
          title: "הפרשי שער מט״ח",
          weekLabel: weeks.join(" – "),
          headline: formatDrillMoney(card, "ILS"),
          columns: [
            { key: "date", label: "תאריך" },
            { key: "week", label: "שבוע" },
            { key: "financialWeek", label: "שבוע פיננסי" },
            { key: "code", label: "קוד לקוח" },
            { key: "order", label: "הזמנה" },
            { key: "payment", label: "תשלום" },
            { key: "orderRate", label: "שער הזמנה", numeric: true },
            { key: "paymentRate", label: "שער תשלום", numeric: true },
            { key: "paid", label: "שולם בשקלים", numeric: true },
            { key: "amount", label: "הפרש ₪", numeric: true },
            { key: "usd", label: "שווי $", numeric: true },
          ],
          rows: movements.map((row) => ({
            id: row.id,
            orderId: row.orderId,
            paymentId: row.paymentId,
            cells: {
              date: row.dateYmd || "—",
              week: row.weekCode || "—",
              financialWeek: row.financialWeek || "—",
              code: row.customerCode || "—",
              order: row.orderNumber || "—",
              payment: row.paymentCode || "—",
              orderRate: row.orderRate.toFixed(4),
              paymentRate: row.paymentRate.toFixed(4),
              paid: formatDrillMoney(row.paidIlsUsd, "USD"),
              amount: formatDrillMoney(row.differenceIls, "ILS"),
              usd: formatDrillMoney(row.differenceUsd, "USD"),
            },
          })),
          totalRows: movements.length,
          footerTotal: formatDrillMoney(total, "ILS"),
          cardTotal: formatDrillMoney(card, "ILS"),
          gapLabel: gap === 0 ? null : `פער מול הכרטיס: ${formatDrillMoney(gap, "ILS")}`,
          summary: [
            { label: "תנועות", value: String(movements.length) },
            { label: "סינון", value: "שבוע התשלום בבקרת התזרים" },
          ],
          edit: null,
        }),
      };
    }

    if (request.kind === "turkeySettlement") {
      const week = weeks[weeks.length - 1];
      if (!week) return { ok: false, error: "שבוע לא תקין" };
      const scope = requireExplicitCountryScope(request.workCountry);
      const settlement = await loadCumulativeTurkeySettlement(week, scope);
      const tone = turkeySettlementTone(settlement.balanceUsd);
      const shown = tone === "credit" ? roundMoney(-settlement.balanceUsd) : settlement.balanceUsd;
      const headline =
        tone === "credit"
          ? `יתרת זכות לטורקיה — ${formatDrillMoney(shown, "USD")}`
          : tone === "done"
            ? `ההעברות הושלמו — ${formatDrillMoney(0, "USD")}`
            : `נותר להעביר לטורקיה — ${formatDrillMoney(shown, "USD")}`;
      const card = request.expected ?? settlement.balanceUsd;
      const cardShown = turkeySettlementTone(card) === "credit" ? roundMoney(-card) : card;
      const gap = roundMoney(cardShown - shown);
      const rows: Array<[string, string, number]> = [
        ["orders", "הזמנות שנכללו", settlement.ordersUsd],
        ["ps", "העברות PS לטורקיה", settlement.psUsd],
        ["il", "העברות IL לטורקיה", settlement.ilUsd],
        ["transfers", "סה״כ העברות", settlement.transfersUsd],
        ["balance", tone === "credit" ? "יתרת זכות" : "יתרה לטורקיה", tone === "credit" ? shown : settlement.balanceUsd],
      ];
      return {
        ok: true,
        data: sliceRows({
          title: "יתרה לטורקיה",
          weekLabel: week,
          headline,
          columns: [
            { key: "label", label: "רכיב" },
            { key: "amount", label: "סכום", numeric: true },
          ],
          rows: rows.map(([id, label, amount]) => ({
            id,
            cells: { label, amount: formatDrillMoney(amount, "USD") },
          })),
          totalRows: rows.length,
          footerTotal: formatDrillMoney(shown, "USD"),
          cardTotal: formatDrillMoney(cardShown, "USD"),
          gapLabel: gap === 0 ? null : `פער מול הכרטיס: ${formatDrillMoney(gap, "USD")}`,
          summary: [{ label: "שבוע", value: week }],
          edit: null,
        }),
      };
    }

    if (request.kind === "turkeyObligation") {
      const week = weeks[0];
      if (!week || weeks.length !== 1) return { ok: false, error: "יתרת טורקיה נפתחת לשבוע אחד" };
      const balance = await loadTurkeyBalanceForWeek(week, requireExplicitCountryScope(request.workCountry).workCountry);
      const closing = balance.usd.status === "NO_COUNT" ? null : balance.usd.closingBalance;
      const card = request.expected ?? closing ?? 0;
      const gap = closing == null ? null : Math.round((card - closing) * 100) / 100;
      return {
        ok: true,
        data: sliceRows({
          title: "יתרה להעברה לטורקיה",
          weekLabel: week,
          headline: closing == null ? "—" : formatDrillMoney(card, "USD"),
          columns: [
            { key: "when", label: "תאריך" },
            { key: "week", label: "שבוע" },
            { key: "label", label: "תנועה" },
            { key: "detail", label: "הערה" },
            { key: "user", label: "משתמש" },
            { key: "amount", label: "סכום", numeric: true },
          ],
          rows: balance.movements
            .filter((move) => move.currency === "USD")
            .map((move) => ({
              id: move.id,
              cells: {
                when: move.createdAtDisplay || "—",
                week: move.weekCode,
                label: TURKEY_MOVEMENT_TYPE_LABELS[move.type] ?? move.type,
                detail: move.notes || move.reference || "—",
                user: move.createdByName || "—",
                amount: formatDrillMoney(move.signedAmount, "USD"),
              },
            })),
          totalRows: balance.movements.filter((move) => move.currency === "USD").length,
          footerTotal: closing == null ? "—" : formatDrillMoney(closing, "USD"),
          cardTotal: closing == null ? "—" : formatDrillMoney(card, "USD"),
          gapLabel: gap ? `פער מול הכרטיס: ${formatDrillMoney(gap, "USD")}` : null,
          summary: [
            { label: "פתיחה", value: formatDrillMoney(balance.usd.openingBalance, "USD") },
            { label: "סגירה רשמית", value: closing == null ? "אין ספירה" : formatDrillMoney(closing, "USD") },
          ],
          edit: null,
        }),
      };
    }

    const scope = requireExplicitCountryScope(request.workCountry);
    const needsOrders = request.kind === "orders";
    const needsPayments =
      request.kind === "orders"
        ? false
        : request.kind === "book" ||
          request.kind === "receivedUsd" ||
          request.kind === "receivedIls" ||
          request.kind === "credit" ||
          request.kind === "transfer" ||
          request.kind === "checks" ||
          request.kind === "ilBankIls" ||
          request.kind === "methods" ||
          request.kind === "ilPart";
    const needsManual =
      request.kind === "book" ||
      request.kind === "fx" ||
      request.kind === "turkey" ||
      request.kind === "commission" ||
      request.kind === "cashOut" ||
      request.kind === "bank" ||
      request.kind === "psUsdTransfer" ||
      request.kind === "ilPart";

    const ranges = rangesFor(weeks);
    const spanStart = ranges[0] ? new Date(ranges[0].gte) : null;
    const spanEnd = ranges.length > 0 ? new Date(ranges[ranges.length - 1]!.lt) : null;
    const codeSet = new Set(weeks);

    const [orderRows, paymentRows, expenseRows, flowRows, turkeyRows] = await Promise.all([
      needsOrders
        ? prisma.order.findMany({
            where: mergeOrderWhere(
              { weekCode: { in: weeks }, deletedAt: null, status: { not: OS.CANCELLED } },
              scope,
            ),
            select: {
              id: true,
              orderNumber: true,
              weekCode: true,
              orderExecutionDate: true,
              orderDate: true,
              intakeDateTime: true,
              createdAt: true,
              status: true,
              totalUsd: true,
              amountUsd: true,
              commissionUsd: true,
              debtWithdrawalUsd: true,
              customerCodeSnapshot: true,
              customerNameSnapshot: true,
              customer: { select: { customerCode: true, displayName: true } },
            },
            orderBy: [{ orderExecutionDate: "asc" }, { createdAt: "asc" }],
          })
        : Promise.resolve([]),
      needsPayments && weeks.length
        ? prisma.payment.findMany({
            where: mergePaymentWhere(
              {
                AND: [
                  activePaidPaymentWhere,
                  cashControlExcludeInternalPaymentsWhere,
                  cashflowWeekPaymentsWhere(weeks, spanStart, spanEnd),
                ],
              },
              scope,
            ),
            select: { ...FLOW_WEEK_PAYMENT_SELECT, weekCode: true, orderId: true },
          })
        : Promise.resolve([]),
      needsManual
        ? prisma.cashExpense.findMany({
            where: { ...cashExpenseWhereForCountryScope(scope), weekCode: { in: weeks }, status: "ACTIVE" },
            select: {
              id: true,
              weekCode: true,
              amount: true,
              currency: true,
              paymentMethod: true,
              notes: true,
              expenseDate: true,
              createdBy: { select: { fullName: true } },
            },
          })
        : Promise.resolve([]),
      needsManual
        ? prisma.cashWeekFlow.findMany({
            where: { countryCode: scope.workCountry, weekCode: { in: weeks } },
            select: { weekCode: true, fxPurchases: true },
          })
        : Promise.resolve([]),
      needsManual
        ? prisma.turkeyTransferMovement.findMany({
            where: { countryCode: scope.workCountry, weekCode: { in: weeks } },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            select: {
              id: true,
              weekCode: true,
              type: true,
              currency: true,
              amount: true,
              reference: true,
              notes: true,
              createdAt: true,
              createdBy: { select: { fullName: true } },
            },
          })
        : Promise.resolve([]),
    ]);

    const orders: DrillOrder[] = orderRows.map((order) => ({
      id: order.id,
      week: order.weekCode?.trim() || "",
      date: hebrewDate(order.orderExecutionDate ?? order.orderDate ?? order.intakeDateTime ?? order.createdAt),
      orderNumber: order.orderNumber?.trim() || "—",
      customerCode: order.customerCodeSnapshot?.trim() || order.customer?.customerCode?.trim() || "—",
      customerName: order.customerNameSnapshot?.trim() || order.customer?.displayName?.trim() || "—",
      amount: orderActiveNetUsd(order),
      status: getOfficialOrderStatusDisplayLabel(order.status),
    }));

    const assigned: DrillPaymentSource[] = [];
    for (const row of paymentRows as Array<FlowDrillPaymentRow & { orderId?: string | null }>) {
      const week = assignPaymentWeek(row, ranges, codeSet);
      if (!week) continue;
      assigned.push({
        ...row,
        id: row.id,
        week,
        dateLabel: hebrewDate(row.intakeDate ?? row.paymentDate ?? row.createdAt) || paymentDayKeyJerusalem(row),
        customerName: row.customer?.displayName?.trim() || "—",
        orderNumber: row.order?.orderNumber?.trim() || "—",
        orderId: row.orderId ?? null,
      });
    }

    const expenses: StampedExpense[] = expenseRows.flatMap((row) => {
      const week = row.weekCode?.trim() || "";
      if (!codeSet.has(week)) return [];
      return [
        {
          id: row.id,
          week,
          amount: Number(row.amount),
          currency: row.currency === "USD" ? "USD" : "ILS",
          paymentMethod: row.paymentMethod,
          notes: row.notes,
          when: hebrewDate(row.expenseDate),
          user: row.createdBy?.fullName || "",
        },
      ];
    });

    const fx: StampedFx[] = [];
    for (const flow of flowRows) {
      for (const row of parseFxPurchasesJson(flow.fxPurchases)) {
        fx.push({
          id: row.id,
          week: flow.weekCode,
          track: row.track === "IL" ? "IL" : "PS",
          ilsAmount: Number(row.ilsAmount) || 0,
          usdReceived: Number(row.usdReceived) || 0,
          rate: Number(row.rate) || 0,
          commissionUsd: Number(row.commissionUsd) || 0,
          commissionIls: Number(row.commissionIls) || 0,
          remainderBankIls: Number(row.remainderBankIls) || 0,
          when: hebrewDate(row.createdAt ? new Date(row.createdAt) : null),
          user: row.createdByName || "",
        });
      }
    }

    const turkey: StampedTurkey[] = turkeyRows.flatMap((row) => {
      const week = row.weekCode.trim();
      if (!codeSet.has(week)) return [];
      return [
        {
          id: row.id,
          week,
          type: row.type,
          currency: row.currency === "ILS" ? "ILS" : "USD",
          amount: Number(row.amount),
          reference: row.reference,
          notes: row.notes,
          when: hebrewDate(row.createdAt),
          user: row.createdBy?.fullName || "",
        },
      ];
    });

    const paymentsByWeek = new Map<string, FlowDrillPaymentRow[]>();
    for (const source of assigned) {
      const raw = paymentRows.find((row) => row.id === source.id) as FlowDrillPaymentRow | undefined;
      if (!raw) continue;
      const list = paymentsByWeek.get(source.week) ?? [];
      list.push(raw);
      paymentsByWeek.set(source.week, list);
    }
    const facts: WeekFacts[] = weeks.map((week) => ({
      week,
      intake: intakeTotalsForFlowPayments(paymentsByWeek.get(week) ?? []),
      expenses: expenses.filter((row) => row.week === week),
      fx: fx.filter((row) => row.week === week),
      turkey: turkey.filter((row) => row.week === week),
    }));

    return {
      ok: true,
      data: sliceRows(
        buildCashflowDrill({
          request: { ...request, weeks },
          orders,
          parts: paymentDrillParts(assigned),
          facts,
          expenses,
          fx,
          turkey,
        }),
      ),
    };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "לא ניתן לטעון את הפירוט" };
  }
}
